// The copies of a package an import leaves beside the one in use (packages.rs, packs.rs, widgets.rs), and what becomes of them:
// - `.import-<uuid>`, a copy being written;
// - `.import-old-<id>…<uuid>`, the copy a replace set aside until the new one was in place, left by a crash or a file Windows held;
// - `.damaged-<id>~<uuid>`, a copy that was in use and didn't pass its check, which recovery put an older one in the place of;
// - `.import-gone-<id>~<uuid>`, a copy on its way out in an uninstall.
//
// Recovery (`recover`, when a store opens) puts a set-aside copy back when an id has no usable copy. It reads first and moves after:
// 1. Discovery (`scan`): the whole folder or nothing. After a failed listing, entry or type, nothing is moved or deleted.
// 2. Validation: each copy through the store's own check of identity, integrity and trust (`Check`).
// 3. Selection (`choose`): the newest copy that passes and is trusted, by the time its manifest was written (a rename keeps it), and
//    only when no other copy could have been the one in use: one that isn't plainly older, unless it is byte for byte the same or
//    damaged. Two copies with one time, a time that can't be read or that is still to come: not certain, so nothing moves.
// 4. The move, undone when the copy doesn't read back as the one that was checked.
// 5. Cleanup (`clean`): only under a copy in use that passes its check, and only what is plainly older than it, or the same.
//
// Whatever isn't settled waits, every copy kept, and the store's list names the id (store_folder.rs `PENDING`).
//
// An uninstall (`forget`) renames every copy of its id to `.import-gone-<id>~…`, the one in use last, and then deletes them. So the names
// say how far it came: when nothing else of the id is left it was whole, and a start finishes it; when something is, it was cut short or
// refused, which look the same, so nothing of that id is put back on its own and nothing is deleted (`Scan::cut_short`). Asking again
// finishes it; installing the package, or putting a copy back, ends it.

use std::collections::BTreeMap;
use std::io;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use sha2::{Digest, Sha256};

use crate::store_folder;

pub const TEMP_PREFIX: &str = ".import-";
/// The start of a set-aside copy's name; each store writes the id and a uuid after it and reads the id back (`Store::id_of`).
pub const ASIDE_PREFIX: &str = ".import-old-";
const DAMAGED_PREFIX: &str = ".damaged-";
const GONE_PREFIX: &str = ".import-gone-";

/// What a store's own check says of one copy of a package.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Check {
    /// It passes, and the store serves it without asking the user anything new: recovery may put it back.
    Trusted,
    /// It passes, but only the user may bring it in: code nobody signed, a signature by a key this app doesn't know.
    Untrusted,
    /// It is whole, but the store refuses it now (taken back, or a signature it doesn't take): never put back, and not replaced by an
    /// older copy either.
    Refused,
    /// It was read and isn't a package of that id the store takes: damaged, another id's, changed since it was signed.
    Damaged,
}

/// The id a set-aside copy holds, from its path and what follows `ASIDE_PREFIX` in its name. `None`: it names none now, so it is nobody's:
/// kept, never put back, and no reason to stop anything another id asks for.
pub type IdOf = fn(&Path, &str) -> Option<String>;

/// A store as recovery sees it.
pub struct Store<'a> {
    pub dir: &'a Path,
    /// The names a package's manifest may have: it is written when the package is installed, so its time is the copy's.
    pub manifests: &'a [&'a str],
    pub id_of: IdOf,
    /// The store's check of the copy of an id in a folder. An error: it couldn't be read, so nothing is known of it.
    pub check: &'a dyn Fn(&str, &Path) -> io::Result<Check>,
}

/// A store's folder in one pass (`scan`).
#[derive(Default)]
pub struct Scan {
    /// The names of the folders that are none of this module's.
    pub names: Vec<String>,
    kept: BTreeMap<String, Kept>,
    nameless: Vec<PathBuf>,
    temps: Vec<PathBuf>,
}

/// The copies of one id beside the one in use.
#[derive(Default)]
struct Kept {
    asides: Vec<PathBuf>,
    damaged: Vec<PathBuf>,
    gone: Vec<PathBuf>,
}

impl Scan {
    /// The ids with a copy that waits (`waiting`) whose copy in use isn't there or doesn't pass, sorted. One whose copy in use can't be read
    /// now isn't among them: the list says that of the copy itself.
    pub fn pending(&self, check: impl Fn(&str) -> io::Result<Check>) -> Vec<String> {
        let passes = |id: &String| self.names.contains(id) && !matches!(check(id), Ok(Check::Damaged | Check::Refused));
        self.kept.keys().filter(|id| !self.waiting(id).is_empty() && !passes(id)).cloned().collect()
    }

    /// The copies of `id` that could be put in its place: the set-aside ones, and those of an uninstall that was cut short.
    pub fn waiting(&self, id: &str) -> Vec<&Path> {
        let Some(kept) = self.kept.get(id) else { return Vec::new() };
        let gone = if self.cut_short(id) { kept.gone.as_slice() } else { &[] };
        kept.asides.iter().chain(gone).map(PathBuf::as_path).collect()
    }

    /// Whether an uninstall of `id` began and something of the id is still in its place.
    fn cut_short(&self, id: &str) -> bool {
        let left = |kept: &Kept| !kept.asides.is_empty() || !kept.damaged.is_empty() || self.names.iter().any(|name| name == id);
        self.kept.get(id).is_some_and(|kept| !kept.gone.is_empty() && left(kept))
    }
}

