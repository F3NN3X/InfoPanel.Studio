// Themely's signing keys (docs/themely-contract.md, Keys and rotation): the keys this app trusts to have signed Themely's catalog,
// its revoke list (revoked.json) and every package statement (themely.json).
//
// Themely has two kinds of key. Its root key signs one thing, the key list (`keys.json`); this app pins the root (`ROOT_KEYS`),
// which never changes without an app release. A signing key signs everything else, and Themely rotates it on its own: a rotation
// makes a new key active at once and retires the old one, and a new key list, signed by the root, says so. The app follows the
// list, so a rotation needs no release.
//
// - The list is fetched from Themely (`keys.json` and `keys.json.minisig`, through the guarded client: themely.dev only, no
//   redirects, capped bodies) at start and every six hours, and once more when a signature names a key the app doesn't know.
// - It is taken only when a pinned root's minisign `ED` signature holds over `DOMAIN` and the exact bytes received (never
//   re-serialized), its `root` is that root's id, its `sequence` is at least the highest taken, and its shape is exactly format 1
//   (`KeyList::parse`, as Rust Panel's). Behind a CDN the two files can come from different rebuilds, so a list whose signature
//   fails is tried once more with the signature of the sequence it says it is (`X-Key-List-Sequence`).
// - The taken list is kept in DATA_DIR (`FILE`, `SIG`) and checked again at start, so it holds offline and across restarts. A kept
//   copy that doesn't verify is ignored, never trusted.
// - Trusted: the list's keys minus every key id under its `revoked`. Until a list has been taken, the built-in `FALLBACK_KEYS` stand
//   in, minus the same; once one is, they are never used.
// - A debug build pointed at a test registry (SIDEGRID_REGISTRY_KEY) or given a test pack key (PACK_THEMELY_TEST_KEY) trusts those keys
//   alone and fetches nothing.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::Value;
use tokio::sync::watch;
use tokio::task::JoinHandle;

use crate::guarded_net::GuardedClient;
use crate::widget_sign::{fingerprint, sig_key_id, Key};

/// What the root's signed bytes start with, before the list's exact bytes.
pub const DOMAIN: &[u8] = b"themely signing keys 1\n";
/// Themely's root keys (minisign key lines), more than one only while a root is replaced. `CE574864C4FFE2D0`, Themely's root since
/// 2026-12-06; it signs the key list and nothing else.
pub const ROOT_KEYS: &[&str] = &["RWTQ4v/EZEhXzvqxQJpQ3577pEygaMwe69yRvcNEwodKMd+gP9nJYfXf"];
/// The signing key Themely used before the key list (`ACE656E8D1ADA8FA`, pinned 2026-11-30), trusted only while no list has been
/// taken (an app that has never reached Themely since it updated) and never when a list revokes it. Remove it once Themely has
/// retired or revoked it: from then the list names every key that still matters, and an app with no list fetches one on the first
/// signature it can't check.
pub const FALLBACK_KEYS: &[&str] = &["RWT6qK3R6FbmrDCXjAa1f3B63TV4+fNCzVqqRsWdQyr+u9f0O/tNCClQ"];
/// The taken list and its signature, in DATA_DIR.
pub const FILE: &str = "themely-keys.json";
pub const SIG: &str = "themely-keys.json.minisig";

const EVERY: Duration = Duration::from_secs(6 * 3600);
/// A signature naming a key the app doesn't know fetches the list again at most this often.
const UNKNOWN_EVERY: Duration = Duration::from_secs(60);
const TIMEOUT: Duration = Duration::from_secs(20);
const LIST_MAX: usize = 64 * 1024;
const SIG_MAX: usize = 4 * 1024;

