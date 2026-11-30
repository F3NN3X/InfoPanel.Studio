// Grants (docs/package-format.md, Grants): everything a package may do, as a set of strings. The install sheet lists them, an
// update compares them, and Themely signs their hash.

use std::collections::BTreeSet;

use crate::manifest::Manifest;
use crate::sign::sha256_hex;

/// The grants of a checked manifest, sorted by byte value.
pub fn of(manifest: &Manifest) -> Vec<String> {
    let mut set = BTreeSet::new();
    for p in &manifest.permissions {
        set.insert(format!("permission:{p}"));
    }
    if let Some(w) = &manifest.widget {
        for r in &w.reads {
            set.insert(format!("sensors:{r}"));
        }
        if w.fast {
            set.insert("fast".into());
        }
        for a in &w.auths {
            set.insert(format!("connection:{}", a.grant()));
        }
        for (method, path) in &w.actions {
            set.insert(format!("action:{method} {path}"));
        }
        if w.connector {
            set.insert("connector".into());
        }
        for h in &w.hosts {
            set.insert(format!("host:{h}"));
        }
        for i in &w.images {
            set.insert(format!("image:{i}"));
        }
        // a stream's route and a media pattern reach the connection (or a host) as surely as an action does
        for (_, path, _) in &w.streams {
            set.insert(format!("stream:{path}"));
        }
        for m in &w.media {
            set.insert(format!("media:{m}"));
        }
        // each SNMP subtree is its own grant: an update that reads one more asks again
        for o in &w.snmp_oids {
            set.insert(format!("snmp:{o}"));
        }
    }
    set.into_iter().collect()
}

/// The hash Themely signs: SHA-256 of the sorted grants joined with `\n`.
pub fn hash(grants: &[String]) -> String {
    let mut sorted: Vec<&str> = grants.iter().map(String::as_str).collect();
    sorted.sort_unstable();
    sorted.dedup();
    sha256_hex(sorted.join("\n").as_bytes())
}

/// The grants `new` has that `old` doesn't: what an update must ask the user about.
pub fn added(old: &[String], new: &[String]) -> Vec<String> {
    new.iter().filter(|g| !old.contains(g)).cloned().collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::archive::Files;
    use crate::manifest::{check, Kind, Options};
    use serde_json::json;

    #[test]
    fn grants_come_from_every_field_that_reaches_out() {
        let manifest = json!({ "apiVersion": 1, "id": "plugin.a.b", "title": "B", "version": "1.0.0",
            "view": { "script": "w.js" }, "size": { "default": [1, 1], "min": [1, 1] },
            "permissions": ["storage", "images", "stream", "media"], "reads": ["libre.gpu."], "fast": true,
            "streams": [{ "id": "live", "path": "live/{cam}" }], "media": ["clips/*.mp4"],
            "sources": { "auth": "bearer" }, "actions": [{ "id": "go", "method": "POST", "path": "api/go" }],
            "connector": { "entry": "c.js", "hosts": ["https://api.example.com"] }, "images": ["covers/*.jpg"] });
        let files: Files =
            vec![("c.js".into(), vec![]), ("w.js".into(), vec![]), ("widget.json".into(), serde_json::to_vec(&manifest).unwrap())];
        let m = check(Kind::Widget, &files, &Options::default()).unwrap();
        assert_eq!(
            of(&m),
            [
                "action:POST api/go",
                "connection:bearer",
                "connector",
                "fast",
                "host:https://api.example.com",
                "image:covers/*.jpg",
                "media:clips/*.mp4",
                "permission:images",
                "permission:media",
                "permission:storage",
                "permission:stream",
                "sensors:libre.gpu.",
                "stream:live/{cam}",
            ]
        );
    }

    #[test]
    fn the_hash_ignores_order_and_added_lists_only_new_grants() {
        let a = vec!["sensors:libre.".to_string(), "permission:storage".to_string()];
        let b = vec!["permission:storage".to_string(), "sensors:libre.".to_string()];
        assert_eq!(hash(&a), hash(&b));
        assert_eq!(hash(&[]), sha256_hex(b""));
        let newer = vec!["permission:storage".to_string(), "host:https://x.example".to_string()];
        assert_eq!(added(&a, &newer), ["host:https://x.example"]);
        assert!(added(&newer, &newer).is_empty());
    }
}