/// What is in a store's folder, read in one pass; an error when any of it couldn't be read.
pub fn scan(dir: &Path, id_of: IdOf) -> io::Result<Scan> {
    let mut out = Scan::default();
    for entry in store_folder::entries(dir)? {
        if !entry.is_dir {
            continue;
        }
        let own = |rest: &str| rest.rsplit_once('~').map(|(id, _)| id.to_string());
        let (id, kind): (_, fn(&mut Kept) -> &mut Vec<PathBuf>) = if let Some(rest) = entry.name.strip_prefix(ASIDE_PREFIX) {
            (id_of(&entry.path, rest), |kept| &mut kept.asides)
        } else if let Some(rest) = entry.name.strip_prefix(DAMAGED_PREFIX) {
            (own(rest), |kept| &mut kept.damaged)
        } else if let Some(rest) = entry.name.strip_prefix(GONE_PREFIX) {
            (own(rest), |kept| &mut kept.gone)
        } else {
            match entry.name.starts_with(TEMP_PREFIX) {
                true => out.temps.push(entry.path),
                false => out.names.push(entry.name),
            }
            continue;
        };
        match id {
            Some(id) => kind(out.kept.entry(id).or_default()).push(entry.path),
            None => out.nameless.push(entry.path),
        }
    }
    Ok(out)
}

/// Recovers what an import or an uninstall that was cut short left, when a store opens. What isn't certain waits for the next start;
/// the half-written folders go only when nothing waits, so the only copy is never deleted.
pub fn recover(store: &Store) {
    let found = match scan(store.dir, store.id_of) {
        Ok(found) => found,
        Err(e) => return log::warn!(target: "server", "nothing was recovered: {e}"),
    };
    let mut settled = found.nameless.is_empty();
    for path in &found.nameless {
        log::warn!(target: "server", "{}: a set-aside copy that names no package is kept", name_of(path));
    }
    for (id, kept) in &found.kept {
        if !kept.gone.is_empty() && !found.cut_short(id) {
            for path in &kept.gone {
                let _ = remove(path);
            }
        } else if let Err(why) = recover_one(store, &found, id) {
            log::warn!(target: "server", "{id}: its set-aside copies wait: {why}");
            settled = false;
        }
    }
    if settled {
        for path in &found.temps {
            let _ = remove(path);
        }
    }
}

/// Settles one id: the copy in use is kept when it passes, else the copy `choose` is certain of takes its place. An error says why the
/// id waits, with every copy still there.
fn recover_one(store: &Store, found: &Scan, id: &str) -> io::Result<()> {
    let waiting = found.waiting(id);
    if waiting.is_empty() {
        return Ok(());
    }
    let dest = store.dir.join(id);
    let in_use = match store_folder::missing(&dest)? {
        true => None,
        false => Some(store_folder::folder(store.dir, id)?.ok_or_else(|| io::Error::other("what is in its place is not a folder"))?),
    };
    let in_use = in_use.map(|root| (store.check)(id, &root)).transpose()?;
    if !matches!(in_use, Some(Check::Trusted | Check::Untrusted)) {
        if in_use == Some(Check::Refused) {
            return Err(io::Error::other("the copy in use is whole, and refused"));
        }
        if found.cut_short(id) {
            return Err(io::Error::other("an uninstall of it was cut short"));
        }
        promote(store, id, choose(store, id, &waiting)?, &[Check::Trusted])?;
    }
    clean(store, &dest, &waiting);
    Ok(())
}

/// Puts the waiting copy `from` in the place of `id` because the user said so, which an unsigned one needs. The others are settled as a
/// start would: what is older or the same goes, anything else is kept.
pub fn put_back(store: &Store, id: &str, from: &Path) -> io::Result<()> {
    promote(store, id, from, &[Check::Trusted, Check::Untrusted])?;
    if let Ok(found) = scan(store.dir, store.id_of) {
        clean(store, &store.dir.join(id), &found.waiting(id));
    }
    Ok(())
}

/// The copy of `id` to put back, when that is certain.
fn choose<'a>(store: &Store, id: &str, asides: &[&'a Path]) -> io::Result<&'a Path> {
    // one that couldn't be read may be the one that was in use, so it counts as a rival and never as a candidate
    let copies: Vec<(&Path, Option<Check>, Option<SystemTime>)> =
        asides.iter().map(|path| (*path, (store.check)(id, path).ok(), time_of(store, path))).collect();
    let trusted = copies.iter().filter(|(_, check, _)| *check == Some(Check::Trusted));
    let (best, _, time) = trusted.max_by_key(|(_, _, time)| *time).ok_or_else(|| io::Error::other("no copy passes its check"))?;
    for (path, check, other) in &copies {
        let older = matches!((other, time), (Some(other), Some(time)) if other < time);
        if path != best && *check != Some(Check::Damaged) && !older && !same(path, best) {
            return Err(io::Error::other("which copy was in use last is not certain"));
        }
    }
    Ok(best)
}

/// Puts `from` in the place of `id`, a copy there (a damaged or refused one) moved out of the way first and kept. The copy is read and
/// checked again where it now is; unless that says one of `takes` and it is what was chosen, everything goes back.
fn promote(store: &Store, id: &str, from: &Path, takes: &[Check]) -> io::Result<()> {
    let dest = &store.dir.join(id);
    let chosen = digest(from)?;
    let kept = (!store_folder::missing(dest)?).then(|| store.dir.join(format!("{DAMAGED_PREFIX}{id}~{}", uuid::Uuid::new_v4())));
    if let Some(kept) = &kept {
        crate::fs_retry::rename(dest, kept)?;
    }
    let restore = |e: io::Error| match kept.as_ref().map(|kept| crate::fs_retry::rename(kept, dest)) {
        Some(Err(back)) => unrestored(&e, &back),
        _ => e,
    };
    crate::fs_retry::rename(from, dest).map_err(restore)?;
    let passes = (store.check)(id, dest).and_then(|check| Ok(takes.contains(&check) && digest(dest)? == chosen));
    if !passes.as_ref().is_ok_and(|ok| *ok) {
        let e = passes.err().unwrap_or_else(|| io::Error::other("the copy put back doesn't read as the one that was checked"));
        return Err(match crate::fs_retry::rename(dest, from) {
            Ok(()) => restore(e),
            Err(back) => unrestored(&e, &back),
        });
    }
    log::info!(target: "server", "{id}: its set-aside copy was put back{}", if kept.is_some() { ", the one there kept beside it" } else { "" });
    Ok(())
}

