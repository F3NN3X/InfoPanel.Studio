// Reading a store's folder (packages.rs, packs.rs, widgets.rs, set_aside.rs) so that a failure is never taken for an answer: a folder
// that isn't there yet is an empty store, while one that can't be listed, an entry that can't be read or a registry that isn't one says
// nothing about what is stored. Such a read is an `Unreadable` error, which the routes answer as 503
// `{ "error", "code": "store_unreadable" }`: content that was read and refused stays the store's own answer about that entry.
//
// One package whose own files can't be read is no reason to hide the others: the store lists it with `"unreadable": true`, which says
// neither that it is gone nor that it is refused, so a reader keeps what it has of it. It can be removed, and nothing replaces it (its
// signer can't be checked).
//
// The header `PENDING` on a store's list names the ids recovery left waiting (set_aside.rs): a copy of each is kept in the store, and
// none is in use. Ids only, comma-separated, and no header when there are none. The list itself is whole without them. Installing the
// id again, or deleting it, settles it.

use std::fs::DirEntry;
use std::io;
use std::path::{Path, PathBuf};

use axum::body::Body;
use axum::http::{HeaderValue, Response};
use serde_json::json;

use crate::http;

/// The header that names the ids whose recovery waits, the same on every store's list.
pub const PENDING: &str = "X-Recovery-Pending";
/// The code of a 503 that says a store couldn't be read.
pub const UNREADABLE: &str = "store_unreadable";

/// A store's folder, an entry of it or its registry that couldn't be read: an `io::Error` through the store's functions, so `?` carries it
/// to the route.
#[derive(Debug)]
struct Unreadable(String);

impl std::fmt::Display for Unreadable {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{} can't be read right now", self.0)
    }
}

impl std::error::Error for Unreadable {}

/// The error for `what` (an id or a name the user knows, never a path) not being readable, its cause in the log.
pub fn unreadable(what: &str, cause: impl std::fmt::Display) -> io::Error {
    log::warn!(target: "server", "{what} can't be read: {cause}");
    io::Error::other(Unreadable(what.to_string()))
}

/// Whether `e` says a store couldn't be read, not that a write to it failed.
pub fn is_unreadable(e: &io::Error) -> bool {
    e.get_ref().is_some_and(|inner| inner.is::<Unreadable>())
}

/// `done`, with a store that couldn't be read answered as that: in JSON with the code, or in plain text on the routes whose refusals are
/// plain text (the studio shows them as they are).
pub fn answered(done: io::Result<Response<Body>>, text: bool) -> io::Result<Response<Body>> {
    match done {
        Err(e) if is_unreadable(&e) && text => Ok(http::text(503, e.to_string())),
        Err(e) if is_unreadable(&e) => Ok(http::json(503, &json!({ "error": e.to_string(), "code": UNREADABLE }))),
        done => done,
    }
}

/// Names the ids whose recovery waits on a store's list.
pub fn name_pending(reply: &mut Response<Body>, ids: &[String]) {
    if let Some(value) = (!ids.is_empty()).then(|| HeaderValue::from_str(&ids.join(", ")).ok()).flatten() {
        reply.headers_mut().insert(PENDING, value);
    }
}

/// One entry of a store's folder. `is_dir`: a folder itself, never a link to one.
pub struct Entry {
    pub name: String,
    pub path: PathBuf,
    pub is_dir: bool,
}

/// What a store's folder is called in a message: its own name ("packages").
fn called(dir: &Path) -> String {
    format!("the {} folder", dir.file_name().unwrap_or_default().to_string_lossy())
}

/// Every entry of a store's folder in one pass; none when there is no folder yet. Half a listing is an error, never a shorter one.
pub fn entries(dir: &Path) -> io::Result<Vec<Entry>> {
    let listed = match read_dir(dir) {
        Ok(listed) => listed,
        // a link to a folder that is gone is there, and can't be listed
        Err(e) if e.kind() == io::ErrorKind::NotFound && missing(dir)? => return Ok(Vec::new()),
        Err(e) => return Err(unreadable(&called(dir), e)),
    };
    let entry = |entry: io::Result<DirEntry>| {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        #[cfg(test)]
        fault::check(fault::Op::FileType, &entry.path())?;
        Ok(Entry { name, path: entry.path(), is_dir: entry.file_type()?.is_dir() })
    };
    listed.map(entry).collect::<io::Result<Vec<Entry>>>().map_err(|e| unreadable(&called(dir), e))
}

/// Whether nothing is at `path` (not even a link); an error when that can't be told.
pub fn missing(path: &Path) -> io::Result<bool> {
    match std::fs::symlink_metadata(path) {
        Ok(_) => Ok(false),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(true),
        Err(e) => Err(unreadable(&path.file_name().unwrap_or_default().to_string_lossy(), e)),
    }
}

