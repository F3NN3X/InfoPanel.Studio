// Signatures (docs/package-format.md, Signatures): the canonical JSON every signed thing in the app is made of, minisign keys,
// and the bytes a package's publisher, Themely's review and Themely's catalog sign. Each kind of signed bytes starts with a
// domain of its own, so a signature over one can never be read as one over another.
//
// The canonical form moved here from sidegrid-server's widget_sign.rs unchanged: code widgets, theme packs and these packages all
// sign it, and tests/fixtures/widgets/canonical-vector.json pins it for this crate, the server and tools/widgets/minisign.mjs.
//
// The signed manifest of a package is computed from its files on every read, never taken from the package: `{ format: 1, kind,
// id, version, files: [{ path, size, sha256 }] }` over every file but `package.minisig` and `themely.json`, in path order.

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use minisign_verify::{PublicKey, Signature};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use crate::archive::Files;
use crate::manifest::Kind;

/// What a publisher's signature over a package starts with.
pub const PACKAGE_DOMAIN: &[u8] = b"infopanel-studio package 1\n";
/// What Themely's countersigned statement over a package starts with.
pub const REVIEW_DOMAIN: &[u8] = b"infopanel-studio package review 1\n";
/// What Themely's signature over its catalog starts with.
pub const CATALOG_DOMAIN: &[u8] = b"infopanel-studio catalog 1\n";

/// The publisher's signature and Themely's countersignature: files of the package, outside what they sign.
pub const PUBLISHER_SIG: &str = "package.minisig";
pub const COUNTERSIG: &str = "themely.json";

/// The SHA-256 of `bytes` in lowercase hex.
pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

/// The canonical JSON of `value`: object keys sorted (ASCII only), no whitespace, strings escaped as `JSON.stringify` does,
/// numbers whole and non-negative. Anything else has no canonical form and is refused.
fn write_canonical(value: &Value, out: &mut String) -> Result<(), String> {
    match value {
        Value::Null => out.push_str("null"),
        Value::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        Value::Number(n) => out.push_str(&n.as_u64().ok_or("a number in the manifest is not a whole number of at least 0")?.to_string()),
        Value::String(s) => out.push_str(&serde_json::to_string(s).map_err(|e| e.to_string())?),
        Value::Array(items) => {
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                write_canonical(item, out)?;
            }
            out.push(']');
        }
        Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            if keys.iter().any(|k| !k.is_ascii()) {
                return Err("a field name in the manifest is not ASCII".into());
            }
            keys.sort();
            out.push('{');
            for (i, key) in keys.into_iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                out.push_str(&serde_json::to_string(key).map_err(|e| e.to_string())?);
                out.push(':');
                write_canonical(&map[key], out)?;
            }
            out.push('}');
        }
    }
    Ok(())
}

/// The canonical JSON of `value` (`write_canonical`).
pub fn canonical_json(value: &Value) -> Result<String, String> {
    let mut json = String::new();
    write_canonical(value, &mut json)?;
    Ok(json)
}

/// The signed manifest of a package: its kind, id and version, and every file but the two signature files, in path order.
pub fn signed_manifest(kind: Kind, id: &str, version: &str, files: &Files) -> Value {
    let listed: Vec<Value> = files
        .iter()
        .filter(|(path, _)| path != PUBLISHER_SIG && path != COUNTERSIG)
        .map(|(path, bytes)| json!({ "path": path, "size": bytes.len() as u64, "sha256": sha256_hex(bytes) }))
        .collect();
    json!({ "format": 1, "kind": kind.word(), "id": id, "version": version, "files": listed })
}

/// The bytes a publisher signs: `PACKAGE_DOMAIN`, then the signed manifest as canonical JSON.
pub fn manifest_bytes(manifest: &Value) -> Result<Vec<u8>, String> {
    Ok([PACKAGE_DOMAIN, canonical_json(manifest)?.as_bytes()].concat())
}

