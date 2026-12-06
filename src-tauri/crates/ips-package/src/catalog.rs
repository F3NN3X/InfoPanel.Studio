// The Themely catalog (docs/package-format.md, The Themely catalog): what the in-app Marketplace offers, and the versions it
// has pulled. The app accepts a catalog only when Themely's signature over its exact bytes verifies with a pinned key, its schema
// is known, its sequence is no lower than the highest seen, and it hasn't expired. An expired catalog still pulls versions.
//
// Fields a catalog adds within schema 1 are ignored, so Themely can add display fields without breaking older apps; a field the
// app must act on comes with a new schema. So is a listing of a kind this app doesn't know (Themely lists Rust Panel plugins,
// `kind: "plugin"`, beside widgets and themes): it is skipped, named in `Catalog::skipped`, and the rest of the catalog holds. A
// widget or theme listing that is malformed still refuses the whole catalog.

use serde_json::Value;

use crate::manifest::{is_version, Kind};
use crate::sign::{catalog_bytes, Key, REVIEW_LEVELS};

/// One version of a listed package.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Version {
    pub version: String,
    pub min_app_version: Option<String>,
    pub sha256: String,
    pub size: u64,
    pub grants: Vec<String>,
    pub grants_hash: String,
    pub review_level: String,
    pub download: String,
    pub statement: String,
}

/// A version Themely pulled, and why.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Pulled {
    pub version: String,
    pub reason: String,
    pub at: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Listing {
    pub id: String,
    pub kind: Kind,
    pub title: String,
    pub author: String,
    pub author_verified: bool,
    pub latest: String,
    pub versions: Vec<Version>,
    pub pulled: Vec<Pulled>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Catalog {
    pub sequence: u64,
    pub issued_at: jiff::Timestamp,
    pub expires_at: jiff::Timestamp,
    pub packages: Vec<Listing>,
    /// The listings skipped for a kind this app doesn't know: `(id, kind)`.
    pub skipped: Vec<(String, String)>,
}

impl Catalog {
    /// Whether the catalog may still offer installs and updates at `now`.
    pub fn is_current(&self, now: jiff::Timestamp) -> bool {
        now < self.expires_at
    }
}

/// Why a catalog is refused.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Refused {
    Signature,
    Schema(String),
    Replayed { sequence: u64, seen: u64 },
}

impl std::fmt::Display for Refused {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Refused::Signature => write!(f, "the catalog's signature isn't Themely's"),
            Refused::Schema(why) => write!(f, "the catalog is damaged: {why}"),
            Refused::Replayed { sequence, seen } => write!(f, "the catalog is older ({sequence}) than one already seen ({seen})"),
        }
    }
}

fn text(v: &Value, k: &str) -> Result<String, String> {
    v.get(k).and_then(Value::as_str).map(str::to_string).ok_or(format!("{k} is missing"))
}