/// Deletes the set-aside copies of an id whose copy in use passes: each one plainly older than it, or the same files. Any other is kept (a
/// newer copy that is damaged may be all there is of a version), and so is one that can't be deleted now.
fn clean(store: &Store, dest: &Path, asides: &[&Path]) {
    let time = time_of(store, dest);
    for path in asides {
        let older = matches!((time_of(store, path), time), (Some(other), Some(time)) if other < time);
        if path.exists() && (older || same(path, dest) || files_in(path).is_ok_and(|files| files.is_empty())) {
            let _ = remove(path);
        }
    }
}

/// When a copy was installed: the time of its manifest, else the newest of its files (one whose manifest is gone). A time still to come was
/// written under a wrong clock and orders nothing.
pub fn time_of(store: &Store, dir: &Path) -> Option<SystemTime> {
    let written = |path: PathBuf| std::fs::metadata(path).and_then(|m| m.modified()).ok();
    let manifest = store.manifests.iter().find_map(|name| written(dir.join(name)));
    let time = manifest.or_else(|| files_in(dir).ok()?.into_iter().filter_map(written).max())?;
    (time <= SystemTime::now()).then_some(time)
}

/// Every file under `dir`, sorted. A link is an error: no copy has one.
fn files_in(dir: &Path) -> io::Result<Vec<PathBuf>> {
    let mut files = Vec::new();
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        if kind.is_dir() {
            files.extend(files_in(&entry.path())?);
        } else if kind.is_file() {
            files.push(entry.path());
        } else {
            return Err(io::Error::other("a link"));
        }
    }
    files.sort();
    Ok(files)
}

/// The hash of a copy's files, every path and byte.
pub fn digest(dir: &Path) -> io::Result<String> {
    let mut hash = Sha256::new();
    for file in files_in(dir)? {
        let bytes = std::fs::read(&file)?;
        hash.update(format!("{}\0{}\0", file.strip_prefix(dir).unwrap_or(&file).to_string_lossy(), bytes.len()).as_bytes());
        hash.update(bytes);
    }
    Ok(hash.finalize().iter().map(|b| format!("{b:02x}")).collect())
}

/// Whether two copies are byte for byte the same.
fn same(a: &Path, b: &Path) -> bool {
    matches!((digest(a), digest(b)), (Ok(a), Ok(b)) if a == b)
}

fn name_of(path: &Path) -> String {
    path.file_name().unwrap_or_default().to_string_lossy().into_owned()
}

fn remove(path: &Path) -> io::Result<()> {
    #[cfg(test)]
    store_folder::fault::check(store_folder::fault::Op::Remove, path)?;
    std::fs::remove_dir_all(path)
}

/// Moves the folder `staged` in as `dest`, a copy there set aside as `aside` first, and says whether there was one. On a failure that copy
/// is put back; when that fails too, the error says so (`is_unrestored`) and every copy stays.
pub fn swap_in(staged: &Path, dest: &Path, aside: &Path) -> io::Result<bool> {
    let had = !store_folder::missing(dest)?;
    if had {
        crate::fs_retry::rename(dest, aside)?;
    }
    let moved = crate::fs_retry::rename(staged, dest).map_err(|e| match had.then(|| crate::fs_retry::rename(aside, dest)) {
        Some(Err(back)) => unrestored(&e, &back),
        _ => e,
    });
    moved.map(|()| had)
}

/// Undoes `swap_in`: the new copy goes back to `staged`, and the one set aside (if any) back in its place.
pub fn swap_back(staged: &Path, dest: &Path, aside: Option<&Path>) -> io::Result<()> {
    crate::fs_retry::rename(dest, staged)?;
    aside.map_or(Ok(()), |aside| crate::fs_retry::rename(aside, dest))
}

/// A failed step whose undo failed too.
#[derive(Debug)]
struct Unrestored(String);

