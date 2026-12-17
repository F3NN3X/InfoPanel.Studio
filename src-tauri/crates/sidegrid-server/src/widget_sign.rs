// Publisher signatures on widget packages (Phase 6a): who made a package, proved with a public key. Not `pack_sign.rs`, which is
// a MAC only this server can make and check (it proves a render check passed, not who published the bytes).
//
// A signature is minisign's (Ed25519, pre-hashed with BLAKE2b-512: the `ED` algorithm; the legacy `Ed` one is refused), over the
// package's canonical bytes: `DOMAIN` and then the manifest without its `signature` field, as canonical JSON (`canonical`). The
// manifest lists every other file with its size and SHA-256, so the signature covers the files too: a changed file fails its hash,
// a changed manifest fails the signature. It is carried in the manifest: `"signature": { "minisign": "<the .minisig text>" }`.
// FORMAT.md §17 defines the canonical form; `tests/fixtures/widgets/canonical-vector.json` is its test vector, checked here and
// by the signing tool's tests (tools/widgets/minisign.mjs), so both sides make the same bytes.
//
// A key id is only a label (minisign does not sign it), so a revoked key is matched by its key bytes as well as its id. And a key
// signs for the publishers it holds only: a code widget `ext:<publisher>.<id>` verifies only with a key whose `publishers` name
// that publisher (the owner's and Themely's are fixed, a user key's are given when it is added in Settings).

use minisign_verify::Signature;
use serde_json::Value;

/// What the signed bytes start with, so a signature over a package can never be read as one over anything else.
pub const DOMAIN: &[u8] = b"infopanel-studio widget package 1\n";

// The canonical form, minisign keys and key ids live in the package format's crate (sidegrid-package `sign`), shared with the new
// widget and theme packages and Themely's checks; this module keeps the code widgets' own signature in `manifest.json`.
pub use sidegrid_package::sign::{canonical_json, fingerprint, sig_key_id, Key};

/// The bytes a package's signature is over: `DOMAIN`, then the canonical JSON of its manifest without `signature`.
pub fn canonical(manifest: &Value) -> Result<Vec<u8>, String> {
    let mut unsigned = manifest.as_object().ok_or("the manifest is not an object")?.clone();
    unsigned.remove("signature");
    Ok([DOMAIN, canonical_json(&Value::Object(unsigned))?.as_bytes()].concat())
}

/// Who a trusted key belongs to.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Signer {
    Owner,
    Themely,
    User(String),
}

impl Signer {
    /// The listing's trust state: `owner`, `themely` or `user:<name>`.
    pub fn state(&self) -> String {
        match self {
            Signer::Owner => "owner".into(),
            Signer::Themely => "themely".into(),
            Signer::User(name) => format!("user:{name}"),
        }
    }
}

/// A trusted key: whose it is, the key, and the publishers it may sign code widgets for.
#[derive(Clone, Debug)]
pub struct Trusted {
    pub signer: Signer,
    pub key: Key,
    pub publishers: Vec<String>,
}

/// The keys a package may be signed with, and the revoked ones (whatever they sign is refused).
#[derive(Clone, Debug, Default)]
pub struct Keyring {
    pub trusted: Vec<Trusted>,
    pub revoked: Vec<Key>,
}

impl Keyring {
    /// Whether `key` is revoked: its id or its key bytes are on the list (an id alone is a label anyone can give a key).
    pub fn is_revoked(&self, key: &Key) -> bool {
        self.revoked.iter().any(|r| r.id == key.id || r.bytes == key.bytes)
    }
}

/// Who signed a package, with the key that verified it.
#[derive(Clone, Debug)]
pub struct Verified {
    pub signer: Signer,
    pub key: Key,
}

/// The key id a manifest's signature names (bytes 2..10 of its second line; minisign-verify keeps it private), when it has one.
pub fn signature_key_id(manifest: &Value) -> Option<[u8; 8]> {
    sig_key_id(manifest.get("signature")?.get("minisign")?.as_str()?)
}

/// The publisher a code widget's id names (`ext:<publisher>.<id>`), or `None` for any other id.
fn publisher_of(manifest: &Value) -> Option<&str> {
    manifest.get("id")?.as_str()?.strip_prefix("ext:")?.split_once('.').map(|(p, _)| p)
}