/// The canonical folder `name` of the store `dir`, when it is a real folder (not a link) right under it.
pub fn folder(dir: &Path, name: &str) -> io::Result<Option<PathBuf>> {
    if missing(dir)? {
        return Ok(None);
    }
    let base = std::fs::canonicalize(dir).map_err(|e| unreadable(&called(dir), e))?;
    if !base.is_dir() {
        return Err(unreadable(&called(dir), "it is not a folder"));
    }
    let path = base.join(name);
    if missing(&path)? || std::fs::symlink_metadata(&path).map_err(|e| unreadable(name, e))?.file_type().is_symlink() {
        return Ok(None);
    }
    let real = std::fs::canonicalize(&path).map_err(|e| unreadable(name, e))?;
    Ok((real.parent() == Some(base.as_path()) && real.is_dir()).then_some(real))
}

/// The bytes of `path`, or `None` when it isn't there.
pub fn read_file(path: &Path) -> io::Result<Option<Vec<u8>>> {
    match std::fs::read(path) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(unreadable(&path.file_name().unwrap_or_default().to_string_lossy(), e)),
    }
}

/// The bytes of the files under `dir`, as far as they can be told: what a copy that can't be read counts for.
pub fn size_of(dir: &Path) -> u64 {
    let entries = std::fs::read_dir(dir).into_iter().flatten().flatten();
    let size = |e: DirEntry| match e.file_type() {
        Ok(kind) if kind.is_dir() => size_of(&e.path()),
        Ok(kind) if kind.is_file() => e.metadata().map_or(0, |m| m.len()),
        _ => 0,
    };
    entries.map(size).sum()
}

/// Writes `files` into `dir`, a new folder beside the packages. One that fails leaves no folder.
pub fn write_new(dir: &Path, files: &[(String, Vec<u8>)]) -> io::Result<()> {
    let write = |(path, bytes): &(String, Vec<u8>)| {
        let target = dir.join(path);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)?;
        }
        #[cfg(test)]
        fault::check(fault::Op::Write, &target)?;
        std::fs::write(target, bytes)
    };
    files.iter().try_for_each(write).inspect_err(|_| {
        let _ = std::fs::remove_dir_all(dir);
    })
}

/// `std::fs::read_dir`, where a test can make the listing or one entry of it fail (`fault`).
pub fn read_dir(dir: &Path) -> io::Result<impl Iterator<Item = io::Result<DirEntry>>> {
    #[cfg(test)]
    fault::check(fault::Op::List, dir)?;
    let entries = std::fs::read_dir(dir)?;
    #[cfg(test)]
    let entries = entries.map(|entry| entry.and_then(|e| fault::check(fault::Op::Entry, &e.path()).map(|()| e)));
    Ok(entries)
}

/// Failures a test asks for, on its own thread: a step on a path whose name holds a text fails while the guard lives.
#[cfg(test)]
pub mod fault {
    use std::cell::{Cell, RefCell};
    use std::io;
    use std::path::Path;

    #[derive(Clone, Copy, PartialEq, Eq, Debug)]
    pub enum Op {
        /// Listing a folder.
        List,
        /// Reading one entry of a listing.
        Entry,
        /// Asking what an entry is.
        FileType,
        /// Moving a file or folder away from its path (fs_retry.rs).
        Rename,
        /// Deleting a folder (set_aside.rs).
        Remove,
        /// Writing a file of a new copy (`write_new`).
        Write,
    }

    thread_local! {
        static FAULTS: RefCell<Vec<(Op, String)>> = const { RefCell::new(Vec::new()) };
        static KILL: Cell<Option<u32>> = const { Cell::new(None) };
    }

    /// Runs `f` until its `n`th move or deletion, where the process is killed: that step and everything after it, an undo included, never
    /// happens. Whether it was killed.
    pub fn killed_at(n: u32, f: impl FnOnce()) -> bool {
        KILL.set(Some(n));
        let killed = std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)).is_err();
        KILL.set(None);
        killed
    }

    pub struct Guard;

    impl Drop for Guard {
        fn drop(&mut self) {
            FAULTS.with_borrow_mut(Vec::clear);
        }
    }

    pub fn fail(op: Op, name: &str) -> Guard {
        FAULTS.with_borrow_mut(|f| f.push((op, name.to_string())));
        Guard
    }

    pub fn check(op: Op, path: &Path) -> io::Result<()> {
        if let Some(left) = KILL.get().filter(|_| matches!(op, Op::Rename | Op::Remove)) {
            KILL.set(Some(left - 1));
            assert!(left > 1, "killed before {op:?}");
        }
        let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
        let hit = FAULTS.with_borrow(|f| f.iter().any(|(o, n)| *o == op && name.contains(n.as_str())));
        if hit {
            return Err(io::Error::other(format!("{op:?} failed on purpose")));
        }
        Ok(())
    }
}
