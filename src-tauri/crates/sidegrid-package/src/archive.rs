// Archives (docs/package-format.md, Archive rules): a package's files read from a ZIP or a folder, checked against the rules
// before anything reads what they mean, and written back as a deterministic ZIP.
//
// A path is checked as text before it is ever joined to a folder: relative, `/`-separated, each segment from a small alphabet,
// no `.`/`..`, no leading dot, no Windows device names, at most 8 levels, an allowed extension. Two paths that differ only in
// case are refused, since Windows and macOS disks keep only one of them. Links are never followed: a folder entry that is a link
// is refused, and so is a ZIP entry whose mode says it is one.
//
// OS clutter that archivers add on their own (`__MACOSX/`, `.DS_Store`, `Thumbs.db`, `desktop.ini`) is dropped quietly rather
// than refused, so a ZIP made with the Finder's or Explorer's Compress works.

use std::collections::BTreeMap;
use std::io::{Cursor, Read};
use std::path::Path;

/// A package's files: path and bytes, in byte order of their paths.
pub type Files = Vec<(String, Vec<u8>)>;

/// The archive's limits. The app may lower them per kind; Themely uses the defaults.
#[derive(Clone, Copy, Debug)]
pub struct Limits {
    pub max_bytes: u64,
    pub max_files: usize,
    pub max_file_bytes: u64,
}

pub const DEFAULT_LIMITS: Limits = Limits { max_bytes: 8 * 1024 * 1024, max_files: 256, max_file_bytes: 4 * 1024 * 1024 };

/// Path depth: at most this many segments.
const MAX_DEPTH: usize = 8;
const MAX_SEGMENT: usize = 64;
/// `ts` is for authors (TypeScript sources and declarations beside the compiled script): kept in the package, never served.
const EXTENSIONS: [&str; 13] = ["json", "js", "ts", "css", "svg", "png", "jpg", "webp", "gif", "woff2", "txt", "md", "minisig"];
const BARE_NAMES: [&str; 3] = ["LICENSE", "LICENCE", "COPYING"];
const DEVICE_NAMES: [&str; 22] = [
    "con", "prn", "aux", "nul", "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8", "com9", "lpt1", "lpt2", "lpt3", "lpt4",
    "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
];
const CLUTTER: [&str; 3] = [".DS_Store", "Thumbs.db", "desktop.ini"];

/// Whether `path` is OS clutter to drop.
fn is_clutter(path: &str) -> bool {
    path.split('/').next() == Some("__MACOSX") || path.rsplit('/').next().is_some_and(|name| CLUTTER.contains(&name))
}

/// Why `path` is not a package path, if it is not.
pub fn check_path(path: &str) -> Result<(), String> {
    let refuse = |why: &str| Err(format!("{path}: {why}"));
    if path.is_empty() || path.starts_with('/') || path.ends_with('/') || path.contains('\\') || path.contains("//") {
        return refuse("not a relative path with / separators");
    }
    let segments: Vec<&str> = path.split('/').collect();
    if segments.len() > MAX_DEPTH {
        return refuse("more than 8 folders deep");
    }
    for segment in &segments {
        if segment.len() > MAX_SEGMENT || !segment.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b)) {
            return refuse("a name may hold only letters, digits, '.', '_' and '-', up to 64 of them");
        }
        if *segment == "." || *segment == ".." || segment.starts_with('.') {
            return refuse("hidden files and '.' or '..' are not allowed");
        }
        let stem = segment.split('.').next().unwrap_or_default().to_ascii_lowercase();
        if DEVICE_NAMES.contains(&stem.as_str()) {
            return refuse("a Windows device name");
        }
    }
    let name = segments[segments.len() - 1];
    match name.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() && EXTENSIONS.contains(&ext) => Ok(()),
        None if BARE_NAMES.contains(&name) => Ok(()),
        _ => refuse("not a file type a package may hold"),
    }
}