impl std::fmt::Display for Unrestored {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for Unrestored {}

/// The error for a failed step whose undo failed too: the copy that was there is out of its place, where recovery finds it.
pub fn unrestored(failed: &io::Error, back: &io::Error) -> io::Error {
    io::Error::other(Unrestored(format!(
        "{failed}; the copy that was there could not be put back ({back}): it is kept, and comes back at the next start or waits for your word"
    )))
}

/// Whether `e` left the copy that was there out of its place: then no other copy may be deleted.
pub fn is_unrestored(e: &io::Error) -> bool {
    e.get_ref().is_some_and(|inner| inner.is::<Unrestored>())
}

/// Deletes the other copies of `id` once a new one is in place and `passes` says it reads back well: an install settles what recovery left
/// waiting. What can't be deleted now goes at the next start.
pub fn settle(dir: &Path, id: &str, id_of: IdOf, passes: impl FnOnce() -> bool) {
    let Some(kept) = scan(dir, id_of).ok().and_then(|mut found| found.kept.remove(id)) else { return };
    if passes() {
        for path in kept.asides.iter().chain(&kept.damaged).chain(&kept.gone) {
            let _ = remove(path);
        }
    }
}

/// Uninstalls `id`: every set-aside copy, then the one in use (`root`, when there is one). Each is first moved to a name that says it is on
/// its way out, so all of them go or, when one can't be moved, the others are moved back and the one in use was never touched. A copy that
/// names no id is nobody's: it stays.
pub fn forget(dir: &Path, id: &str, id_of: IdOf, root: Option<&Path>) -> io::Result<()> {
    let kept = scan(dir, id_of)?.kept.remove(id).unwrap_or_default();
    let mut moved: Vec<(&Path, PathBuf)> = Vec::new();
    for path in kept.asides.iter().chain(&kept.damaged).map(PathBuf::as_path).chain(root) {
        let gone = dir.join(format!("{GONE_PREFIX}{id}~{}", uuid::Uuid::new_v4()));
        if let Err(e) = crate::fs_retry::rename(path, &gone) {
            // one that can't be moved back keeps that name beside what is left, so every start holds both
            for (from, gone) in moved.iter().rev() {
                let _ = crate::fs_retry::rename(gone, from);
            }
            return Err(e);
        }
        moved.push((path, gone));
    }
    for gone in moved.iter().map(|(_, gone)| gone).chain(&kept.gone) {
        let _ = remove(gone);
    }
    Ok(())
}

/// Runs a store's own recovery over real packages (`exercise_recovery`).
#[cfg(test)]
pub struct Exercise<'a> {
    pub root: &'a Path,
    pub id: &'a str,
    /// What ends the id in a set-aside copy's name.
    pub sep: &'a str,
    pub manifest: &'a str,
    /// A file besides the manifest whose bytes the store checks.
    pub asset: &'a str,
    /// Two packages of `id` the store would put back, with different files.
    pub files: &'a [(String, Vec<u8>)],
    pub other: &'a [(String, Vec<u8>)],
    /// Opens the store again on the same folder.
    pub restart: &'a dyn Fn(),
}

