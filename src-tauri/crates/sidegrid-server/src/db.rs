// The server's database: one SQLite file, `studio.db` in the data folder, for data that grows (sensor history now). Settings,
// connections and the config stay JSON. WAL, `synchronous=NORMAL` (a crash can lose the last commits, never the file), a
// busy timeout, and `auto_vacuum=INCREMENTAL` from the file's first byte, so the pages retention frees go back to the disk
// (history_store.rs runs the incremental vacuum). Migrations are embedded from migrations/ and run at start; a stream adds
// its tables with a new numbered file there. Queries are built at run time and kept portable (epoch-ms integers, no
// SQLite-only functions), so the same statements would run on Postgres.
//
// Nothing here may stop the server: history is a nice-to-have, the dashboard is not. A file SQLite calls corrupt (or not a
// database) is moved aside as `studio.db.corrupt-<ms>` and a fresh one made; one that is locked or unreadable for another reason
// is left alone and the server runs without a database (`App::db` is None). A corrupt answer at run time marks the file
// (`studio.db.broken`); the next start checks a marked file (`PRAGMA quick_check`) and moves it aside only if the check
// finds it damaged.

use std::path::{Path, PathBuf};
use std::time::Duration;

use sqlx::sqlite::{SqliteAutoVacuum, SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};
use sqlx::{Connection, SqliteConnection, SqlitePool};

use crate::config::now_ms;

pub const FILE: &str = "studio.db";
const BUSY_TIMEOUT: Duration = Duration::from_secs(5);
/// WAL lets readers run beside the one writer; a few connections are plenty.
const CONNECTIONS: u32 = 4;
/// What a checkpoint leaves of the WAL file.
const WAL_KEEP_BYTES: &str = "16777216";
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