/// The files of a package from raw entries (path, bytes): clutter dropped, one top folder removed when every entry sits in it,
/// then every path and limit checked and the files sorted by path. Errors name every problem found, not just the first.
pub fn from_entries(entries: Vec<(String, Vec<u8>)>, limits: &Limits) -> Result<Files, Vec<String>> {
    let mut entries: Vec<(String, Vec<u8>)> = entries.into_iter().filter(|(p, _)| !is_clutter(p)).collect();
    let is_manifest = |p: &str| p == "widget.json" || p == "theme.json";
    if !entries.iter().any(|(p, _)| is_manifest(p)) {
        let top = entries.first().and_then(|(p, _)| p.split_once('/').map(|(t, _)| t.to_string()));
        if let Some(top) = top {
            let prefix = format!("{top}/");
            if entries.iter().all(|(p, _)| p.starts_with(&prefix)) {
                entries = entries.into_iter().map(|(p, b)| (p[prefix.len()..].to_string(), b)).collect();
            }
        }
    }
    let mut errors = Vec::new();
    if entries.len() > limits.max_files {
        errors.push(format!("the package has {} files; at most {} are allowed", entries.len(), limits.max_files));
    }
    let mut total = 0u64;
    let mut by_lower: BTreeMap<String, &str> = BTreeMap::new();
    for (path, bytes) in &entries {
        if let Err(e) = check_path(path) {
            errors.push(e);
            continue;
        }
        let size = bytes.len() as u64;
        total += size;
        if size > limits.max_file_bytes {
            errors.push(format!("{path}: {size} bytes; a file may be at most {}", limits.max_file_bytes));
        }
        if let Some(other) = by_lower.insert(path.to_ascii_lowercase(), path) {
            errors.push(format!("{path}: differs from {other} only in capitals"));
        }
    }
    if total > limits.max_bytes {
        errors.push(format!("the package is {total} bytes; at most {} are allowed", limits.max_bytes));
    }
    let manifests: Vec<&str> = entries.iter().map(|(p, _)| p.as_str()).filter(|p| is_manifest(p)).collect();
    match manifests.as_slice() {
        [_] => {}
        [] => errors.push("the package has no widget.json or theme.json at its top".into()),
        _ => errors.push("the package has both widget.json and theme.json".into()),
    }
    if !errors.is_empty() {
        return Err(errors);
    }
    entries.sort_by(|a, b| a.0.as_bytes().cmp(b.0.as_bytes()));
    Ok(entries)
}

/// The files of a package ZIP. Entries are read with their sizes capped, so a ZIP that claims less than it holds can't fill memory.
pub fn read_zip(bytes: &[u8], limits: &Limits) -> Result<Files, Vec<String>> {
    if bytes.len() as u64 > limits.max_bytes.saturating_add(1024 * 1024) {
        return Err(vec![format!("the ZIP is {} bytes; at most {} are allowed", bytes.len(), limits.max_bytes)]);
    }
    let one = |e: String| vec![e];
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|e| one(format!("not a ZIP file: {e}")))?;
    if zip.len() > limits.max_files * 2 + 16 {
        return Err(one(format!("the ZIP has {} entries; a package has at most {} files", zip.len(), limits.max_files)));
    }
    let mut entries = Vec::new();
    let mut errors = Vec::new();
    let mut total = 0u64;
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(|e| one(format!("a ZIP entry can't be read: {e}")))?;
        let name = String::from_utf8_lossy(entry.name_raw()).into_owned();
        if entry.is_dir() {
            continue;
        }
        if entry.is_symlink() {
            errors.push(format!("{name}: a link; packages can't hold links"));
            continue;
        }
        let cap = limits.max_file_bytes.min(limits.max_bytes.saturating_sub(total)) + 1;
        let mut data = Vec::new();
        if let Err(e) = (&mut entry).take(cap).read_to_end(&mut data) {
            errors.push(format!("{name}: can't be read: {e}"));
            continue;
        }
        total += data.len() as u64;
        if total > limits.max_bytes {
            return Err(one(format!("the package holds more than {} bytes", limits.max_bytes)));
        }
        entries.push((name, data));
    }
    if !errors.is_empty() {
        return Err(errors);
    }
    from_entries(entries, limits)
}

