// Checking a whole package, and working out whether to trust it (docs/package-format.md, Signatures). `check` is what Themely's
// ingest, `sidegrid-package check` and the app's install run: the archive's files, the manifest, the grants and the signed manifest's
// hash. `evaluate` is the trust state, made again from the files on every read: nothing is taken from an earlier check.

use serde_json::{json, Value};

use crate::archive::Files;
use crate::manifest::{self, Kind, Manifest, Options};
use crate::sign::{self, Countersignature, Key, COUNTERSIG, PUBLISHER_SIG};

/// The version of the checks: Themely records it in each statement (`checksVersion`), and it rises whenever a rule changes
/// what passes.
pub const CHECKS_VERSION: u64 = 1;

/// One problem a check found, as `sidegrid-package check --json` reports it: the phase that found it (`archive` or `manifest`), the
/// file or the manifest field it is about, and the message.
pub fn issue(rule: &str, problem: &str) -> Value {
    let (place, message) = match problem.split_once(": ") {
        Some((place, message)) if !place.contains(' ') => (Some(place), message),
        _ => (None, problem),
    };
    let mut out = json!({ "severity": "error", "rule": rule, "message": message });
    if let Some(place) = place {
        out[if rule == "archive" { "file" } else { "field" }] = json!(place);
    }
    out
}

/// What a check found in a package that passed.
#[derive(Clone, Debug)]
pub struct Report {
    pub manifest: Manifest,
    pub grants: Vec<String>,
    pub grants_hash: String,
    /// The SHA-256 of the signed manifest's bytes, domain included: what a publisher and Themely sign over.
    pub manifest_sha256: String,
    pub manifest_bytes: Vec<u8>,
    pub files: usize,
    pub bytes: u64,
}

impl Report {
    /// The report as `sidegrid-package check --json` prints it, and Themely stores.
    pub fn to_json(&self, files: &Files) -> Value {
        let m = &self.manifest;
        json!({
            "tool": concat!("sidegrid-package ", env!("CARGO_PKG_VERSION")), "checksVersion": CHECKS_VERSION, "passed": true, "issues": [],
            "kind": m.kind.word(), "id": m.id, "title": m.title, "version": m.version, "minAppVersion": m.min_app_version,
            "grants": self.grants, "grantsHash": self.grants_hash, "manifestSha256": self.manifest_sha256,
            "files": self.files, "bytes": self.bytes,
            "signatures": { "publisher": files.iter().find(|(p, _)| p == PUBLISHER_SIG).and_then(|(_, b)| sign::sig_key_id(&String::from_utf8_lossy(b))).map(|id| sign::fingerprint(&id)),
                "countersigned": files.iter().any(|(p, _)| p == COUNTERSIG) },
            "manifest": m.json,
        })
    }
}

/// Check a package's files: the manifest of whichever kind it has, its grants and its signed manifest.
pub fn check(files: &Files, options: &Options) -> Result<Report, Vec<String>> {
    let kind = if files.iter().any(|(p, _)| p == "widget.json") { Kind::Widget } else { Kind::Theme };
    let manifest = manifest::check(kind, files, options)?;
    let grants = crate::grants::of(&manifest);
    let signed = sign::signed_manifest(kind, &manifest.id, &manifest.version, files);
    let manifest_bytes = sign::manifest_bytes(&signed).map_err(|e| vec![e])?;
    Ok(Report {
        grants_hash: crate::grants::hash(&grants),
        manifest_sha256: sign::sha256_hex(&manifest_bytes),
        files: files.len(),
        bytes: files.iter().map(|(_, b)| b.len() as u64).sum(),
        manifest,
        grants,
        manifest_bytes,
    })
}

/// A key the user trusts, with the publishers it may sign for.
#[derive(Clone, Debug)]
pub struct Trusted {
    pub key: Key,
    pub name: String,
    pub publishers: Vec<String>,
}

/// A package version taken back: by its signed manifest's hash, or by id (and version, when given).
#[derive(Clone, Debug)]
pub struct Withdrawn {
    pub id: Option<String>,
    pub version: Option<String>,
    pub manifest_sha256: Option<String>,
    pub reason: String,
}

/// What a package is checked against: Themely's pinned keys, the user's publisher keys and the revoke lists.
#[derive(Clone, Debug, Default)]
pub struct Ring {
    pub themely: Vec<Key>,
    pub trusted: Vec<Trusted>,
    pub revoked_keys: Vec<Key>,
    pub withdrawn: Vec<Withdrawn>,
}