async fn connect(file: &Path, busy: Duration) -> Result<SqlitePool, OpenError> {
    let options = SqliteConnectOptions::new()
        .filename(file)
        .create_if_missing(true)
        // Before the journal mode and before any table: only a file without tables takes it.
        .auto_vacuum(SqliteAutoVacuum::Incremental)
        .journal_mode(SqliteJournalMode::Wal)
        .synchronous(SqliteSynchronous::Normal)
        .pragma("journal_size_limit", WAL_KEEP_BYTES)
        .busy_timeout(busy);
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

/// Whether a marked file is really damaged: `PRAGMA quick_check` answers something other than `ok`, or SQLite calls it corrupt
/// opening it. A file it can't read for another reason (locked, busy) is an error: it is left alone.
async fn is_damaged(file: &Path, busy: Duration) -> Result<bool, OpenError> {
    if !file.exists() {
        return Ok(false);
    }
    let options = SqliteConnectOptions::new().filename(file).busy_timeout(busy);
    let checked = async {
        let mut conn = SqliteConnection::connect_with(&options).await?;
        let answer: Vec<String> = sqlx::query_scalar("PRAGMA quick_check").fetch_all(&mut conn).await?;
        conn.close().await?;
        Ok::<_, sqlx::Error>(answer)
    };
    match checked.await {
        Ok(answer) => Ok(answer != ["ok"]),
        Err(e) => match open_error(e) {
            OpenError::Corrupt(_) => Ok(true),
            other => Err(other),
        },
    }
}

/// Moves `file` aside as `<file>.corrupt-<ms>`, then its WAL files with it; the new name of the file. Nothing else moves when
/// the file itself can't.
fn move_aside(file: &Path) -> std::io::Result<PathBuf> {
    let aside = with_suffix(file, &format!(".corrupt-{}", now_ms()));
    if file.exists() {
        crate::fs_retry::rename(file, &aside)?;
    }
    for suffix in ["-wal", "-shm"] {
        let side = with_suffix(file, suffix);
        if side.exists() {
            crate::fs_retry::rename(&side, &with_suffix(&aside, suffix))?;
        }
    }
    let _ = std::fs::remove_file(marker_of(file));
    Ok(aside)
}

impl Db {
    /// Opens (or makes) `studio.db` in `data_dir` and runs the migrations; None when there is no usable database (logged).
    pub async fn open(data_dir: &Path) -> Option<Db> {
        Self::open_with(data_dir, BUSY_TIMEOUT).await
    }

    async fn open_with(data_dir: &Path, busy: Duration) -> Option<Db> {
        let file = data_dir.join(FILE);
        if marker_of(&file).exists() {
            match is_damaged(&file, busy).await {
                Ok(false) => {
                    let _ = std::fs::remove_file(marker_of(&file));
                    log::info!(target: "server", "{FILE} was marked damaged; its check found nothing, so it is kept");
                }
                Ok(true) => match move_aside(&file) {
                    Ok(aside) => log::warn!(target: "server", "{FILE} is damaged; moved to {} and started fresh", aside.display()),
                    Err(e) => {
                        log::error!(target: "server", "{FILE} is damaged and could not be moved aside, running without history: {e}");
                        return None;
                    }
                },
                Err(OpenError::Corrupt(e) | OpenError::Other(e)) => {
                    log::error!(target: "server", "{FILE} is marked damaged and could not be checked, running without history: {e}");
                    return None;
                }
            }
        }
        let error = match connect(&file, busy).await {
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
        match connect(&file, busy).await {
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

    /// Notes an error a query answered: a damaged file is marked, so the next start checks it.
    pub fn check(&self, e: &sqlx::Error) {
        if is_corrupt(e) && std::fs::write(marker_of(&self.file), b"").is_ok() {
            log::error!(target: "server", "{FILE} is damaged ({e}); it is checked on the next start");
        }
    }

    /// The server is stopping: the WAL goes into the file (SQLite's own upkeep, not a query).
    pub async fn checkpoint(&self) {
        if let Err(e) = sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)").execute(&self.pool).await {
            log::warn!(target: "server", "{FILE}: the closing checkpoint failed: {e}");
        }
    }

    /// `checkpoint`, then the connections close.
    pub async fn close(&self) {
        self.checkpoint().await;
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

    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        names.sort();
        names
    }

    #[tokio::test]
    async fn migrations_apply_on_a_fresh_file_and_again_on_restart() {
        let dir = tempfile::tempdir().unwrap();
        let db = Db::open(dir.path()).await.unwrap();
        assert_eq!(tables(&db).await, ["history_1h", "history_1m", "history_keys", "history_raw", "history_rollup"]);
        sqlx::query("INSERT INTO history_keys (id, key) VALUES (1, 'cpu.load')").execute(db.pool()).await.unwrap();
        let mode: String = sqlx::query_scalar("PRAGMA journal_mode").fetch_one(db.pool()).await.unwrap();
        assert_eq!(mode, "wal");
        let vacuum: i64 = sqlx::query_scalar("PRAGMA auto_vacuum").fetch_one(db.pool()).await.unwrap();
        assert_eq!(vacuum, 2, "incremental, so freed pages can go back to the disk");
        db.close().await;
        assert!(!names(dir.path()).iter().any(|n| n.ends_with("-wal") && std::fs::metadata(dir.path().join(n)).unwrap().len() > 0));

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
        let aside: Vec<_> = names(dir.path()).into_iter().filter(|n| n.starts_with("studio.db.corrupt-")).collect();
        assert_eq!(aside.len(), 1, "{aside:?}");
        assert_eq!(std::fs::read(dir.path().join(&aside[0])).unwrap(), garbage, "the damaged file is kept as it was");
        db.close().await;
    }

    #[tokio::test]
    async fn a_marked_file_is_checked_kept_when_sound_and_moved_when_damaged() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join(FILE);
        let db = Db::open(dir.path()).await.unwrap();
        sqlx::query("INSERT INTO history_keys (id, key) VALUES (1, 'cpu.load')").execute(db.pool()).await.unwrap();
        db.close().await;

        std::fs::write(marker_of(&file), b"").unwrap();
        let kept = Db::open(dir.path()).await.unwrap();
        let keys: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM history_keys").fetch_one(kept.pool()).await.unwrap();
        assert_eq!(keys, 1, "the check found nothing: the readings stay");
        assert!(!marker_of(&file).exists());
        kept.close().await;

        std::fs::write(&file, vec![0x5au8; 8192]).unwrap();
        std::fs::write(marker_of(&file), b"").unwrap();
        let fresh = Db::open(dir.path()).await.unwrap();
        assert_eq!(tables(&fresh).await.len(), 5);
        assert_eq!(names(dir.path()).iter().filter(|n| n.starts_with("studio.db.corrupt-")).count(), 1);
        assert!(!marker_of(&file).exists());
        fresh.close().await;
    }

    #[tokio::test]
    async fn a_locked_file_is_never_moved_marked_or_not() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join(FILE);
        // Another process holds the file: an exclusive lock in the default rollback journal.
        let options = SqliteConnectOptions::new().filename(&file).create_if_missing(true);
        let mut holder = SqliteConnection::connect_with(&options).await.unwrap();
        sqlx::query("CREATE TABLE other (x INTEGER)").execute(&mut holder).await.unwrap();
        sqlx::query("BEGIN EXCLUSIVE").execute(&mut holder).await.unwrap();
        let before = names(dir.path());

        assert!(Db::open_with(dir.path(), Duration::from_millis(200)).await.is_none());
        std::fs::write(marker_of(&file), b"").unwrap();
        assert!(Db::open_with(dir.path(), Duration::from_millis(200)).await.is_none());
        assert!(marker_of(&file).exists(), "unchecked: still marked");
        assert!(names(dir.path()).iter().all(|n| !n.contains("corrupt")), "{:?}", names(dir.path()));
        assert!(before.iter().all(|n| dir.path().join(n).exists()));

        sqlx::query("ROLLBACK").execute(&mut holder).await.unwrap();
        holder.close().await.unwrap();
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