/// What a walk of a package folder found wrong: what couldn't be read, and what breaks the rules.
#[derive(Default)]
struct Walked {
    unread: Vec<String>,
    broken: Vec<String>,
}

/// Why a package folder gave no files. `unreadable`: a folder or a file of it couldn't be read now, so the problems say nothing about
/// what it holds; else it was read whole and breaks the archive's rules.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FolderProblems {
    pub unreadable: bool,
    pub problems: Vec<String>,
}

/// The files of a package folder (Load unpacked, `sidegrid-package check <folder>`). A link anywhere is refused, never followed.
pub fn read_dir(root: &Path, limits: &Limits) -> Result<Files, Vec<String>> {
    read_folder(root, limits).map_err(|e| e.problems)
}

/// `read_dir`, saying whether the folder was read and refused or couldn't be read. A problem names a file by its path in the package,
/// never the folder's own.
pub fn read_folder(root: &Path, limits: &Limits) -> Result<Files, FolderProblems> {
    fn walk(root: &Path, dir: &Path, out: &mut Vec<(String, Vec<u8>)>, errors: &mut Walked, limits: &Limits, depth: usize) {
        let rel_of = |path: &Path| match path.strip_prefix(root) {
            Ok(rel) if !rel.as_os_str().is_empty() => rel.to_string_lossy().replace('\\', "/"),
            _ => "the folder".into(),
        };
        let mut items = match std::fs::read_dir(dir).and_then(Iterator::collect::<std::io::Result<Vec<_>>>) {
            Ok(items) => items,
            Err(e) => return errors.unread.push(format!("{}: can't be read: {e}", rel_of(dir))),
        };
        items.sort_by_key(|e| e.file_name());
        for item in items {
            let path = item.path();
            let rel = rel_of(&path);
            let meta = match std::fs::symlink_metadata(&path) {
                Ok(meta) => meta,
                Err(e) => {
                    errors.unread.push(format!("{rel}: can't be read: {e}"));
                    continue;
                }
            };
            if meta.file_type().is_symlink() {
                errors.broken.push(format!("{rel}: a link; packages can't hold links"));
            } else if meta.is_dir() {
                if depth >= MAX_DEPTH || is_clutter(&rel) || rel.rsplit('/').next().is_some_and(|n| n.starts_with('.')) {
                    continue;
                }
                walk(root, &path, out, errors, limits, depth + 1);
            } else if out.len() > limits.max_files || meta.len() > limits.max_file_bytes {
                errors.broken.push(format!("{rel}: over the package's limits"));
            } else {
                match std::fs::read(&path) {
                    Ok(bytes) => out.push((rel, bytes)),
                    Err(e) => errors.unread.push(format!("{rel}: can't be read: {e}")),
                }
            }
        }
    }
    let mut entries = Vec::new();
    let mut errors = Walked::default();
    walk(root, root, &mut entries, &mut errors, limits, 1);
    // A folder in development holds dotfiles (`.git`, `.gitignore`, `.vscode`): left out of the package, as `pack` leaves them.
    entries.retain(|(p, _)| !p.split('/').any(|s| s.starts_with('.')));
    let unreadable = !errors.unread.is_empty();
    let problems = [errors.unread, errors.broken].concat();
    if !problems.is_empty() {
        return Err(FolderProblems { unreadable, problems });
    }
    from_entries(entries, limits).map_err(|problems| FolderProblems { unreadable: false, problems })
}