fn hex64(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

/// A download or statement path: relative to the catalog's origin, under `/api/v1/`.
fn api_path(s: &str) -> bool {
    s.starts_with("/api/v1/")
        && !s.contains("..")
        && !s.contains("//")
        && !s.chars().any(|c| c.is_whitespace() || c.is_control() || c == '\\')
}

fn parse_version(v: &Value) -> Result<Version, String> {
    let version = text(v, "version")?;
    let out = Version {
        min_app_version: v.get("minAppVersion").and_then(Value::as_str).map(str::to_string),
        sha256: text(v, "sha256")?,
        size: v.get("size").and_then(Value::as_u64).ok_or("size is missing")?,
        grants: v
            .get("grants")
            .and_then(Value::as_array)
            .ok_or("grants is missing")?
            .iter()
            .map(|g| g.as_str().map(str::to_string))
            .collect::<Option<_>>()
            .ok_or("a grant is not text")?,
        grants_hash: text(v, "grantsHash")?,
        review_level: text(v, "reviewLevel")?,
        download: text(v, "download")?,
        statement: text(v, "statement")?,
        version,
    };
    if !is_version(&out.version) || out.min_app_version.as_deref().is_some_and(|m| !is_version(m)) {
        return Err(format!("{} is not a version", out.version));
    }
    if !hex64(&out.sha256) || !hex64(&out.grants_hash) {
        return Err(format!("{}: a hash is not 64 hex digits", out.version));
    }
    if crate::grants::hash(&out.grants) != out.grants_hash {
        return Err(format!("{}: grantsHash is not the hash of grants", out.version));
    }
    if !REVIEW_LEVELS.contains(&out.review_level.as_str()) {
        return Err(format!("{}: reviewLevel is not automated or reviewed", out.version));
    }
    if !api_path(&out.download) || !api_path(&out.statement) {
        return Err(format!("{}: a path is not under /api/v1/", out.version));
    }
    Ok(out)
}

/// A listing, or `(id, kind)` when its kind isn't one this app installs: nothing else of such a listing is read.
fn parse_listing(v: &Value) -> Result<Result<Listing, (String, String)>, String> {
    let id = text(v, "id")?;
    let word = text(v, "kind")?;
    let Some(kind) = Kind::from_word(&word) else {
        return Ok(Err((id, word)));
    };
    let author = v.get("author").ok_or(format!("{id}: author is missing"))?;
    let listing = Listing {
        kind,
        title: text(v, "title")?,
        author: text(author, "login")?,
        author_verified: author.get("verified").and_then(Value::as_bool).unwrap_or(false),
        latest: text(v, "latest")?,
        versions: v
            .get("versions")
            .and_then(Value::as_array)
            .ok_or(format!("{id}: versions is missing"))?
            .iter()
            .map(parse_version)
            .collect::<Result<_, _>>()
            .map_err(|e| format!("{id}: {e}"))?,
        pulled: v
            .get("pulled")
            .and_then(Value::as_array)
            .map(|items| {
                items
                    .iter()
                    .map(|p| Ok(Pulled { version: text(p, "version")?, reason: text(p, "reason")?, at: text(p, "at")? }))
                    .collect::<Result<Vec<_>, String>>()
            })
            .transpose()
            .map_err(|e| format!("{id}: {e}"))?
            .unwrap_or_default(),
        id,
    };
    if crate::manifest::publisher_of(kind, &listing.id).is_none() {
        return Err(format!("{}: not a {} id", listing.id, kind.word()));
    }
    if !listing.versions.iter().any(|v| v.version == listing.latest) && !listing.versions.is_empty() {
        return Err(format!("{}: latest is not one of its versions", listing.id));
    }
    Ok(Ok(listing))
}

/// The catalog's content, without checking its signature (`verify` does both).
pub fn parse(bytes: &[u8]) -> Result<Catalog, String> {
    let v: Value = serde_json::from_slice(bytes).map_err(|_| "not JSON".to_string())?;
    if v.get("schema").and_then(Value::as_u64) != Some(1) {
        return Err("its schema is not 1".into());
    }
    let time = |k: &str| text(&v, k)?.parse::<jiff::Timestamp>().map_err(|_| format!("{k} is not an RFC 3339 time"));
    let (mut packages, mut skipped) = (Vec::new(), Vec::new());
    for listing in v.get("packages").and_then(Value::as_array).ok_or("packages is missing")? {
        match parse_listing(listing)? {
            Ok(l) => packages.push(l),
            Err(other) => skipped.push(other),
        }
    }
    let catalog = Catalog {
        sequence: v.get("sequence").and_then(Value::as_u64).ok_or("sequence is missing")?,
        issued_at: time("issuedAt")?,
        expires_at: time("expiresAt")?,
        packages,
        skipped,
    };
    if catalog.expires_at <= catalog.issued_at {
        return Err("it expires before it was issued".into());
    }
    let mut ids: Vec<&str> = catalog.packages.iter().map(|l| l.id.as_str()).collect();
    ids.sort_unstable();
    if ids.windows(2).any(|w| w[0] == w[1]) {
        return Err("a package is listed twice".into());
    }
    Ok(catalog)
}

/// A catalog Themely signed with one of `keys`, no older than `seen` (the highest sequence this app has accepted). Whether it is
/// current is the caller's question (`Catalog::is_current`): an expired catalog still pulls versions.
pub fn verify(bytes: &[u8], minisig: &str, keys: &[Key], seen: u64) -> Result<Catalog, Refused> {
    let message = catalog_bytes(bytes);
    if !keys.iter().any(|k| k.verifies(&message, minisig)) {
        return Err(Refused::Signature);
    }
    let catalog = parse(bytes).map_err(Refused::Schema)?;
    if catalog.sequence < seen {
        return Err(Refused::Replayed { sequence: catalog.sequence, seen });
    }
    Ok(catalog)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    pub(crate) fn sample() -> Value {
        let grants = vec!["permission:storage".to_string(), "sensors:libre.gpu.".to_string()];
        json!({ "schema": 1, "sequence": 7, "issuedAt": "2026-12-01T12:00:00Z", "expiresAt": "2026-12-31T12:00:00Z", "packages": [{
            "id": "plugin.alice.gpu", "kind": "widget", "title": "GPU", "author": { "login": "alice", "verified": true }, "latest": "1.0.0",
            "screenshots": ["later fields are ignored"],
            "versions": [{ "version": "1.0.0", "minAppVersion": "1.5.0", "sha256": "a".repeat(64), "size": 100, "grants": grants,
                "grantsHash": crate::grants::hash(&grants), "reviewLevel": "reviewed",
                "download": "/api/v1/packages/plugin.alice.gpu/1.0.0.zip", "statement": "/api/v1/packages/plugin.alice.gpu/1.0.0/themely.json" }],
            "pulled": [{ "version": "0.9.0", "reason": "broken", "at": "2026-11-20T09:00:00Z" }] }] })
    }

    #[test]
    fn a_sample_catalog_parses() {
        let c = parse(&serde_json::to_vec(&sample()).unwrap()).unwrap();
        assert_eq!(c.sequence, 7);
        assert_eq!(c.packages[0].versions[0].review_level, "reviewed");
        assert_eq!(c.packages[0].pulled[0].version, "0.9.0");
        assert!(c.is_current("2026-12-10T00:00:00Z".parse().unwrap()));
        assert!(!c.is_current("2027-01-01T00:00:00Z".parse().unwrap()));
    }

    #[test]
    fn a_package_whose_product_is_gone_lists_only_its_pulled_versions() {
        let mut c = sample();
        c["packages"][0]["versions"] = json!([]);
        c["packages"][0]["latest"] = json!("");
        let parsed = parse(&serde_json::to_vec(&c).unwrap()).unwrap();
        assert!(parsed.packages[0].versions.is_empty());
        assert_eq!(parsed.packages[0].pulled[0].version, "0.9.0", "its pulls still apply");
    }

    #[test]
    fn a_damaged_catalog_is_refused() {
        type Change = Box<dyn Fn(&mut Value)>;
        let cases: Vec<(&str, Change)> = vec![
            ("schema", Box::new(|c| c["schema"] = json!(2))),
            ("grantsHash", Box::new(|c| c["packages"][0]["versions"][0]["grants"] = json!(["connector"]))),
            ("download", Box::new(|c| c["packages"][0]["versions"][0]["download"] = json!("https://evil.example/x.zip"))),
            ("id", Box::new(|c| c["packages"][0]["id"] = json!("Clock"))),
            ("latest", Box::new(|c| c["packages"][0]["latest"] = json!("2.0.0"))),
            ("expiry", Box::new(|c| c["expiresAt"] = json!("2026-11-01T00:00:00Z"))),
            (
                "twice",
                Box::new(|c| {
                    let p = c["packages"][0].clone();
                    c["packages"].as_array_mut().unwrap().push(p);
                }),
            ),
        ];
        for (name, change) in cases {
            let mut c = sample();
            change(&mut c);
            assert!(parse(&serde_json::to_vec(&c).unwrap()).is_err(), "{name}");
        }
    }

    /// A Rust Panel plugin as Themely lists it: a three-part id, no grants, its own review domain.
    fn plugin(id: &str) -> Value {
        json!({ "id": id, "kind": "plugin", "title": "FPS", "author": { "login": "f3nn3x", "verified": true }, "latest": "1.0.0",
            "versions": [{ "version": "1.0.0", "minAppVersion": null, "sha256": "b".repeat(64), "size": 5000, "grants": [],
                "grantsHash": crate::grants::hash(&[]), "reviewLevel": "automated",
                "download": format!("/api/v1/packages/{id}/1.0.0.zip"), "statement": format!("/api/v1/packages/{id}/1.0.0/themely.json") }],
            "pulled": [{ "version": "0.9.0", "reason": "crashed", "at": "2026-11-20T09:00:00Z" }] })
    }

    #[test]
    fn a_plugin_listing_is_skipped_and_the_rest_holds() {
        let mut c = sample();
        let theme = json!({ "id": "theme.alice.neon", "kind": "theme", "title": "Neon", "author": { "login": "alice" }, "latest": "",
            "versions": [], "pulled": [] });
        let list = c["packages"].as_array_mut().unwrap();
        list.insert(0, plugin("f3nn3x.themely.fps"));
        list.push(theme);
        // a pulled-only plugin whose product is gone, and a kind nobody has made yet
        list.push(json!({ "id": "f3nn3x.themely.old", "kind": "plugin", "versions": [], "latest": "",
            "pulled": [{ "version": "1.0.0", "reason": "x", "at": "2026-11-20T09:00:00Z" }] }));
        list.push(json!({ "id": "a.b.c", "kind": "font", "anything": ["else"] }));
        let parsed = parse(&serde_json::to_vec(&c).unwrap()).unwrap();
        let ids: Vec<&str> = parsed.packages.iter().map(|l| l.id.as_str()).collect();
        assert_eq!(ids, ["plugin.alice.gpu", "theme.alice.neon"], "only the widgets and themes are listed");
        assert_eq!(
            parsed.skipped,
            [("f3nn3x.themely.fps", "plugin"), ("f3nn3x.themely.old", "plugin"), ("a.b.c", "font")]
                .map(|(i, k)| (i.to_string(), k.to_string()))
        );
        assert_eq!(parsed.packages[0].pulled[0].version, "0.9.0", "the widget's pulls still apply");
    }

    #[test]
    fn a_catalog_of_only_plugins_is_empty_not_refused() {
        let mut c = sample();
        c["packages"] = json!([plugin("f3nn3x.themely.fps"), plugin("f3nn3x.themely.gpu")]);
        let parsed = parse(&serde_json::to_vec(&c).unwrap()).unwrap();
        assert!(parsed.packages.is_empty());
        assert_eq!(parsed.skipped.len(), 2);
    }

    #[test]
    fn a_malformed_widget_listing_beside_a_plugin_still_refuses_the_catalog() {
        type Change = Box<dyn Fn(&mut Value)>;
        let broken: Vec<(&str, Change)> = vec![
            ("grantsHash", Box::new(|c| c["packages"][1]["versions"][0]["grantsHash"] = json!("0".repeat(64)))),
            ("plugin id as a widget", Box::new(|c| c["packages"][1]["id"] = json!("f3nn3x.themely.fps"))),
            ("no kind", Box::new(|c| c["packages"][1].as_object_mut().unwrap().remove("kind").map(|_| ()).unwrap())),
            ("a plugin with no id", Box::new(|c| c["packages"][0].as_object_mut().unwrap().remove("id").map(|_| ()).unwrap())),
            ("sequence", Box::new(|c| c["sequence"] = json!(-1))),
            ("issuedAt", Box::new(|c| c["issuedAt"] = json!("yesterday"))),
            ("pulled", Box::new(|c| c["packages"][1]["pulled"][0]["version"] = json!(9))),
        ];
        for (name, change) in broken {
            let mut c = sample();
            c["packages"].as_array_mut().unwrap().insert(0, plugin("f3nn3x.themely.fps"));
            assert!(parse(&serde_json::to_vec(&c).unwrap()).is_ok(), "the base case holds");
            change(&mut c);
            assert!(parse(&serde_json::to_vec(&c).unwrap()).is_err(), "{name}");
        }
    }
}
