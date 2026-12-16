// The leftovers of an import that a crash, or a file Windows held, left in a store's folder (packages.rs, packs.rs, widgets.rs):
// `.import-<uuid>`, a copy being written, and `.import-old-<id>…<uuid>`, the copy a replace set aside until the new one was in
// place. Every store recovers them the same way, so a set-aside copy is put back only when it is the newest of its id and its own
// folder is gone.

use std::collections::HashSet;
use std::io;
use std::path::{Path, PathBuf};

pub const TEMP_PREFIX: &str = ".import-";
/// The start of a set-aside copy's name; each store writes the id and a uuid after it and reads the id back (`id_of`).
pub const ASIDE_PREFIX: &str = ".import-old-";

/// The set-aside copies in `dir`, each with the id `id_of` reads from its path and what follows `ASIDE_PREFIX`, and the
/// half-written ones.
type Leftovers = (Vec<(Option<String>, PathBuf)>, Vec<PathBuf>);

fn leftovers(dir: &Path, id_of: impl Fn(&Path, &str) -> Option<String>) -> Leftovers {
    let (mut asides, mut temps) = (Vec::new(), Vec::new());
    let Ok(entries) = std::fs::read_dir(dir) else {
        return (asides, temps);
    };
    for entry in entries.filter_map(Result::ok) {
        let name = entry.file_name().to_string_lossy().into_owned();
        if !entry.file_type().is_ok_and(|t| t.is_dir()) || !name.starts_with(TEMP_PREFIX) {
            continue;
        }
        match name.strip_prefix(ASIDE_PREFIX) {
            Some(rest) => asides.push((id_of(&entry.path(), rest), entry.path())),
            None => temps.push(entry.path()),
        }
    }
    (asides, temps)
}

/// Recovers from a crash in an import, when the store opens. A copy set aside whose own folder is gone is put back (the replace
/// died between its two renames), the newest first when there are several for an id: a copy's manifest (the one of
/// `manifests` it has) was written when it was installed. One whose folder is there is the old copy of a finished replace and goes. While the newest can't be moved back,
/// every copy of its id stays for the next start: an older one in its place would have the newest deleted then. The half-written
/// folders go last, and only when nothing waits, so the only copy is never deleted.
pub fn sweep(dir: &Path, manifests: &[&str], id_of: impl Fn(&Path, &str) -> Option<String>) {
    let (mut asides, temps) = leftovers(dir, id_of);
    asides.sort_by_key(|(_, path)| {
        let installed = manifests.iter().find_map(|name| std::fs::metadata(path.join(name)).and_then(|m| m.modified()).ok());
        std::cmp::Reverse((installed, path.clone()))
    });
    let mut waiting = HashSet::new();
    for (id, path) in asides {
        match id {
            Some(id) if waiting.contains(&id) => {}
            Some(id) if std::fs::symlink_metadata(dir.join(&id)).is_err() => {
                if let Err(e) = crate::fs_retry::rename(&path, &dir.join(&id)) {
                    log::warn!(target: "server", "{id}: its set-aside copy could not be put back: {e}");
                    waiting.insert(id);
                }
            }
            _ => {
                let _ = std::fs::remove_dir_all(&path);
            }
        }
    }
    if waiting.is_empty() {
        for path in temps {
            let _ = std::fs::remove_dir_all(path);
        }
    }
}

/// Deletes the copies of `id` still set aside, before its own folder is removed: one left behind would bring it back at the next
/// start. An error leaves the installed copy as it is.
pub fn forget(dir: &Path, id: &str, id_of: impl Fn(&Path, &str) -> Option<String>) -> io::Result<()> {
    for (of, path) in leftovers(dir, id_of).0 {
        if of.as_deref() == Some(id) {
            std::fs::remove_dir_all(path)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, SystemTime};

    const ID: &str = "theme.alice.night";

    fn id_of(_: &Path, rest: &str) -> Option<String> {
        rest.rsplit_once('~').map(|(id, _)| id.to_string())
    }

    /// A copy under `name` that says `version`, installed `age` seconds ago.
    fn copy(dir: &Path, name: &str, version: &str, age: u64) -> PathBuf {
        let root = dir.join(name);
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("manifest.json"), version).unwrap();
        let file = std::fs::File::options().write(true).open(root.join("manifest.json")).unwrap();
        file.set_modified(SystemTime::now() - Duration::from_secs(age)).unwrap();
        root
    }

    fn installed(dir: &Path) -> Option<String> {
        std::fs::read_to_string(dir.join(ID).join("manifest.json")).ok()
    }

    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        names.sort();
        names
    }

    #[test]
    fn the_newest_set_aside_copy_comes_back_whichever_is_read_first() {
        for (newest, older) in [("a", "b"), ("b", "a")] {
            let dir = tempfile::tempdir().unwrap();
            copy(dir.path(), &format!("{ASIDE_PREFIX}{ID}~{newest}"), "2", 10);
            copy(dir.path(), &format!("{ASIDE_PREFIX}{ID}~{older}"), "1", 3600);
            copy(dir.path(), ".import-half", "3", 0);
            for _ in 0..2 {
                sweep(dir.path(), &["manifest.json"], id_of);
                assert_eq!(installed(dir.path()).as_deref(), Some("2"), "newest named {newest}");
                assert_eq!(names(dir.path()), [ID]);
            }
        }
    }

    #[test]
    fn an_installed_copy_stays_and_its_set_aside_one_goes() {
        let dir = tempfile::tempdir().unwrap();
        copy(dir.path(), ID, "2", 10);
        copy(dir.path(), &format!("{ASIDE_PREFIX}{ID}~a"), "1", 3600);
        sweep(dir.path(), &["manifest.json"], id_of);
        assert_eq!(installed(dir.path()).as_deref(), Some("2"));
        assert_eq!(names(dir.path()), [ID]);
    }

    // Windows refuses to move a folder with a file in it open.
    #[cfg(windows)]
    #[test]
    fn while_the_newest_copy_is_held_no_older_one_takes_its_place() {
        let dir = tempfile::tempdir().unwrap();
        let newest = copy(dir.path(), &format!("{ASIDE_PREFIX}{ID}~a"), "2", 10);
        copy(dir.path(), &format!("{ASIDE_PREFIX}{ID}~b"), "1", 3600);
        copy(dir.path(), ".import-half", "3", 0);
        let held = std::fs::File::open(newest.join("manifest.json")).unwrap();
        sweep(dir.path(), &["manifest.json"], id_of);
        assert_eq!(installed(dir.path()), None);
        assert_eq!(names(dir.path()).len(), 3, "every copy waits for the next start");
        drop(held);
        sweep(dir.path(), &["manifest.json"], id_of);
        assert_eq!(installed(dir.path()).as_deref(), Some("2"));
        assert_eq!(names(dir.path()), [ID]);
    }

    #[test]
    fn forget_deletes_the_set_aside_copies_of_one_id() {
        let dir = tempfile::tempdir().unwrap();
        copy(dir.path(), &format!("{ASIDE_PREFIX}{ID}~a"), "1", 10);
        copy(dir.path(), &format!("{ASIDE_PREFIX}theme.alice.other~b"), "1", 10);
        forget(dir.path(), ID, id_of).unwrap();
        assert_eq!(names(dir.path()), [format!("{ASIDE_PREFIX}theme.alice.other~b")]);
        forget(&dir.path().join("gone"), ID, id_of).unwrap();
    }
}