/// The DOS date and time a deterministic ZIP stamps on every entry: 1980-01-01 00:00.
const DOS_TIME: u16 = 0;
const DOS_DATE: u16 = (1 << 5) | 1;

/// A deterministic ZIP of `files`: entries in path order, stored (no compression), the same timestamp, no extra fields. The same
/// files always give the same bytes.
pub fn pack(files: &Files) -> Vec<u8> {
    let mut sorted: Vec<&(String, Vec<u8>)> = files.iter().collect();
    sorted.sort_by(|a, b| a.0.as_bytes().cmp(b.0.as_bytes()));
    let mut out = Vec::new();
    let mut central = Vec::new();
    for (path, bytes) in sorted {
        let offset = out.len() as u32;
        let crc = crc32fast::hash(bytes);
        let (name, size) = (path.as_bytes(), bytes.len() as u32);
        let header = |sig: u32, central: bool| {
            let mut h = Vec::new();
            h.extend_from_slice(&sig.to_le_bytes());
            if central {
                h.extend_from_slice(&20u16.to_le_bytes()); // made by: 2.0, MS-DOS attributes
            }
            h.extend_from_slice(&20u16.to_le_bytes()); // version needed: 2.0
            h.extend_from_slice(&0x0800u16.to_le_bytes()); // flags: UTF-8 names
            h.extend_from_slice(&0u16.to_le_bytes()); // stored
            h.extend_from_slice(&DOS_TIME.to_le_bytes());
            h.extend_from_slice(&DOS_DATE.to_le_bytes());
            h.extend_from_slice(&crc.to_le_bytes());
            h.extend_from_slice(&size.to_le_bytes());
            h.extend_from_slice(&size.to_le_bytes());
            h.extend_from_slice(&(name.len() as u16).to_le_bytes());
            h.extend_from_slice(&0u16.to_le_bytes()); // extra
            if central {
                h.extend_from_slice(&0u16.to_le_bytes()); // comment
                h.extend_from_slice(&0u16.to_le_bytes()); // disk
                h.extend_from_slice(&0u16.to_le_bytes()); // internal attributes
                h.extend_from_slice(&0u32.to_le_bytes()); // external attributes
                h.extend_from_slice(&offset.to_le_bytes());
            }
            h.extend_from_slice(name);
            h
        };
        out.extend(header(0x0403_4b50, false));
        out.extend_from_slice(bytes);
        central.extend(header(0x0201_4b50, true));
    }
    let count = files.len() as u16;
    let (cd_offset, cd_size) = (out.len() as u32, central.len() as u32);
    out.extend(central);
    out.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
    out.extend_from_slice(&[0, 0, 0, 0]); // disk numbers
    out.extend_from_slice(&count.to_le_bytes());
    out.extend_from_slice(&count.to_le_bytes());
    out.extend_from_slice(&cd_size.to_le_bytes());
    out.extend_from_slice(&cd_offset.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes()); // comment
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn files(paths: &[&str]) -> Vec<(String, Vec<u8>)> {
        paths.iter().map(|p| (p.to_string(), b"x".to_vec())).collect()
    }

    #[test]
    fn paths_follow_the_rules() {
        for ok in ["widget.json", "assets/icon.svg", "a/b/c/d/e/f/g/h.js", "LICENSE", "fonts/Inter-400.woff2", "my_file-2.min.js"] {
            assert!(check_path(ok).is_ok(), "{ok}");
        }
        for bad in [
            "",
            "/abs.js",
            "a\\b.js",
            "a//b.js",
            "dir/",
            "../up.js",
            "a/./b.js",
            ".hidden.js",
            "a/.git/x.js",
            "con.js",
            "assets/NUL.txt",
            "a/b/c/d/e/f/g/h/i.js",
            "run.exe",
            "noext",
            "spa ce.js",
            "émoji.js",
            ".js",
            "x.JSON",
        ] {
            assert!(check_path(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn one_top_folder_is_removed_and_clutter_dropped() {
        let f = from_entries(files(&["pkg/widget.json", "pkg/widget.js", "__MACOSX/pkg/._widget.js", "pkg/.DS_Store"]), &DEFAULT_LIMITS)
            .unwrap();
        assert_eq!(f.iter().map(|(p, _)| p.as_str()).collect::<Vec<_>>(), ["widget.js", "widget.json"]);
        let nested = from_entries(files(&["a/b/widget.json"]), &DEFAULT_LIMITS).unwrap_err();
        assert!(nested.iter().any(|e| e.contains("no widget.json")), "{nested:?}");
    }

    #[test]
    fn the_manifest_rules_case_collisions_and_limits_are_enforced() {
        let both = from_entries(files(&["widget.json", "theme.json"]), &DEFAULT_LIMITS).unwrap_err();
        assert!(both.iter().any(|e| e.contains("both")));
        let case = from_entries(files(&["widget.json", "App.js", "app.js"]), &DEFAULT_LIMITS).unwrap_err();
        assert!(case.iter().any(|e| e.contains("only in capitals")), "{case:?}");
        let tight = Limits { max_bytes: 10, max_files: 2, max_file_bytes: 4 };
        let big = vec![("widget.json".to_string(), vec![0; 5]), ("a.js".into(), vec![0; 3]), ("b.js".into(), vec![0; 3])];
        let errors = from_entries(big, &tight).unwrap_err();
        assert_eq!(errors.len(), 3, "{errors:?}");
    }

    #[test]
    fn pack_is_deterministic_and_reads_back() {
        let input: Files =
            vec![("widget.json".into(), b"{}".to_vec()), ("assets/icon.svg".into(), b"<svg/>".to_vec()), ("a.js".into(), vec![1, 2, 3])];
        let (a, b) = (pack(&input), pack(&input.iter().rev().cloned().collect()));
        assert_eq!(a, b, "the order files come in does not matter");
        let back = read_zip(&a, &DEFAULT_LIMITS).unwrap();
        let mut expected = input.clone();
        expected.sort();
        assert_eq!(back, expected);
    }

    #[test]
    fn a_folder_reads_without_dotfiles_and_refuses_links() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("widget.json"), "{}").unwrap();
        std::fs::create_dir(dir.path().join(".git")).unwrap();
        std::fs::write(dir.path().join(".git/HEAD.txt"), "x").unwrap();
        std::fs::write(dir.path().join(".gitignore.txt"), "x").unwrap();
        std::fs::create_dir(dir.path().join("assets")).unwrap();
        std::fs::write(dir.path().join("assets/icon.svg"), "<svg/>").unwrap();
        let f = read_dir(dir.path(), &DEFAULT_LIMITS).unwrap();
        assert_eq!(f.iter().map(|(p, _)| p.as_str()).collect::<Vec<_>>(), ["assets/icon.svg", "widget.json"]);
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink("/etc/hostname", dir.path().join("assets/link.txt")).unwrap();
            let errors = read_dir(dir.path(), &DEFAULT_LIMITS).unwrap_err();
            assert!(errors.iter().any(|e| e.contains("a link")), "{errors:?}");
        }
    }

    #[test]
    fn a_folder_that_cannot_be_read_is_told_from_one_that_breaks_the_rules() {
        let dir = tempfile::tempdir().unwrap();
        let empty = read_folder(dir.path(), &DEFAULT_LIMITS).unwrap_err();
        assert!(!empty.unreadable, "read, and no package: {empty:?}");
        let gone = read_folder(&dir.path().join("gone"), &DEFAULT_LIMITS).unwrap_err();
        assert!(gone.unreadable, "{gone:?}");
        assert!(gone.problems[0].starts_with("the folder: can't be read"), "{gone:?}");
        assert!(!gone.problems[0].contains("gone"), "never the folder's own path: {gone:?}");
    }
}
