// The data folder's file access as the Node server does it: JSON read as UTF-8 (any failure is "absent"), and writes
// to `<file>.tmp` renamed over the file, so a reader never sees half a file.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::json;

/// `fs.readFileSync(file, "utf8")`: invalid UTF-8 reads as U+FFFD.
pub fn read_text(file: &Path) -> io::Result<String> {
    fs::read(file).map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
}

/// The JSON in `file`, or `None` when it is missing or unreadable.
pub fn read_json(file: &Path) -> Option<Value> {
    json::parse(&read_text(file).ok()?)
}

fn tmp_of(file: &Path) -> PathBuf {
    let mut name = file.as_os_str().to_owned();
    name.push(".tmp");
    PathBuf::from(name)
}

/// `write_atomic` through a tmp file of its own (`<file>.<pid>-<n>.tmp`), removed if the write fails: two writers of one
/// file (a stopped server's late write and the next server's) never share a tmp, so a rename only ever publishes a file
/// its own writer finished.
pub fn write_atomic_unique(file: &Path, bytes: &[u8]) -> io::Result<()> {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let mut name = file.as_os_str().to_owned();
    name.push(format!(".{}-{n}.tmp", std::process::id()));
    let tmp = PathBuf::from(name);
    let written = fs::write(&tmp, bytes).and_then(|()| crate::fs_retry::rename(&tmp, file));
    if written.is_err() {
        let _ = crate::fs_retry::remove_file(&tmp);
    }
    written
}

/// Writes `bytes` to `<file>.tmp`, then renames it over `file`.
pub fn write_atomic(file: &Path, bytes: &[u8]) -> io::Result<()> {
    let tmp = tmp_of(file);
    fs::write(&tmp, bytes)?;
    crate::fs_retry::rename(&tmp, file)
}