impl Ring {
    fn is_revoked(&self, id: &[u8; 8], bytes: Option<&[u8; 32]>) -> bool {
        self.revoked_keys.iter().any(|r| r.id == *id || bytes.is_some_and(|b| r.bytes == *b))
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum State {
    Verified,
    Checked,
    Signed,
    Unverified,
    Modified,
    Revoked,
}

impl State {
    pub fn word(self) -> &'static str {
        match self {
            State::Verified => "verified",
            State::Checked => "checked",
            State::Signed => "signed",
            State::Unverified => "unverified",
            State::Modified => "modified",
            State::Revoked => "revoked",
        }
    }

    /// Whether the app refuses to run a package in this state.
    pub fn refused(self) -> bool {
        matches!(self, State::Modified | State::Revoked)
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Trust {
    pub state: State,
    /// Who signed it: Themely, or the name of the user's trusted key.
    pub signer: Option<String>,
    pub reason: Option<String>,
}

impl Trust {
    fn of(state: State) -> Trust {
        Trust { state, signer: None, reason: None }
    }

    fn refused(state: State, why: impl Into<String>) -> Trust {
        Trust { state, signer: None, reason: Some(why.into()) }
    }

    pub fn to_json(&self) -> Value {
        json!({ "state": self.state.word(), "signer": self.signer, "reason": self.reason })
    }
}

fn file<'a>(files: &'a Files, name: &str) -> Option<&'a [u8]> {
    files.iter().find(|(p, _)| p == name).map(|(_, b)| b.as_slice())
}

/// The trust state of a checked package.
pub fn evaluate(files: &Files, report: &Report, ring: &Ring) -> Trust {
    let m = &report.manifest;
    let minisig = file(files, PUBLISHER_SIG).map(|b| String::from_utf8_lossy(b).into_owned());
    let counter = file(files, COUNTERSIG);
    let signed = minisig.is_some() || counter.is_some();
    let withdrawn = ring.withdrawn.iter().find(|w| {
        w.manifest_sha256.as_deref() == Some(report.manifest_sha256.as_str())
            || (signed && w.id.as_deref() == Some(m.id.as_str()) && w.version.as_deref().is_none_or(|v| v == m.version))
    });
    if let Some(w) = withdrawn {
        return Trust::refused(State::Revoked, w.reason.clone());
    }
    let publisher_id = minisig.as_deref().and_then(sign::sig_key_id);
    if let Some(id) = &publisher_id {
        if ring.is_revoked(id, None) {
            return Trust::refused(State::Revoked, format!("signed with a withdrawn key ({})", sign::fingerprint(id)));
        }
    }

    // Themely's countersignature, when there is one from a pinned key.
    if let (Some(bytes), false) = (counter, ring.themely.is_empty()) {
        let modified = |why: &str| Trust::refused(State::Modified, why);
        let Ok(cs) = Countersignature::parse(bytes) else {
            return modified("Themely's countersignature is damaged");
        };
        let Some(key_id) = sign::sig_key_id(&cs.minisign) else {
            return modified("Themely's countersignature is damaged");
        };
        if let Some(themely) = ring.themely.iter().find(|k| k.id == key_id) {
            if ring.is_revoked(&themely.id, Some(&themely.bytes)) {
                return Trust::refused(State::Revoked, "Themely's review key was withdrawn");
            }
            let Ok(message) = sign::statement_bytes(&cs.statement_json) else {
                return modified("Themely's countersignature is damaged");
            };
            if !themely.verifies(&message, &cs.minisign) {
                return modified("Themely's countersignature does not match it");
            }
            let s = &cs.statement;
            if s.kind != m.kind.word() || s.package_id != m.id || s.version != m.version || s.manifest_sha256 != report.manifest_sha256 {
                return modified("its files changed since Themely checked them");
            }
            if s.grants_hash != report.grants_hash {
                return modified("it asks for other permissions than Themely checked");
            }
            match (&s.publisher_key_id, &cs.publisher_key, &minisig) {
                (None, _, _) => {}
                (Some(want), Some(key), Some(sig)) if key.fingerprint() == *want => {
                    if ring.is_revoked(&key.id, Some(&key.bytes)) {
                        return Trust::refused(State::Revoked, format!("signed with a withdrawn key ({want})"));
                    }
                    if !key.verifies(&report.manifest_bytes, sig) {
                        return modified("its publisher's signature does not match its files");
                    }
                }
                _ => return modified("Themely's countersignature names a publisher signature it doesn't carry"),
            }
            let state = if s.review_level == "reviewed" { State::Verified } else { State::Checked };
            return Trust { state, signer: Some("themely".into()), reason: None };
        }
    }

    // Else a publisher key the user trusts.
    if let (Some(sig), Some(id)) = (&minisig, publisher_id) {
        if let Some(t) = ring.trusted.iter().find(|t| t.key.id == id) {
            if ring.is_revoked(&t.key.id, Some(&t.key.bytes)) {
                return Trust::refused(State::Revoked, format!("signed with a withdrawn key ({})", t.key.fingerprint()));
            }
            if !t.key.verifies(&report.manifest_bytes, sig) {
                return Trust::refused(State::Modified, "its publisher's signature does not match its files");
            }
            let publisher = manifest::publisher_of(m.kind, &m.id);
            if publisher.is_some_and(|p| !t.publishers.iter().any(|x| x == p)) {
                return Trust {
                    reason: Some(format!("{} does not sign for {}", t.name, publisher.unwrap_or_default())),
                    ..Trust::of(State::Unverified)
                };
            }
            return Trust { state: State::Signed, signer: Some(t.name.clone()), reason: None };
        }
    }
    Trust::of(State::Unverified)
}