/// The bytes Themely signs over a statement: `REVIEW_DOMAIN`, then the statement as canonical JSON.
pub fn statement_bytes(statement: &Value) -> Result<Vec<u8>, String> {
    Ok([REVIEW_DOMAIN, canonical_json(statement)?.as_bytes()].concat())
}

/// The bytes Themely signs over a catalog: `CATALOG_DOMAIN`, then the file exactly as served.
pub fn catalog_bytes(catalog: &[u8]) -> Vec<u8> {
    [CATALOG_DOMAIN, catalog].concat()
}

/// A minisign public key: its 8-byte key id and its Ed25519 key.
#[derive(Clone, Debug)]
pub struct Key {
    pub id: [u8; 8],
    pub bytes: [u8; 32],
    /// The key as minisign writes its second line (base64 of the algorithm, the id and the key).
    pub line: String,
    verifier: PublicKey,
}

impl Key {
    /// A key from minisign's public key: the whole `.pub` file (an `untrusted comment:` line, then the key) or the key line alone.
    pub fn parse(text: &str) -> Result<Key, String> {
        let lines: Vec<&str> = text.lines().map(str::trim).filter(|l| !l.is_empty()).collect();
        let line = match lines.as_slice() {
            [line] => *line,
            [comment, line] if comment.starts_with("untrusted comment:") => *line,
            _ => return Err("paste a minisign public key: its two lines, or the line after \"untrusted comment\"".into()),
        };
        let bin = STANDARD.decode(line).map_err(|_| "the key is not base64".to_string())?;
        if bin.len() != 42 || &bin[..2] != b"Ed" {
            return Err("this is not a minisign Ed25519 public key".into());
        }
        let verifier = PublicKey::from_base64(line).map_err(|e| e.to_string())?;
        let (mut id, mut bytes) = ([0u8; 8], [0u8; 32]);
        id.copy_from_slice(&bin[2..10]);
        bytes.copy_from_slice(&bin[10..42]);
        Ok(Key { id, bytes, line: line.to_string(), verifier })
    }

    /// The key id as minisign prints it (`minisign public key: 1064EAA31E758037`): the id read as a little-endian number, in hex.
    pub fn fingerprint(&self) -> String {
        fingerprint(&self.id)
    }

    /// Whether `minisig` (a `.minisig` file's text) is this key's signature of `message`: the key id it names is this key's,
    /// and minisign's checks pass (the pre-hashed `ED` algorithm only).
    pub fn verifies(&self, message: &[u8], minisig: &str) -> bool {
        sig_key_id(minisig) == Some(self.id)
            && Signature::decode(minisig).is_ok_and(|sig| self.verifier.verify(message, &sig, false).is_ok())
    }
}

/// The key id a `.minisig` text names (bytes 2..10 of its second line), when it has one.
pub fn sig_key_id(minisig: &str) -> Option<[u8; 8]> {
    let bin = STANDARD.decode(minisig.lines().nth(1)?.trim()).ok()?;
    bin.get(2..10)?.try_into().ok()
}

/// A key id as minisign prints it.
pub fn fingerprint(id: &[u8; 8]) -> String {
    format!("{:016X}", u64::from_le_bytes(*id))
}

/// The review levels a statement may give.
pub const REVIEW_LEVELS: [&str; 2] = ["automated", "reviewed"];

/// Themely's statement about one version of one package (docs/package-format.md, Themely's countersignature).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Statement {
    pub kind: String,
    pub package_id: String,
    pub version: String,
    pub manifest_sha256: String,
    pub grants_hash: String,
    /// The publisher key whose signature Themely checked, or `None` when the package carries no publisher signature (Themely's
    /// account vouches for the author instead).
    pub publisher_key_id: Option<String>,
    pub checks_version: u64,
    pub review_level: String,
    pub source_hash: String,
    pub issued_at: String,
}

const STATEMENT_FIELDS: [&str; 10] = [
    "kind",
    "packageId",
    "version",
    "manifestSha256",
    "grantsHash",
    "publisherKeyId",
    "checksVersion",
    "reviewLevel",
    "sourceHash",
    "issuedAt",
];