/// A key list, format 1.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct KeyList {
    pub sequence: u64,
    pub issued_at: String,
    /// The root's id, as minisign prints it.
    pub root: String,
    pub keys: Vec<Listed>,
    pub revoked: Vec<Revoked>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Listed {
    pub key_id: String,
    pub key: String,
    /// `active`, `next` or `retired`: every one is trusted (a retired key no longer signs, but what it signed still holds).
    pub status: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Revoked {
    pub key_id: String,
    pub reason: String,
    pub at: String,
}

fn hex16(s: &str) -> bool {
    s.len() == 16 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Refuses an object with a field outside `allowed`.
fn only(map: &serde_json::Map<String, Value>, allowed: &[&str], what: &str) -> Result<(), String> {
    match map.keys().find(|k| !allowed.contains(&k.as_str())) {
        Some(extra) => Err(format!("{what} has an unknown field {extra}")),
        None => Ok(()),
    }
}

impl KeyList {
    /// The list in `bytes`, format 1 exactly: no field it doesn't define, at the top or in a key (a new field comes with format 2).
    pub fn parse(bytes: &[u8]) -> Result<KeyList, String> {
        let doc: Value = serde_json::from_slice(bytes).map_err(|_| "keys.json is not JSON")?;
        let map = doc.as_object().ok_or("keys.json is not an object")?;
        only(map, &["format", "sequence", "issuedAt", "root", "keys", "revoked"], "keys.json")?;
        match map.get("format").and_then(Value::as_u64) {
            Some(1) => {}
            Some(n) => return Err(format!("keys.json format {n} is not supported")),
            None => return Err("keys.json has no format".into()),
        }
        let sequence = map.get("sequence").and_then(Value::as_u64).ok_or("keys.json has no sequence")?;
        let issued_at = map.get("issuedAt").and_then(Value::as_str).ok_or("keys.json has no issuedAt")?.to_string();
        issued_at.parse::<jiff::Timestamp>().map_err(|_| "keys.json's issuedAt is not an RFC 3339 time")?;
        // `null` before Themely has a root: an unsigned list, refused here
        let root = map.get("root").and_then(Value::as_str).ok_or("keys.json has no root")?.to_ascii_uppercase();
        if !hex16(&root) {
            return Err("keys.json's root is not 16 hex digits".into());
        }
        let keys = map
            .get("keys")
            .and_then(Value::as_array)
            .ok_or("keys.json has no keys")?
            .iter()
            .map(|entry| {
                let entry = entry.as_object().ok_or("a key in keys.json is not an object")?;
                only(entry, &["keyId", "key", "status"], "keys.json's key")?;
                let text = |k: &str| entry.get(k).and_then(Value::as_str).ok_or(format!("a key in keys.json has no {k}"));
                let key_id = text("keyId")?.to_ascii_uppercase();
                if !hex16(&key_id) {
                    return Err("a key in keys.json has a bad keyId".to_string());
                }
                let status = text("status")?.to_string();
                if !["active", "next", "retired"].contains(&status.as_str()) {
                    return Err(format!("a key in keys.json has unknown status {status}"));
                }
                Ok(Listed { key_id, key: text("key")?.to_string(), status })
            })
            .collect::<Result<Vec<_>, String>>()?;
        let revoked = map
            .get("revoked")
            .and_then(Value::as_array)
            .ok_or("keys.json has no revoked")?
            .iter()
            .map(|entry| {
                let entry = entry.as_object().ok_or("a revoked key is not an object")?;
                let text = |k: &str| entry.get(k).and_then(Value::as_str).unwrap_or_default().to_string();
                let key_id = entry.get("keyId").and_then(Value::as_str).ok_or("a revoked key has no keyId")?.to_ascii_uppercase();
                if !hex16(&key_id) {
                    return Err("a revoked key has a bad keyId".to_string());
                }
                Ok(Revoked { key_id, reason: text("reason"), at: text("at") })
            })
            .collect::<Result<Vec<_>, String>>()?;
        Ok(KeyList { sequence, issued_at, root, keys, revoked })
    }
}

/// A list taken: it, and its keys parsed.
#[derive(Clone, Debug)]
struct Taken {
    list: KeyList,
    keys: Vec<Key>,
}

/// The list in `bytes` when a root in `roots` signed it (`minisig`) and it is no older than `held` (the sequence already taken).
fn accept(roots: &[Key], held: u64, bytes: &[u8], minisig: &str) -> Result<Taken, String> {
    let list = KeyList::parse(bytes)?;
    if list.sequence < held {
        return Err(format!("keys.json sequence {} is older than the one taken ({held})", list.sequence));
    }
    let root = roots
        .iter()
        .find(|k| k.fingerprint() == list.root)
        .ok_or_else(|| format!("keys.json names a root this app doesn't pin ({})", list.root))?;
    if !root.verifies(&[DOMAIN, bytes].concat(), minisig) {
        return Err("keys.json's signature isn't its root's".into());
    }
    let keys = list
        .keys
        .iter()
        .map(|entry| {
            let key = Key::parse(&entry.key).map_err(|e| format!("keys.json key {}: {e}", entry.key_id))?;
            match key.fingerprint() == entry.key_id {
                true => Ok(key),
                false => Err(format!("keys.json key {} is another key's line ({})", entry.key_id, key.fingerprint())),
            }
        })
        .collect::<Result<Vec<_>, String>>()?;
    Ok(Taken { list, keys })
}

/// Where the list is fetched from, and the client that fetches it.
struct Fetch {
    base: url::Url,
    hosts: Vec<String>,
    client: GuardedClient,
}

/// The keys Themely signs with, as this app trusts them.
pub struct ThemelyKeys {
    roots: Vec<Key>,
    fallback: Vec<Key>,
    /// A debug build's test keys: trusted alone, with no list.
    fixed: Option<Vec<Key>>,
    dir: PathBuf,
    taken: Mutex<Option<Taken>>,
    fetch: Option<Fetch>,
    /// One fetch at a time, and when the last one for an unknown key ran.
    refreshing: tokio::sync::Mutex<()>,
    last_unknown: Mutex<Option<Instant>>,
}

fn parse_all(lines: &[&str]) -> Vec<Key> {
    lines.iter().filter_map(|l| Key::parse(l).ok()).collect()
}

impl ThemelyKeys {
    /// The keys of `data_dir`, the kept list loaded. `live`: a server that runs its backends fetches the list; a test's doesn't.
    pub fn new(data_dir: &Path, live: bool) -> Self {
        #[cfg(debug_assertions)]
        {
            let test: Vec<Key> = ["SIDEGRID_REGISTRY_KEY", "PACK_THEMELY_TEST_KEY"]
                .iter()
                .filter_map(|v| crate::env::non_empty(v))
                .filter_map(|l| Key::parse(&l).ok())
                .collect();
            if !test.is_empty() {
                return Self::fixed(data_dir, test);
            }
        }
        let fetch = live
            .then(|| {
                Some(Fetch {
                    base: url::Url::parse(crate::marketplace::BASE).ok()?,
                    hosts: crate::marketplace::HOSTS.iter().map(|h| h.to_string()).collect(),
                    client: GuardedClient::new(true).ok()?,
                })
            })
            .flatten();
        Self::with(data_dir, parse_all(ROOT_KEYS), parse_all(FALLBACK_KEYS), fetch)
    }

    /// Keys that are trusted alone: no list, no fetch (a debug build's test registry, and tests).
    pub fn fixed(data_dir: &Path, keys: Vec<Key>) -> Self {
        Self { fixed: Some(keys), ..Self::empty(data_dir, vec![], vec![], None) }
    }

    fn empty(data_dir: &Path, roots: Vec<Key>, fallback: Vec<Key>, fetch: Option<Fetch>) -> Self {
        Self {
            roots,
            fallback,
            fixed: None,
            dir: data_dir.to_path_buf(),
            taken: Mutex::new(None),
            fetch,
            refreshing: tokio::sync::Mutex::new(()),
            last_unknown: Mutex::new(None),
        }
    }

    /// The keys of `data_dir` with these roots and fallback, the kept list loaded.
    fn with(data_dir: &Path, roots: Vec<Key>, fallback: Vec<Key>, fetch: Option<Fetch>) -> Self {
        let me = Self::empty(data_dir, roots, fallback, fetch);
        if let Err(why) = me.load() {
            log::warn!(target: "server", "Themely key list: ignoring the kept copy: {why}");
        }
        me
    }

    /// Takes the kept list when it verifies; a missing one is no error.
    fn load(&self) -> Result<(), String> {
        let body = match std::fs::read(self.dir.join(FILE)) {
            Ok(b) => b,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(e) => return Err(e.to_string()),
        };
        let sig = std::fs::read_to_string(self.dir.join(SIG)).map_err(|_| "it has no signature")?;
        let taken = accept(&self.roots, 0, &body, &sig)?;
        *self.taken.lock().unwrap_or_else(|e| e.into_inner()) = Some(taken);
        Ok(())
    }

    /// The signing keys trusted now: the list's (or, before one is taken, the fallback), minus every revoked id.
    pub fn trusted(&self) -> Vec<Key> {
        if let Some(fixed) = &self.fixed {
            return fixed.clone();
        }
        let taken = self.taken.lock().unwrap_or_else(|e| e.into_inner());
        let (keys, revoked) = match taken.as_ref() {
            Some(t) => (&t.keys, t.list.revoked.as_slice()),
            None => (&self.fallback, &[][..]),
        };
        keys.iter().filter(|k| !revoked.iter().any(|r| r.key_id == k.fingerprint())).cloned().collect()
    }

    /// Whether a trusted key has this id.
    pub fn knows(&self, id: &[u8; 8]) -> bool {
        self.trusted().iter().any(|k| k.id == *id)
    }

    /// The sequence of the list taken (0 for none).
    pub fn sequence(&self) -> u64 {
        self.taken.lock().unwrap_or_else(|e| e.into_inner()).as_ref().map_or(0, |t| t.list.sequence)
    }

    /// Whether this app follows Themely's key list (not a debug build's fixed test keys).
    pub fn follows_list(&self) -> bool {
        self.fixed.is_none()
    }

    /// Takes `body` and its signature `minisig` when `accept` does, and keeps both for the next start. The list's sequence.
    pub fn take(&self, body: &[u8], minisig: &str) -> Result<u64, String> {
        if self.fixed.is_some() {
            return Err("this build trusts fixed test keys".into());
        }
        let mut taken = self.taken.lock().unwrap_or_else(|e| e.into_inner());
        let held = taken.as_ref().map_or(0, |t| t.list.sequence);
        let next = accept(&self.roots, held, body, minisig)?;
        let sequence = next.list.sequence;
        std::fs::create_dir_all(&self.dir).map_err(|e| e.to_string())?;
        // the signature first: a crash between the two leaves a pair that doesn't verify, which is ignored
        crate::store::write_atomic(&self.dir.join(SIG), minisig.as_bytes()).map_err(|e| e.to_string())?;
        crate::store::write_atomic(&self.dir.join(FILE), body).map_err(|e| e.to_string())?;
        *taken = Some(next);
        Ok(sequence)
    }

    async fn get(&self, f: &Fetch, path: &str, max: usize) -> Result<crate::guarded_net::Fetched, String> {
        let url = f.base.join(path).map_err(|e| e.to_string())?;
        let call = async {
            f.client.check_listed(&url, &f.hosts).await?;
            let ua = format!("Sidegrid/{}", crate::env::version());
            let got = f.client.get(&url, &[("User-Agent", ua.as_str())], max).await?;
            match got.status {
                200 => Ok(got),
                s => Err(format!("{path}: HTTP {s}")),
            }
        };
        tokio::time::timeout(TIMEOUT, call).await.unwrap_or_else(|_| Err(format!("{path}: timed out")))
    }

    /// Fetches the list and takes it. Its sequence, or why not.
    pub async fn refresh(&self) -> Result<u64, String> {
        let f = self.fetch.as_ref().ok_or("the key list isn't fetched in this server")?;
        let _one = self.refreshing.lock().await;
        let body = self.get(f, "keys.json", LIST_MAX).await?;
        let sig = self.get(f, "keys.json.minisig", SIG_MAX).await?;
        match self.take(&body.body, &String::from_utf8_lossy(&sig.body)) {
            Ok(n) => Ok(n),
            Err(why) => {
                // the two files from different rebuilds behind a CDN: the signature of the sequence the list says it is
                let n = body.headers.get("x-key-list-sequence").and_then(|v| v.to_str().ok()).and_then(|v| v.parse::<u64>().ok());
                let Some(n) = n else { return Err(why) };
                let again = self.get(f, &format!("keys/{n}.json.minisig"), SIG_MAX).await?;
                self.take(&body.body, &String::from_utf8_lossy(&again.body))
            }
        }
    }

    /// When the signature `minisig` names a key this app doesn't trust, fetches the list once (at most once a minute) so a key
    /// Themely rotated to since the last fetch is known. Whether the key is trusted afterwards.
    pub async fn learn(&self, minisig: &str) -> bool {
        let Some(id) = sig_key_id(minisig) else { return false };
        if self.knows(&id) {
            return true;
        }
        if self.fetch.is_none() {
            return false;
        }
        {
            let mut last = self.last_unknown.lock().unwrap_or_else(|e| e.into_inner());
            if last.is_some_and(|t| t.elapsed() < UNKNOWN_EVERY) {
                return false;
            }
            *last = Some(Instant::now());
        }
        match self.refresh().await {
            Ok(n) => log::info!(target: "server", "Themely key list: sequence {n}, fetched for key {}", fingerprint(&id)),
            Err(why) => log::warn!(target: "server", "Themely key list: {why}"),
        }
        self.knows(&id)
    }

    /// Fetches the list at once, then every six hours (none when this server doesn't fetch it).
    pub fn start(self: &Arc<Self>, shutdown: &watch::Receiver<bool>) -> Option<JoinHandle<()>> {
        let me = Arc::clone(self);
        self.fetch.is_some().then(|| {
            crate::supervisor::spawn("themely-keys", shutdown.clone(), move || {
                let me = Arc::clone(&me);
                async move {
                    loop {
                        match me.refresh().await {
                            Ok(n) => log::debug!(target: "server", "Themely key list: sequence {n}"),
                            Err(why) => log::warn!(target: "server", "Themely key list: {why}"),
                        }
                        tokio::time::sleep(EVERY).await;
                    }
                }
            })
        })
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::pack_trust::testing::Signer;

    /// A list `root` signs, with `signing`'s key active and `revoked` ids revoked, as Themely serves it (canonical JSON).
    fn list(root: &Signer, sequence: u64, signing: &[&Signer], revoked: &[&Signer]) -> (Vec<u8>, String) {
        let body = json!({
            "format": 1, "issuedAt": "2026-12-06T13:37:58Z", "root": root.key().fingerprint(), "sequence": sequence,
            "keys": signing.iter().map(|s| json!({ "key": s.key().line, "keyId": s.key().fingerprint(), "status": "active" })).collect::<Vec<_>>(),
            "revoked": revoked.iter().map(|s| json!({ "at": "2026-12-06T12:00:00Z", "keyId": s.key().fingerprint(), "reason": "lost" })).collect::<Vec<_>>(),
        });
        let bytes = crate::widget_sign::canonical_json(&body).unwrap().into_bytes();
        let sig = root.sign(&[DOMAIN, &bytes].concat());
        (bytes, sig)
    }

    fn keys(dir: &Path, root: &Signer, fallback: &[&Signer]) -> ThemelyKeys {
        ThemelyKeys::with(dir, vec![root.key()], fallback.iter().map(|s| s.key()).collect(), None)
    }

    fn ids(k: &ThemelyKeys) -> Vec<[u8; 8]> {
        k.trusted().iter().map(|k| k.id).collect()
    }

    #[test]
    fn the_pinned_lines_parse() {
        let roots = parse_all(ROOT_KEYS);
        assert_eq!(roots.len(), ROOT_KEYS.len());
        assert_eq!(roots[0].fingerprint(), "CE574864C4FFE2D0");
        assert_eq!(parse_all(FALLBACK_KEYS)[0].fingerprint(), "ACE656E8D1ADA8FA");
    }

    #[test]
    fn a_valid_list_is_taken_and_replaces_the_fallback() {
        let dir = tempfile::tempdir().unwrap();
        let (root, old, new) = (Signer::new(1), Signer::new(2), Signer::new(3));
        let k = keys(dir.path(), &root, &[&old]);
        assert_eq!(ids(&k), [old.id], "the fallback before any list");
        let (body, sig) = list(&root, 4, &[&new], &[]);
        assert_eq!(k.take(&body, &sig), Ok(4));
        assert_eq!(ids(&k), [new.id], "the fallback is gone once a list is taken");
        assert_eq!(k.sequence(), 4);
        assert!(k.knows(&new.id) && !k.knows(&old.id));
        assert_eq!(std::fs::read(dir.path().join(FILE)).unwrap(), body, "the exact bytes are kept");
    }

    #[test]
    fn a_wrong_root_a_bad_signature_a_lower_sequence_and_an_unknown_field_are_refused() {
        let dir = tempfile::tempdir().unwrap();
        let (root, stranger, signing) = (Signer::new(1), Signer::new(9), Signer::new(3));
        let k = keys(dir.path(), &root, &[]);

        // a list signed by a root this app doesn't pin, naming itself
        let (body, sig) = list(&stranger, 5, &[&signing], &[]);
        assert!(k.take(&body, &sig).unwrap_err().contains("doesn't pin"));
        // a list naming the pinned root but signed by another key
        let (body, _) = list(&root, 5, &[&signing], &[]);
        let forged = stranger.sign(&[DOMAIN, &body].concat());
        assert!(k.take(&body, &forged).unwrap_err().contains("signature"));
        // the right signature over other bytes: one byte changed after signing, or the JSON re-serialized
        let (body, sig) = list(&root, 5, &[&signing], &[]);
        let mut changed = body.clone();
        let at = changed.iter().position(|&b| b == b'5').unwrap();
        changed[at] = b'6';
        assert!(k.take(&changed, &sig).is_err(), "changed bytes");
        let pretty = serde_json::to_vec_pretty(&serde_json::from_slice::<Value>(&body).unwrap()).unwrap();
        assert!(k.take(&pretty, &sig).is_err(), "re-serialized bytes");
        assert!(!dir.path().join(FILE).exists(), "nothing refused is kept");
        assert_eq!(k.sequence(), 0);

        k.take(&body, &sig).unwrap();
        let (older, older_sig) = list(&root, 4, &[&signing], &[]);
        assert!(k.take(&older, &older_sig).unwrap_err().contains("older"), "a lower sequence");
        let (same, same_sig) = list(&root, 5, &[&signing], &[]);
        assert_eq!(k.take(&same, &same_sig), Ok(5), "the same sequence again");

        // unknown fields at the top and in a key, each signed by the right root
        let mut top: Value = serde_json::from_slice(&body).unwrap();
        top["mirror"] = json!("https://evil.example");
        let mut in_key: Value = serde_json::from_slice(&body).unwrap();
        in_key["keys"][0]["trust"] = json!("all");
        let mut format2: Value = serde_json::from_slice(&body).unwrap();
        format2["format"] = json!(2);
        let mut bad_status: Value = serde_json::from_slice(&body).unwrap();
        bad_status["keys"][0]["status"] = json!("trusted");
        let mut unsigned: Value = serde_json::from_slice(&body).unwrap();
        unsigned["root"] = Value::Null;
        let mut other_line: Value = serde_json::from_slice(&body).unwrap();
        other_line["keys"][0]["key"] = json!(stranger.key().line);
        for (name, doc) in
            [("top", top), ("in a key", in_key), ("format", format2), ("status", bad_status), ("null root", unsigned), ("line", other_line)]
        {
            let bytes = crate::widget_sign::canonical_json(&doc).unwrap().into_bytes();
            let sig = root.sign(&[DOMAIN, &bytes].concat());
            assert!(k.take(&bytes, &sig).is_err(), "{name}");
        }
        assert_eq!(k.sequence(), 5);
    }

    #[test]
    fn a_revoked_key_is_distrusted_even_when_pinned_or_listed() {
        let dir = tempfile::tempdir().unwrap();
        let (root, old, new) = (Signer::new(1), Signer::new(2), Signer::new(3));
        // `old` is the built-in fallback, and the list still names it beside its revocation
        let k = keys(dir.path(), &root, &[&old]);
        let (body, sig) = list(&root, 2, &[&old, &new], &[&old]);
        k.take(&body, &sig).unwrap();
        assert_eq!(ids(&k), [new.id]);
        assert!(!k.knows(&old.id));
        // and after a restart
        assert_eq!(ids(&keys(dir.path(), &root, &[&old])), [new.id]);
    }

    #[test]
    fn the_kept_list_reloads_after_a_restart_and_a_damaged_one_is_ignored() {
        let dir = tempfile::tempdir().unwrap();
        let (root, fallback, signing) = (Signer::new(1), Signer::new(2), Signer::new(3));
        let (body, sig) = list(&root, 7, &[&signing], &[]);
        keys(dir.path(), &root, &[&fallback]).take(&body, &sig).unwrap();

        let restarted = keys(dir.path(), &root, &[&fallback]);
        assert_eq!((restarted.sequence(), ids(&restarted)), (7, vec![signing.id]));
        let (older, older_sig) = list(&root, 6, &[&fallback], &[]);
        assert!(restarted.take(&older, &older_sig).is_err(), "the kept sequence still refuses a rollback");

        // a kept copy edited by hand, or with no signature, or with another root's, is never trusted
        let mut edited = body.clone();
        let at = edited.iter().position(|&b| b == b'7').unwrap();
        edited[at] = b'8';
        std::fs::write(dir.path().join(FILE), &edited).unwrap();
        assert_eq!((keys(dir.path(), &root, &[&fallback]).sequence(), ids(&keys(dir.path(), &root, &[&fallback]))), (0, vec![fallback.id]));
        std::fs::write(dir.path().join(FILE), &body).unwrap();
        assert_eq!(keys(dir.path(), &Signer::new(8), &[&fallback]).sequence(), 0, "a root no longer pinned");
        std::fs::remove_file(dir.path().join(SIG)).unwrap();
        assert_eq!(keys(dir.path(), &root, &[&fallback]).sequence(), 0, "no signature");
    }

    #[tokio::test]
    async fn a_server_that_does_not_fetch_learns_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let (root, known, unknown) = (Signer::new(1), Signer::new(2), Signer::new(3));
        let k = keys(dir.path(), &root, &[&known]);
        assert!(k.learn(&known.sign(b"x")).await);
        assert!(!k.learn(&unknown.sign(b"x")).await);
        assert!(!k.learn("not a signature").await);
        let fixed = ThemelyKeys::fixed(dir.path(), vec![unknown.key()]);
        assert_eq!(ids(&fixed), [unknown.id]);
        assert!(!fixed.follows_list() && fixed.take(b"{}", "").is_err());
    }

    /// The live list, read-only: `cargo test -p sidegrid-server themely_keys::tests::the_live_list -- --ignored --nocapture`.
    #[tokio::test]
    #[ignore = "reaches themely.dev"]
    async fn the_live_list_verifies_with_the_pinned_root() {
        let dir = tempfile::tempdir().unwrap();
        let k = ThemelyKeys::new(dir.path(), true);
        let n = k.refresh().await.expect("the live list verifies");
        let trusted: Vec<String> = k.trusted().iter().map(|k| k.fingerprint()).collect();
        println!("keys.json sequence {n}, root {}, trusted {trusted:?}", k.taken.lock().unwrap().as_ref().unwrap().list.root);
        assert!(!trusted.is_empty());

        // the catalog and the revoke list, with the keys the list names
        let f = k.fetch.as_ref().unwrap();
        let body = k.get(f, "catalog.json", 4 * 1024 * 1024).await.unwrap().body;
        let sig = String::from_utf8(k.get(f, "catalog.json.minisig", SIG_MAX).await.unwrap().body).unwrap();
        let c = sidegrid_package::catalog::verify(&body, &sig, &k.trusted(), 0).expect("the live catalog verifies");
        let ids: Vec<&str> = c.packages.iter().map(|l| l.id.as_str()).collect();
        println!(
            "catalog.json sequence {}, signed by {}, {} listings {ids:?}, skipped {:?}",
            c.sequence,
            fingerprint(&sig_key_id(&sig).unwrap()),
            c.packages.len(),
            c.skipped
        );
        let text = String::from_utf8(k.get(f, "revoked.json", 256 * 1024).await.unwrap().body).unwrap();
        let list = crate::pack_revocation::accept(None, &text, &k.trusted(), crate::config::now_ms()).expect("revoked.json verifies");
        let sig = serde_json::from_str::<Value>(&text).unwrap()["minisign"].as_str().unwrap().to_string();
        println!(
            "revoked.json version {}, signed by {}, {} keys, {} packs",
            list.version,
            fingerprint(&sig_key_id(&sig).unwrap()),
            list.keys.len(),
            list.packs.len()
        );
    }
}