/// Every store puts back only a copy that passes its own check of identity and contents. What follows from a check is the same for all of
/// them, and tested here on its own.
#[cfg(test)]
pub fn exercise_recovery(x: &Exercise) {
    use std::fs;
    let set = |dir: &Path, files: &[(String, Vec<u8>)], age: u64| {
        let _ = fs::remove_dir_all(dir);
        store_folder::write_new(dir, files).unwrap();
        let manifest = fs::File::options().write(true).open(dir.join(x.manifest)).unwrap();
        manifest.set_modified(SystemTime::now() - std::time::Duration::from_secs(age)).unwrap();
    };
    for fault in ["corrupt", "wrong", "contents", "damaged-live"] {
        let _ = fs::remove_dir_all(x.root);
        let dest = x.root.join(x.id);
        let aside = |tag: &str| x.root.join(format!("{ASIDE_PREFIX}{}{}{tag}1111111-2222-3333-4444-555555555555", x.id, x.sep));
        let (older, newer) = (aside("1"), aside("2"));
        set(&older, x.files, 3600);
        set(&newer, x.other, 60);
        let mut named: serde_json::Value = serde_json::from_slice(&fs::read(newer.join(x.manifest)).unwrap()).unwrap();
        named["id"] = serde_json::json!("other");
        match fault {
            "corrupt" => fs::write(newer.join(x.manifest), b"{").unwrap(),
            "wrong" => fs::write(newer.join(x.manifest), named.to_string()).unwrap(),
            "contents" => fs::write(newer.join(x.asset), b"modified").unwrap(),
            _ => {
                set(&dest, x.other, 10);
                fs::write(dest.join(x.manifest), b"{").unwrap();
            }
        }
        let put_back = if fault == "damaged-live" { x.other } else { x.files };
        for start in 1..=2 {
            (x.restart)();
            let holds = |(path, bytes): &(String, Vec<u8>)| fs::read(dest.join(path)).is_ok_and(|b| b == *bytes);
            assert!(put_back.iter().all(holds), "{fault}, start {start}");
            let kept = |e: io::Result<fs::DirEntry>| {
                name_of(&e.unwrap().path()).starts_with(if fault == "damaged-live" { DAMAGED_PREFIX } else { ASIDE_PREFIX })
            };
            assert_eq!(
                fs::read_dir(x.root).unwrap().filter(|e| e.as_ref().unwrap().path().is_dir()).filter_map(|e| kept(e).then_some(())).count(),
                1,
                "{fault}, start {start}"
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store_folder::fault::{self, Op};
    use std::time::Duration;

    const ID: &str = "theme.alice.night";

    fn id_of(_: &Path, rest: &str) -> Option<String> {
        rest.rsplit_once('~').map(|(id, _)| id.to_string())
    }

    /// A copy under `name` that says `version`, installed `age` seconds ago.
    fn copy(dir: &Path, name: &str, version: &str, age: u64) -> PathBuf {
        let root = dir.join(name);
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("manifest.json"), version).unwrap();
        written(&root, SystemTime::now() - Duration::from_secs(age));
        root
    }

    fn written(root: &Path, time: SystemTime) {
        std::fs::File::options().write(true).open(root.join("manifest.json")).unwrap().set_modified(time).unwrap();
    }

    fn aside(tag: &str) -> String {
        format!("{ASIDE_PREFIX}{ID}~{tag}")
    }

    fn installed(dir: &Path) -> Option<String> {
        std::fs::read_to_string(dir.join(ID).join("manifest.json")).ok()
    }

    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        names.sort();
        names
    }

    /// What every copy says, by its folder's name (a damaged one's without its uuid).
    fn contents(dir: &Path) -> Vec<(String, String)> {
        let said = |name: &String| std::fs::read_to_string(dir.join(name).join("manifest.json")).unwrap_or_default();
        let short = |name: &String| name.strip_prefix(DAMAGED_PREFIX).map_or(name.clone(), |_| "damaged".into());
        names(dir).iter().map(|name| (short(name), said(name))).collect()
    }

    /// The check of these copies: what a copy says is what it is, and any version is one to trust.
    fn check(_: &str, root: &Path) -> io::Result<Check> {
        Ok(match std::fs::read_to_string(root.join("manifest.json")).unwrap_or_default().as_str() {
            "" | "damaged" => Check::Damaged,
            "unsigned" => Check::Untrusted,
            "withdrawn" => Check::Refused,
            "held" => return Err(io::Error::other("held")),
            _ => Check::Trusted,
        })
    }

    fn sweep(dir: &Path) {
        sweep_with(dir, &check);
    }

    fn pending(dir: &Path) -> Vec<String> {
        scan(dir, id_of).unwrap().pending(|id| check(id, &dir.join(id)))
    }

    fn sweep_with(dir: &Path, check: &dyn Fn(&str, &Path) -> io::Result<Check>) {
        recover(&Store { dir, manifests: &["manifest.json"], id_of, check });
    }

    #[test]
    fn the_newest_set_aside_copy_comes_back_whichever_is_read_first() {
        for (newest, older) in [("a", "b"), ("b", "a")] {
            let dir = tempfile::tempdir().unwrap();
            copy(dir.path(), &aside(newest), "2", 10);
            copy(dir.path(), &aside(older), "1", 3600);
            copy(dir.path(), ".import-half", "3", 0);
            for _ in 0..2 {
                sweep(dir.path());
                assert_eq!(installed(dir.path()).as_deref(), Some("2"), "newest named {newest}");
                assert_eq!(names(dir.path()), [ID]);
            }
        }
    }

    #[test]
    fn an_installed_copy_stays_and_its_set_aside_one_goes() {
        let dir = tempfile::tempdir().unwrap();
        copy(dir.path(), ID, "2", 10);
        copy(dir.path(), &aside("a"), "1", 3600);
        sweep(dir.path());
        assert_eq!(installed(dir.path()).as_deref(), Some("2"));
        assert_eq!(names(dir.path()), [ID]);
    }

    // Windows refuses to move a folder with a file in it open.
    #[cfg(windows)]
    #[test]
    fn while_the_newest_copy_is_held_no_older_one_takes_its_place() {
        let dir = tempfile::tempdir().unwrap();
        let newest = copy(dir.path(), &aside("a"), "2", 10);
        copy(dir.path(), &aside("b"), "1", 3600);
        copy(dir.path(), ".import-half", "3", 0);
        let held = std::fs::File::open(newest.join("manifest.json")).unwrap();
        sweep(dir.path());
        assert_eq!(installed(dir.path()), None);
        assert_eq!(names(dir.path()).len(), 3, "every copy waits for the next start");
        drop(held);
        sweep(dir.path());
        assert_eq!(installed(dir.path()).as_deref(), Some("2"));
        assert_eq!(names(dir.path()), [ID]);
    }

    /// The copy in use and those set aside as `a` and `b`, each what it says and how old it is; then what is left under those names.
    type Copies<'a> = [Option<(&'a str, u64)>; 3];
    type Left<'a> = [&'a str; 4];

    #[test]
    fn what_is_in_use_and_set_aside_decides_what_is_put_back_kept_and_deleted() {
        let old = 7200;
        let cases: [(&str, Copies, Left, bool); 22] = [
            // the copy in use passes: it stays, and what is plainly older goes
            ("a finished replace", [Some(("2", 10)), Some(("1", old)), None], ["2", "", "", ""], false),
            ("an unsigned copy in use", [Some(("unsigned", 10)), Some(("1", old)), None], ["unsigned", "", "", ""], false),
            ("an old damaged copy", [Some(("2", 10)), Some(("damaged", old)), None], ["2", "", "", ""], false),
            ("a newer damaged copy", [Some(("1", old)), Some(("damaged", 10)), None], ["1", "damaged", "", ""], false),
            ("a newer copy that passes", [Some(("1", old)), Some(("2", 10)), None], ["1", "2", "", ""], false),
            ("the same copy, newer", [Some(("1", old)), Some(("1", 10)), None], ["1", "", "", ""], false),
            // none in use: the newest that passes and is trusted, when no other may have been the one in use
            ("one copy", [None, Some(("1", old)), None], ["1", "", "", ""], false),
            ("a damaged newer copy", [None, Some(("damaged", 10)), Some(("1", old))], ["1", "damaged", "", ""], false),
            ("a damaged older copy", [None, Some(("2", 10)), Some(("damaged", old))], ["2", "", "", ""], false),
            ("an unsigned newer copy", [None, Some(("unsigned", 10)), Some(("1", old))], ["", "unsigned", "1", ""], true),
            ("an unsigned older copy", [None, Some(("2", 10)), Some(("unsigned", old))], ["2", "", "", ""], false),
            ("a withdrawn newer copy", [None, Some(("withdrawn", 10)), Some(("1", old))], ["", "withdrawn", "1", ""], true),
            ("a newer copy that can't be read", [None, Some(("held", 10)), Some(("1", old))], ["", "held", "1", ""], true),
            ("an older copy that can't be read", [None, Some(("2", 10)), Some(("held", old))], ["2", "", "", ""], false),
            ("none that passes", [None, Some(("damaged", 10)), Some(("damaged", old))], ["", "damaged", "damaged", ""], true),
            ("none to trust", [None, Some(("unsigned", 10)), Some(("withdrawn", old))], ["", "unsigned", "withdrawn", ""], true),
            // a damaged copy in use: the same, and it is kept beside the one put in its place
            ("a damaged copy in use", [Some(("damaged", 10)), Some(("1", old)), None], ["1", "", "", "damaged"], false),
            (
                "a damaged copy in use, none else",
                [Some(("damaged", 10)), Some(("damaged", old)), None],
                ["damaged", "damaged", "", ""],
                true,
            ),
            (
                "a damaged copy in use, unsigned",
                [Some(("damaged", 10)), Some(("unsigned", old)), None],
                ["damaged", "unsigned", "", ""],
                true,
            ),
            ("a damaged copy in use, two", [Some(("damaged", 5)), Some(("2", 10)), Some(("1", old))], ["2", "", "", "damaged"], false),
            // a copy in use that is whole and refused, or can't be read: an older one is no repair
            ("a withdrawn copy in use", [Some(("withdrawn", 10)), Some(("1", old)), None], ["withdrawn", "1", "", ""], true),
            ("a copy in use that can't be read", [Some(("held", 10)), Some(("1", old)), None], ["held", "1", "", ""], true),
        ];
        for (what, copies, left, waits) in cases {
            for tags in [["a", "b"], ["b", "a"]] {
                let dir = tempfile::tempdir().unwrap();
                let places = [ID.to_string(), aside(tags[0]), aside(tags[1])];
                for (name, (says, age)) in places.iter().zip(copies).filter_map(|(name, c)| Some((name, c?))) {
                    copy(dir.path(), name, says, age);
                }
                copy(dir.path(), ".import-half", "3", 0);
                let named = places.iter().map(String::as_str).chain(["damaged"]).zip(left).filter(|(_, says)| !says.is_empty());
                let mut expected: Vec<(String, String)> = named.map(|(name, says)| (name.to_string(), says.to_string())).collect();
                if waits {
                    expected.push((".import-half".into(), "3".into()));
                }
                expected.sort();
                for start in 1..=3 {
                    sweep(dir.path());
                    let mut now = contents(dir.path());
                    now.sort();
                    assert_eq!(now, expected, "{what}, start {start}, read {tags:?}");
                }
                // a copy in use that can't be read is in the list as that, so its id isn't named as waiting
                let named = waits && left[0] != "held";
                assert_eq!(pending(dir.path()), if named { vec![ID.to_string()] } else { vec![] }, "{what}");
            }
        }
    }

    #[test]
    fn times_that_order_nothing_leave_every_copy_unless_they_are_the_same() {
        let now = SystemTime::now();
        for (what, a, b) in [
            ("one time", now - Duration::from_secs(60), now - Duration::from_secs(60)),
            ("a time still to come", now + Duration::from_secs(86400), now - Duration::from_secs(60)),
            ("two of them", now + Duration::from_secs(86400), now + Duration::from_secs(86500)),
        ] {
            let dir = tempfile::tempdir().unwrap();
            written(&copy(dir.path(), &aside("a"), "2", 0), a);
            written(&copy(dir.path(), &aside("b"), "1", 0), b);
            for _ in 0..2 {
                sweep(dir.path());
                assert_eq!(names(dir.path()), [aside("a"), aside("b")], "{what}: which was in use is not known");
            }
            std::fs::write(dir.path().join(aside("a")).join("manifest.json"), "1").unwrap();
            written(&dir.path().join(aside("a")), a);
            for _ in 0..2 {
                sweep(dir.path());
                assert_eq!(contents(dir.path()), [(ID.to_string(), "1".to_string())], "{what}: the same files are no conflict");
            }
        }
    }

    #[test]
    fn a_folder_that_cannot_be_read_whole_is_left_as_it_is() {
        for (op, name) in [(Op::List, ""), (Op::Entry, "~a"), (Op::FileType, "~b"), (Op::Entry, ".import-half")] {
            let dir = tempfile::tempdir().unwrap();
            copy(dir.path(), &aside("a"), "2", 10);
            copy(dir.path(), &aside("b"), "1", 3600);
            copy(dir.path(), ".import-half", "3", 0);
            copy(dir.path(), &format!("{GONE_PREFIX}theme.alice.other~x"), "0", 0);
            let before = names(dir.path());
            let failing = fault::fail(op, name);
            assert!(forget(dir.path(), ID, id_of, None).is_err(), "{op:?}: not known to be every copy");
            sweep(dir.path());
            assert_eq!(names(dir.path()), before, "{op:?}: nothing moved or deleted on half a listing");
            drop(failing);
            sweep(dir.path());
            assert_eq!(names(dir.path()), [ID]);
        }
        let dir = tempfile::tempdir().unwrap();
        let obstructed = dir.path().join("store");
        std::fs::write(&obstructed, "not a folder").unwrap();
        assert!(forget(&obstructed, ID, id_of, None).is_err());
    }

    #[test]
    fn a_move_that_fails_leaves_every_copy_for_the_next_start() {
        let after = [(ID.to_string(), "1".to_string()), ("damaged".to_string(), "damaged".to_string())];
        // the move in; the damaged copy's way out; the move in and then the damaged copy's way back
        for failing in [vec!["~a"], vec![ID], vec!["~a", DAMAGED_PREFIX]] {
            let dir = tempfile::tempdir().unwrap();
            copy(dir.path(), ID, "damaged", 10);
            copy(dir.path(), &aside("a"), "1", 3600);
            copy(dir.path(), &aside("b"), "0", 7200);
            let guards: Vec<_> = failing.iter().map(|name| fault::fail(Op::Rename, name)).collect();
            sweep(dir.path());
            let mut says: Vec<String> = contents(dir.path()).into_iter().map(|(_, says)| says).collect();
            says.sort();
            assert_eq!(says, ["0", "1", "damaged"], "{failing:?}");
            drop(guards);
            for _ in 0..2 {
                sweep(dir.path());
                let mut now = contents(dir.path());
                now.sort_by(|a, b| b.cmp(a));
                assert_eq!(now, after, "{failing:?}");
            }
        }
    }

    #[test]
    fn a_copy_that_does_not_read_back_where_it_was_put_goes_back_and_nothing_is_deleted() {
        for damaged in [false, true] {
            let dir = tempfile::tempdir().unwrap();
            if damaged {
                copy(dir.path(), ID, "damaged", 10);
            }
            copy(dir.path(), &aside("a"), "2", 60);
            copy(dir.path(), &aside("b"), "1", 3600);
            let before = contents(dir.path());
            let broken = |id: &str, root: &Path| match root.ends_with(ID) {
                true => Ok(Check::Damaged),
                false => check(id, root),
            };
            for _ in 0..2 {
                sweep_with(dir.path(), &broken);
                assert_eq!(contents(dir.path()), before);
            }
        }
    }

    #[test]
    fn a_failed_replace_puts_the_old_copy_back_and_says_when_it_could_not() {
        let dir = tempfile::tempdir().unwrap();
        let (dest, old) = (copy(dir.path(), ID, "1", 3600), dir.path().join(aside("a")));
        let staged = copy(dir.path(), ".import-new", "2", 0);
        let failing = fault::fail(Op::Rename, ".import-new");
        let e = swap_in(&staged, &dest, &old).unwrap_err();
        assert!(!is_unrestored(&e), "{e}");
        assert_eq!((installed(dir.path()).as_deref(), old.exists(), staged.exists()), (Some("1"), false, true));
        let back = fault::fail(Op::Rename, "~a");
        let e = swap_in(&staged, &dest, &old).unwrap_err();
        assert!(is_unrestored(&e) && e.to_string().contains("could not be put back"), "{e}");
        drop((failing, back));
        assert_eq!(names(dir.path()), [".import-new".to_string(), aside("a")], "both copies are kept");
        sweep(dir.path());
        assert_eq!(contents(dir.path()), [(ID.to_string(), "1".to_string())], "the next start puts the old one back");
    }

    #[test]
    fn forget_deletes_the_set_aside_copies_of_one_id() {
        let dir = tempfile::tempdir().unwrap();
        copy(dir.path(), &format!("{ASIDE_PREFIX}{ID}~a"), "1", 10);
        copy(dir.path(), &format!("{ASIDE_PREFIX}theme.alice.other~b"), "1", 10);
        forget(dir.path(), ID, id_of, None).unwrap();
        assert_eq!(names(dir.path()), [format!("{ASIDE_PREFIX}theme.alice.other~b")]);
        forget(&dir.path().join("gone"), ID, id_of, None).unwrap();
    }

    #[test]
    fn an_uninstall_takes_every_copy_or_none_and_none_comes_back() {
        let dir = tempfile::tempdir().unwrap();
        let root = copy(dir.path(), ID, "2", 10);
        copy(dir.path(), &aside("a"), "1", 3600);
        copy(dir.path(), &format!("{DAMAGED_PREFIX}{ID}~x"), "damaged", 60);
        let before = names(dir.path());
        for held in [ID, &aside("a"), DAMAGED_PREFIX] {
            let failing = fault::fail(Op::Rename, held);
            assert!(forget(dir.path(), ID, id_of, Some(&root)).is_err());
            assert_eq!(names(dir.path()), before, "{held} is held: nothing was removed");
            drop(failing);
        }
        // the set-aside copies go first: whatever stops it there, even with no way back, the one in use was never touched
        let failing = (fault::fail(Op::Rename, "~a"), fault::fail(Op::Rename, GONE_PREFIX));
        assert!(forget(dir.path(), ID, id_of, Some(&root)).is_err());
        assert_eq!(names(dir.path()), before);
        drop(failing);
        // files Windows holds after the move: the copies are out of their places, and the next start finishes
        let failing = fault::fail(Op::Remove, GONE_PREFIX);
        forget(dir.path(), ID, id_of, Some(&root)).unwrap();
        assert!(names(dir.path()).iter().all(|name| name.starts_with(GONE_PREFIX)) && names(dir.path()).len() == 3);
        drop(failing);
        for _ in 0..2 {
            sweep(dir.path());
            assert!(names(dir.path()).is_empty(), "nothing came back");
        }
    }

    /// What every copy says, whatever its folder is called now.
    fn says(dir: &Path) -> Vec<String> {
        let mut says: Vec<String> = contents(dir).into_iter().map(|(_, says)| says).collect();
        says.sort();
        says
    }

    /// What an uninstall finds: the copy in use, then the ones set aside, by what they say and their age.
    type Found<'a> = (&'a str, Option<(&'a str, u64)>, &'a [(&'a str, u64)]);
    const UNINSTALLS: [Found; 4] = [
        ("two copies of one time, none in use", None, &[("1", 60), ("2", 60)]),
        ("two copies of one time, a damaged one in use", Some(("damaged", 10)), &[("1", 60), ("2", 60)]),
        ("a certain copy, a damaged one in use", Some(("damaged", 10)), &[("1", 60)]),
        ("a copy in use that passes", Some(("3", 10)), &[("1", 60), ("2", 7200)]),
    ];

    fn uninstall_of((_, live, asides): Found) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        if let Some((says, age)) = live {
            copy(dir.path(), ID, says, age);
        }
        let now = SystemTime::now();
        for ((says, age), tag) in asides.iter().zip(["a", "b"]) {
            written(&copy(dir.path(), &aside(tag), says, 0), now - Duration::from_secs(*age));
        }
        dir
    }

    #[test]
    fn an_uninstall_killed_between_any_two_steps_brings_no_copy_back() {
        for case in UNINSTALLS {
            let (what, live, _) = case;
            for n in 1.. {
                let dir = uninstall_of(case);
                let before = says(dir.path());
                let root = live.map(|_| dir.path().join(ID));
                let killed = fault::killed_at(n, || forget(dir.path(), ID, id_of, root.as_deref()).unwrap());
                let left = names(dir.path());
                let at = format!("{what}, killed at step {n}: {left:?}");
                let begun = left.iter().any(|name| name.starts_with(GONE_PREFIX));
                let done = left.iter().all(|name| name.starts_with(GONE_PREFIX));
                sweep(dir.path());
                let after = contents(dir.path());
                for _ in 0..2 {
                    sweep(dir.path());
                    assert_eq!(contents(dir.path()), after, "{at}");
                }
                if done {
                    assert_eq!(after, [], "every copy was on its way out, so it is finished; {at}");
                } else if begun {
                    assert_eq!(installed(dir.path()).as_deref(), live.map(|(says, _)| says), "nothing takes its place; {at}");
                    if live.is_none_or(|(says, _)| says == "damaged") {
                        assert_eq!((says(dir.path()), pending(dir.path())), (before, vec![ID.to_string()]), "every copy waits; {at}");
                    }
                }
                if !killed {
                    break;
                }
            }
        }
    }

    #[test]
    fn an_uninstall_that_failed_and_could_not_be_undone_deletes_nothing_at_the_next_start() {
        let dir = uninstall_of(UNINSTALLS[1]);
        let (before, root) = (says(dir.path()), dir.path().join(ID));
        let failing = (fault::fail(Op::Rename, "~b"), fault::fail(Op::Rename, GONE_PREFIX));
        assert!(forget(dir.path(), ID, id_of, Some(&root)).is_err());
        drop(failing);
        for _ in 0..2 {
            sweep(dir.path());
            assert_eq!((says(dir.path()), installed(dir.path()).as_deref()), (before.clone(), Some("damaged")));
            assert_eq!(pending(dir.path()), [ID]);
        }
        forget(dir.path(), ID, id_of, Some(&root)).unwrap();
        assert!(names(dir.path()).is_empty(), "asked again, it goes whole");
    }

    #[test]
    fn a_recovery_killed_between_any_two_steps_ends_the_same_at_the_next_start() {
        for (live, after) in [(None, vec!["2"]), (Some(("damaged", 10)), vec!["2", "damaged"])] {
            for n in 1.. {
                let dir = uninstall_of(("", live, &[("2", 60), ("1", 7200)]));
                let killed = fault::killed_at(n, || sweep(dir.path()));
                for _ in 0..2 {
                    sweep(dir.path());
                    assert_eq!(
                        (installed(dir.path()).as_deref(), says(dir.path())),
                        (Some("2"), after.iter().map(|s| s.to_string()).collect()),
                        "step {n}"
                    );
                }
                if !killed {
                    break;
                }
            }
        }
    }

    #[test]
    fn a_copy_the_user_puts_back_settles_only_what_is_older_or_the_same() {
        let dir = tempfile::tempdir().unwrap();
        let chosen = copy(dir.path(), &aside("a"), "unsigned", 60);
        copy(dir.path(), &aside("b"), "1", 3600);
        copy(dir.path(), &aside("c"), "2", 10);
        copy(dir.path(), ID, "withdrawn", 5);
        let store = Store { dir: dir.path(), manifests: &["manifest.json"], id_of, check: &check };
        let failing = fault::fail(Op::Rename, &aside("a"));
        assert!(put_back(&store, ID, &chosen).is_err());
        drop(failing);
        assert_eq!((installed(dir.path()).as_deref(), names(dir.path()).len()), (Some("withdrawn"), 4), "nothing moved");
        put_back(&store, ID, &chosen).unwrap();
        for _ in 0..2 {
            let left =
                [("damaged", "withdrawn"), (&aside("c"), "2"), (ID, "unsigned")].map(|(name, says)| (name.to_string(), says.to_string()));
            assert_eq!(contents(dir.path()), left);
            sweep(dir.path());
        }
        let refused = put_back(&store, ID, &copy(dir.path(), &aside("d"), "withdrawn", 1));
        assert!(refused.is_err() && installed(dir.path()).as_deref() == Some("unsigned"));
    }

    #[test]
    fn a_copy_that_names_no_package_is_kept_and_stops_no_other() {
        let dir = tempfile::tempdir().unwrap();
        let nameless = format!("{ASIDE_PREFIX}unknown");
        copy(dir.path(), &nameless, "1", 10);
        copy(dir.path(), &aside("a"), "1", 10);
        sweep(dir.path());
        assert_eq!(names(dir.path()), [nameless.clone(), ID.to_string()]);
        copy(dir.path(), &aside("b"), "0", 60);
        forget(dir.path(), ID, id_of, Some(&dir.path().join(ID))).unwrap();
        for _ in 0..2 {
            sweep(dir.path());
            assert_eq!(names(dir.path()), [nameless.as_str()], "kept, and nobody's");
        }
    }

    #[test]
    fn an_install_settles_what_waited_once_it_reads_back() {
        let dir = tempfile::tempdir().unwrap();
        copy(dir.path(), ID, "3", 0);
        copy(dir.path(), &aside("a"), "damaged", 10);
        copy(dir.path(), &format!("{DAMAGED_PREFIX}{ID}~x"), "damaged", 60);
        copy(dir.path(), &format!("{ASIDE_PREFIX}theme.alice.other~b"), "1", 10);
        settle(dir.path(), ID, id_of, || false);
        assert_eq!(names(dir.path()).len(), 4, "the new copy didn't read back: every other stays");
        settle(dir.path(), ID, id_of, || true);
        assert_eq!(names(dir.path()), [format!("{ASIDE_PREFIX}theme.alice.other~b"), ID.to_string()]);
    }
}
