// The server's database: one SQLite file, `studio.db` in the data folder, for data that grows (sensor history now). Settings,
// connections and the config stay JSON. WAL, `synchronous=NORMAL` (a crash can lose the last commits, never the file) and a
// busy timeout. Migrations are embedded from migrations/ and run at start; a stream adds its tables with a new numbered
// file there. Queries are built at run time and kept portable (epoch-ms integers, no SQLite-only functions), so the same
// statements would run on Postgres.
//
// Nothing here may stop the server: history is a nice-to-have, the dashboard is not. A file SQLite calls corrupt (or not a
// database) is moved aside as `studio.db.corrupt-<ms>` and a fresh one made; one that is locked or unreadable for another reason
// is left alone and the server runs without a database (`App::db` is None). A corrupt answer at run time marks the file
// (`studio.db.broken`), so the next start moves it aside before opening it.

use std::path::{Path, PathBuf};
use std::time::Duration;

use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};
use sqlx::SqlitePool;

use crate::config::now_ms;

pub const FILE: &str = "studio.db";
const BUSY_TIMEOUT: Duration = Duration::from_secs(5);
/// WAL lets readers run beside the one writer; a few connections are plenty.
const CONNECTIONS: u32 = 4;
/// SQLite's primary result codes for a damaged file.
const SQLITE_CORRUPT: i32 = 11;
const SQLITE_NOTADB: i32 = 26;

/// The embedded migrations. A database a newer build migrated further still opens: its extra migrations are not this build's
/// to undo.
fn migrator() -> sqlx::migrate::Migrator {
    let mut migrator = sqlx::migrate!("./migrations");
    migrator.set_ignore_missing(true);
    migrator
}

/// The open database.
pub struct Db {
    pool: SqlitePool,
    file: PathBuf,
}

/// Why a file could not be opened: damaged (moved aside, then made again), or anything else (left alone).
enum OpenError {
    Corrupt(String),
    Other(String),
}

/// Whether SQLite answered that the file is damaged.
pub fn is_corrupt(e: &sqlx::Error) -> bool {
    let code = e.as_database_error().and_then(|d| d.code()).and_then(|c| c.parse::<i32>().ok());
    code.is_some_and(|c| matches!(c & 0xff, SQLITE_CORRUPT | SQLITE_NOTADB))
}

fn open_error(e: sqlx::Error) -> OpenError {
    if is_corrupt(&e) {
        OpenError::Corrupt(e.to_string())
    } else {
        OpenError::Other(e.to_string())
    }
}

fn with_suffix(file: &Path, suffix: &str) -> PathBuf {
    let mut name = file.as_os_str().to_owned();
    name.push(suffix);
    PathBuf::from(name)
}

fn marker_of(file: &Path) -> PathBuf {
    with_suffix(file, ".broken")
}

async fn connect(file: &Path) -> Result<SqlitePool, OpenError> {
    let options = SqliteConnectOptions::new()
        .filename(file)
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .synchronous(SqliteSynchronous::Normal)
        .busy_timeout(BUSY_TIMEOUT);
    let pool = SqlitePoolOptions::new().max_connections(CONNECTIONS).connect_with(options).await.map_err(open_error)?;
    if let Err(e) = migrator().run(&pool).await {
        pool.close().await;
        return Err(match e {
            sqlx::migrate::MigrateError::Execute(e) | sqlx::migrate::MigrateError::ExecuteMigration(e, _) => open_error(e),
            e => OpenError::Other(e.to_string()),
        });
    }
    Ok(pool)
}

/// Moves `file` and its WAL files aside as `<file>.corrupt-<ms>`; the new name of the file itself.
fn move_aside(file: &Path) -> std::io::Result<PathBuf> {
    let aside = with_suffix(file, &format!(".corrupt-{}", now_ms()));
    for suffix in ["-wal", "-shm"] {
        let side = with_suffix(file, suffix);
        if side.exists() {
            crate::fs_retry::rename(&side, &with_suffix(&aside, suffix))?;
        }
    }
    if file.exists() {
        crate::fs_retry::rename(file, &aside)?;
    }
    let _ = std::fs::remove_file(marker_of(file));
    Ok(aside)
}