fn is_hex(s: &str, len: usize) -> bool {
    s.len() == len && s.bytes().all(|b| b.is_ascii_hexdigit())
}

impl Statement {
    /// A statement from its JSON, every field present and well formed, and no other field.
    pub fn parse(value: &Value) -> Result<Statement, String> {
        let map = value.as_object().ok_or("the statement is not an object")?;
        if let Some(extra) = map.keys().find(|k| !STATEMENT_FIELDS.contains(&k.as_str())) {
            return Err(format!("the statement has an unknown field {extra}"));
        }
        let text = |k: &str| map.get(k).and_then(Value::as_str).map(str::to_string).ok_or(format!("the statement has no {k}"));
        let statement = Statement {
            kind: text("kind")?,
            package_id: text("packageId")?,
            version: text("version")?,
            manifest_sha256: text("manifestSha256")?,
            grants_hash: text("grantsHash")?,
            publisher_key_id: match map.get("publisherKeyId") {
                Some(Value::Null) => None,
                Some(Value::String(s)) => Some(s.to_ascii_uppercase()),
                _ => return Err("the statement has no publisherKeyId (a key id, or null)".into()),
            },
            checks_version: map.get("checksVersion").and_then(Value::as_u64).ok_or("the statement has no checksVersion")?,
            review_level: text("reviewLevel")?,
            source_hash: text("sourceHash")?,
            issued_at: text("issuedAt")?,
        };
        if Kind::from_word(&statement.kind).is_none() {
            return Err(format!("the statement's kind {} is not widget or theme", statement.kind));
        }
        for (name, value, len) in [
            ("manifestSha256", &statement.manifest_sha256, 64),
            ("grantsHash", &statement.grants_hash, 64),
            ("sourceHash", &statement.source_hash, 64),
        ] {
            if !is_hex(value, len) {
                return Err(format!("the statement's {name} is not {len} hex digits"));
            }
        }
        if statement.publisher_key_id.as_deref().is_some_and(|id| !is_hex(id, 16)) {
            return Err("the statement's publisherKeyId is not 16 hex digits".into());
        }
        if !REVIEW_LEVELS.contains(&statement.review_level.as_str()) {
            return Err(format!("the statement's reviewLevel {} is not automated or reviewed", statement.review_level));
        }
        statement.issued_at.parse::<jiff::Timestamp>().map_err(|_| "the statement's issuedAt is not an RFC 3339 time")?;
        Ok(statement)
    }

    /// The statement's JSON, as Themely signs it.
    pub fn to_json(&self) -> Value {
        json!({
            "kind": self.kind, "packageId": self.package_id, "version": self.version, "manifestSha256": self.manifest_sha256,
            "grantsHash": self.grants_hash, "publisherKeyId": self.publisher_key_id, "checksVersion": self.checks_version,
            "reviewLevel": self.review_level, "sourceHash": self.source_hash, "issuedAt": self.issued_at,
        })
    }
}

/// `themely.json`: the statement, the publisher key it names (when the package carries a publisher signature), and Themely's
/// signature.
#[derive(Clone, Debug)]
pub struct Countersignature {
    pub statement: Statement,
    pub statement_json: Value,
    pub publisher_key: Option<Key>,
    pub minisign: String,
}