/// The signer of a package whose manifest carries a signature, `Ok(None)` when it carries none, or why it is refused: an unreadable
/// signature, a revoked key (by id or by key bytes), a key not trusted here, a key that does not hold the id's publisher, or a
/// signature that does not match the manifest.
pub fn verify(manifest: &Value, ring: &Keyring) -> Result<Option<Verified>, String> {
    let Some(signature) = manifest.get("signature") else {
        return Ok(None);
    };
    let text = signature.get("minisign").and_then(Value::as_str).filter(|_| signature.as_object().is_some_and(|o| o.len() == 1));
    let text = text.filter(|t| Signature::decode(t).is_ok()).ok_or("the signature is not a minisign signature")?;
    let id = signature_key_id(manifest).ok_or("the signature is not a minisign signature")?;
    if ring.revoked.iter().any(|k| k.id == id) {
        return Err(format!("signed with a revoked key ({})", fingerprint(&id)));
    }
    let Some(trusted) = ring.trusted.iter().find(|t| t.key.id == id) else {
        return Err(format!("signed with a key this app does not trust ({})", fingerprint(&id)));
    };
    if ring.is_revoked(&trusted.key) {
        return Err(format!("signed with a revoked key ({})", fingerprint(&id)));
    }
    if let Some(publisher) = publisher_of(manifest) {
        if !trusted.publishers.iter().any(|p| p == publisher) {
            return Err(format!("signed with a key ({}) that does not sign for the publisher {publisher}", fingerprint(&id)));
        }
    }
    let message = canonical(manifest)?;
    if !trusted.key.verifies(&message, text) {
        return Err("the signature does not match the package".into());
    }
    Ok(Some(Verified { signer: trusted.signer.clone(), key: trusted.key.clone() }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::engine::general_purpose::STANDARD;
    use base64::Engine;
    use serde_json::json;

    fn fixtures() -> std::path::PathBuf {
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../tests/fixtures/widgets")
    }

    #[test]
    fn the_canonical_form_matches_the_test_vector() {
        let vector: Value = serde_json::from_str(&std::fs::read_to_string(fixtures().join("canonical-vector.json")).unwrap()).unwrap();
        let bytes = canonical(&vector["manifest"]).unwrap();
        assert_eq!(String::from_utf8(bytes.clone()).unwrap(), vector["canonical"].as_str().unwrap());
        assert_eq!(crate::widgets::sha256_hex(&bytes), vector["sha256"].as_str().unwrap());
    }

    #[test]
    fn the_canonical_form_sorts_keys_drops_the_signature_and_refuses_what_has_no_form() {
        let a = canonical(&json!({ "b": 1, "a": ["x", { "d": true, "c": null }], "signature": { "minisign": "s" } })).unwrap();
        assert_eq!(a, [DOMAIN, br#"{"a":["x",{"c":null,"d":true}],"b":1}"#].concat());
        assert_eq!(
            canonical(&json!({ "name": "\u{1}\"\\\n é" })).unwrap(),
            [DOMAIN, "{\"name\":\"\\u0001\\\"\\\\\\n é\"}".as_bytes()].concat()
        );
        assert!(canonical(&json!({ "a": 1.5 })).is_err());
        assert!(canonical(&json!({ "a": -1 })).is_err());
        assert!(canonical(&json!({ "é": 1 })).is_err());
        assert!(canonical(&json!([1])).is_err());
    }

    #[test]
    fn a_key_parses_from_its_file_or_its_line_and_prints_minisigns_id() {
        let file = std::fs::read_to_string(fixtures().join("TEST-ONLY-publisher.pub")).unwrap();
        let key = Key::parse(&file).unwrap();
        let line = file.lines().nth(1).unwrap();
        assert_eq!(Key::parse(line).unwrap().bytes, key.bytes);
        assert!(file.lines().next().unwrap().ends_with(&key.fingerprint()), "minisign's comment names the same id");
        for bad in ["", "abc", "untrusted comment: x", "untrusted comment: x\nnot base64!", &STANDARD.encode([0u8; 42])] {
            assert!(Key::parse(bad).is_err(), "{bad:?}");
        }
    }

    /// The fixture code widget's manifest, its key, and that key under another id (minisign signs no id, so a signature
    /// re-labelled with the new id still verifies with the same key bytes).
    fn relabelled() -> (Value, Key, Value, Key) {
        let manifest: Value = serde_json::from_slice(&std::fs::read(fixtures().join("ext.test.clock/manifest.json")).unwrap()).unwrap();
        let key = Key::parse(&std::fs::read_to_string(fixtures().join("TEST-ONLY-publisher.pub")).unwrap()).unwrap();
        let new_id = [9u8; 8];
        let line = STANDARD.encode([b"Ed".as_slice(), &new_id, &key.bytes].concat());
        let other = Key::parse(&line).unwrap();
        let mut moved = manifest.clone();
        let text = manifest["signature"]["minisign"].as_str().unwrap();
        let mut lines: Vec<String> = text.lines().map(str::to_string).collect();
        let mut sig = STANDARD.decode(&lines[1]).unwrap();
        sig[2..10].copy_from_slice(&new_id);
        lines[1] = STANDARD.encode(sig);
        moved["signature"]["minisign"] = json!(lines.join("\n"));
        (manifest, key, moved, other)
    }

    fn trusted(key: &Key, publishers: &[&str]) -> Trusted {
        Trusted { signer: Signer::User("Test".into()), key: key.clone(), publishers: publishers.iter().map(|p| p.to_string()).collect() }
    }

    #[test]
    fn a_revoked_key_is_refused_under_any_id() {
        let (manifest, key, moved, other) = relabelled();
        let ring = Keyring { trusted: vec![trusted(&other, &["test"])], revoked: vec![] };
        assert!(verify(&moved, &ring).is_ok(), "the re-labelled signature verifies: the id is not signed");
        let ring = Keyring { trusted: vec![trusted(&other, &["test"])], revoked: vec![key.clone()] };
        assert_eq!(
            verify(&moved, &ring).unwrap_err(),
            "signed with a revoked key (0909090909090909)",
            "the revoked key's bytes under another id"
        );
        let ring = Keyring { trusted: vec![trusted(&key, &["test"])], revoked: vec![key] };
        assert!(verify(&manifest, &ring).unwrap_err().starts_with("signed with a revoked key"), "by its own id");
    }

    #[test]
    fn a_key_signs_code_widgets_for_its_own_publishers_only() {
        let (manifest, key, ..) = relabelled();
        let ok = Keyring { trusted: vec![trusted(&key, &["other", "test"])], revoked: vec![] };
        assert_eq!(verify(&manifest, &ok).unwrap().unwrap().signer, Signer::User("Test".into()));
        let wrong = Keyring { trusted: vec![trusted(&key, &["infopanel"])], revoked: vec![] };
        assert_eq!(
            verify(&manifest, &wrong).unwrap_err(),
            "signed with a key (FD89B8C08B250DF6) that does not sign for the publisher test"
        );
        let none = Keyring { trusted: vec![trusted(&key, &[])], revoked: vec![] };
        assert!(verify(&manifest, &none).is_err(), "a key with no publisher signs no code widget");
    }
}