impl Db {
    /// Opens (or makes) `studio.db` in `data_dir` and runs the migrations; None when there is no usable database (logged).
    pub async fn open(data_dir: &Path) -> Option<Db> {
        let file = data_dir.join(FILE);
        if marker_of(&file).exists() {
            match move_aside(&file) {
                Ok(aside) => log::warn!(target: "server", "{FILE} was marked damaged; moved to {}", aside.display()),
                Err(e) => log::error!(target: "server", "{FILE} is damaged and could not be moved aside: {e}"),
            }
        }
        let error = match connect(&file).await {
            Ok(pool) => return Some(Db { pool, file }),
            Err(OpenError::Other(e)) => {
                log::error!(target: "server", "{FILE} could not be opened, running without history: {e}");
                return None;
            }
            Err(OpenError::Corrupt(e)) => e,
        };
        match move_aside(&file) {
            Ok(aside) => log::warn!(target: "server", "{FILE} is damaged ({error}); moved to {} and started fresh", aside.display()),
            Err(e) => {
                log::error!(target: "server", "{FILE} is damaged ({error}) and could not be moved aside, running without history: {e}");
                return None;
            }
        }
        match connect(&file).await {
            Ok(pool) => Some(Db { pool, file }),
            Err(OpenError::Corrupt(e) | OpenError::Other(e)) => {
                log::error!(target: "server", "a fresh {FILE} could not be made, running without history: {e}");
                None
            }
        }
    }

    pub fn pool(&self) -> &SqlitePool {
        &self.pool
    }

    /// The bytes on disk: the file and its WAL.
    pub fn size(&self) -> u64 {
        ["", "-wal", "-shm"].iter().filter_map(|s| std::fs::metadata(with_suffix(&self.file, s)).ok()).map(|m| m.len()).sum()
    }

    /// Notes an error a query answered: a damaged file is marked, so the next start moves it aside.
    pub fn check(&self, e: &sqlx::Error) {
        if is_corrupt(e) && std::fs::write(marker_of(&self.file), b"").is_ok() {
            log::error!(target: "server", "{FILE} is damaged ({e}); it is moved aside on the next start");
        }
    }

    pub async fn close(&self) {
        self.pool.close().await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn tables(db: &Db) -> Vec<String> {
        sqlx::query_scalar::<_, String>("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'history%' ORDER BY name")
            .fetch_all(db.pool())
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn migrations_apply_on_a_fresh_file_and_again_on_restart() {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open(dir.path()).await.unwrap();
        assert_eq!(tables(&db).await, ["history_1h", "history_1m", "history_keys", "history_raw", "history_rollup"]);
        sqlx::query("INSERT INTO history_keys (id, key) VALUES (1, 'cpu.load')").execute(db.pool()).await.unwrap();
        let mode: String = sqlx::query_scalar("PRAGMA journal_mode").fetch_one(db.pool()).await.unwrap();
        assert_eq!(mode, "wal");
        db.close().await;

        let again = Db::open(dir.path()).await.unwrap();
        let keys: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM history_keys").fetch_one(again.pool()).await.unwrap();
        assert_eq!(keys, 1, "a restart keeps the data and applies nothing twice");
        let applied: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM _sqlx_migrations").fetch_one(again.pool()).await.unwrap();
        assert_eq!(applied, migrator().iter().count() as i64);
        again.close().await;
    }

    #[tokio::test]
    async fn a_corrupt_file_is_moved_aside_and_a_fresh_one_made() {
        let dir = tempfile::tempdir().unwrap();
        let garbage = vec![0x5au8; 8192];
        std::fs::write(dir.path().join(FILE), &garbage).unwrap();
        let db = Db::open(dir.path()).await.expect("a damaged file never leaves the server without a database");
        assert_eq!(tables(&db).await.len(), 5);
        let aside: Vec<_> = std::fs::read_dir(dir.path())
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .filter(|n| n.starts_with("studio.db.corrupt-"))
            .collect();
        assert_eq!(aside.len(), 1, "{aside:?}");
        assert_eq!(std::fs::read(dir.path().join(&aside[0])).unwrap(), garbage, "the damaged file is kept as it was");
        db.close().await;
    }

    #[tokio::test]
    async fn a_file_marked_damaged_at_run_time_is_moved_aside_on_the_next_start() {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open(dir.path()).await.unwrap();
        sqlx::query("INSERT INTO history_keys (id, key) VALUES (1, 'cpu.load')").execute(db.pool()).await.unwrap();
        db.close().await;
        std::fs::write(marker_of(&dir.path().join(FILE)), b"").unwrap();

        let fresh = Db::open(dir.path()).await.unwrap();
        let keys: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM history_keys").fetch_one(fresh.pool()).await.unwrap();
        assert_eq!(keys, 0);
        assert!(!marker_of(&dir.path().join(FILE)).exists());
        fresh.close().await;
    }

    #[tokio::test]
    async fn a_folder_that_cannot_hold_the_file_leaves_the_server_without_a_database() {
        let dir = tempfile::tempdir().unwrap();
        // A folder where the file should be: not damaged, so nothing is moved; just no database.
        std::fs::create_dir(dir.path().join(FILE)).unwrap();
        assert!(Db::open(dir.path()).await.is_none());
        assert!(dir.path().join(FILE).is_dir());
    }
}