impl Countersignature {
    pub fn parse(bytes: &[u8]) -> Result<Countersignature, String> {
        let doc: Value = serde_json::from_slice(bytes).map_err(|_| "themely.json is not JSON")?;
        let map = doc.as_object().ok_or("themely.json is not an object")?;
        if let Some(extra) = map.keys().find(|k| !["statement", "publisherKey", "minisign"].contains(&k.as_str())) {
            return Err(format!("themely.json has an unknown field {extra}"));
        }
        let statement_json = map.get("statement").cloned().ok_or("themely.json has no statement")?;
        let statement = Statement::parse(&statement_json)?;
        let minisign = map.get("minisign").and_then(Value::as_str).ok_or("themely.json has no signature")?.to_string();
        let publisher_key = match map.get("publisherKey") {
            None | Some(Value::Null) => None,
            Some(v) => Some(Key::parse(v.as_str().ok_or("themely.json's publisherKey is not a key")?)?),
        };
        Ok(Countersignature { statement, statement_json, publisher_key, minisign })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixtures() -> std::path::PathBuf {
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../tests/fixtures/widgets")
    }

    #[test]
    fn the_canonical_form_matches_the_widget_test_vector() {
        let vector: Value = serde_json::from_str(&std::fs::read_to_string(fixtures().join("canonical-vector.json")).unwrap()).unwrap();
        let mut manifest = vector["manifest"].as_object().unwrap().clone();
        manifest.remove("signature");
        let bytes =
            [b"infopanel-studio widget package 1\n".as_slice(), canonical_json(&Value::Object(manifest)).unwrap().as_bytes()].concat();
        assert_eq!(String::from_utf8(bytes.clone()).unwrap(), vector["canonical"].as_str().unwrap());
        assert_eq!(sha256_hex(&bytes), vector["sha256"].as_str().unwrap());
    }

    #[test]
    fn the_canonical_form_sorts_keys_and_refuses_what_has_no_form() {
        assert_eq!(
            canonical_json(&json!({ "b": 1, "a": ["x", { "d": true, "c": null }] })).unwrap(),
            r#"{"a":["x",{"c":null,"d":true}],"b":1}"#
        );
        assert_eq!(canonical_json(&json!({ "name": "\u{1}\"\\\n é" })).unwrap(), "{\"name\":\"\\u0001\\\"\\\\\\n é\"}");
        assert!(canonical_json(&json!({ "a": 1.5 })).is_err());
        assert!(canonical_json(&json!({ "a": -1 })).is_err());
        assert!(canonical_json(&json!({ "é": 1 })).is_err());
    }

    #[test]
    fn the_signed_manifest_lists_every_file_but_the_signatures_in_path_order() {
        let files: Files = vec![
            ("a.js".into(), b"x".to_vec()),
            ("package.minisig".into(), b"sig".to_vec()),
            ("themely.json".into(), b"{}".to_vec()),
            ("widget.json".into(), b"{}".to_vec()),
        ];
        let m = signed_manifest(Kind::Widget, "plugin.a.b", "1.0.0", &files);
        let paths: Vec<&str> = m["files"].as_array().unwrap().iter().map(|f| f["path"].as_str().unwrap()).collect();
        assert_eq!(paths, ["a.js", "widget.json"]);
        assert_eq!(m["files"][0]["sha256"], sha256_hex(b"x"));
        assert!(manifest_bytes(&m).unwrap().starts_with(PACKAGE_DOMAIN));
    }

    fn statement() -> Value {
        json!({ "kind": "widget", "packageId": "plugin.a.b", "version": "1.0.0", "manifestSha256": "a".repeat(64),
            "grantsHash": "b".repeat(64), "publisherKeyId": "0123456789ABCDEF", "checksVersion": 1, "reviewLevel": "reviewed",
            "sourceHash": "c".repeat(64), "issuedAt": "2026-12-01T12:00:00Z" })
    }

    #[test]
    fn a_statement_parses_only_whole_and_well_formed() {
        let s = Statement::parse(&statement()).unwrap();
        assert_eq!(s.to_json(), statement());
        for (field, bad) in [
            ("kind", json!("gadget")),
            ("grantsHash", json!("xyz")),
            ("reviewLevel", json!("vibes")),
            ("issuedAt", json!("yesterday")),
            ("checksVersion", json!("1")),
        ] {
            let mut v = statement();
            v[field] = bad;
            assert!(Statement::parse(&v).is_err(), "{field}");
        }
        let mut extra = statement();
        extra["note"] = json!("hi");
        assert_eq!(Statement::parse(&extra).unwrap_err(), "the statement has an unknown field note");
        let mut missing = statement();
        missing.as_object_mut().unwrap().remove("grantsHash");
        assert_eq!(Statement::parse(&missing).unwrap_err(), "the statement has no grantsHash");
    }
}
