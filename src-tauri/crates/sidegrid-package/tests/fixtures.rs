// The signed fixtures in tests/fixtures/packages, made in JavaScript by tools/packages/fixtures.mjs: this crate must read the same
// bytes and reach the same verdicts, so a publisher's or Themely's JavaScript signer and the app never disagree.

use std::path::PathBuf;

use serde_json::Value;
use sidegrid_package::archive::{read_dir, read_zip};
use sidegrid_package::catalog::{self, Refused};
use sidegrid_package::check::{Trusted, Withdrawn};
use sidegrid_package::sign::{self, Key};
use sidegrid_package::{check, evaluate, Files, Options, Ring, State, DEFAULT_LIMITS};

fn fixtures() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../tests/fixtures/packages")
}

fn files(name: &str) -> Files {
    read_dir(&fixtures().join(name), &DEFAULT_LIMITS).unwrap()
}

fn key(name: &str) -> Key {
    Key::parse(&std::fs::read_to_string(fixtures().join(format!("TEST-ONLY-{name}.pub"))).unwrap()).unwrap()
}

fn ring() -> Ring {
    Ring { themely: vec![key("themely")], trusted: vec![trusted(&["test"])], ..Ring::default() }
}

fn trusted(publishers: &[&str]) -> Trusted {
    Trusted { key: key("publisher"), name: "Test publisher".into(), publishers: publishers.iter().map(|p| p.to_string()).collect() }
}

fn trust(name: &str, ring: &Ring) -> sidegrid_package::Trust {
    let f = files(name);
    let report = check(&f, &Options::default()).unwrap_or_else(|e| panic!("{name}: {e:?}"));
    evaluate(&f, &report, ring)
}

#[test]
fn javascript_and_rust_make_the_same_signed_manifest() {
    let vector: Value = serde_json::from_slice(&std::fs::read(fixtures().join("canonical-vector.json")).unwrap()).unwrap();
    let f = files("verified");
    let report = check(&f, &Options::default()).unwrap();
    let ours = sign::signed_manifest(report.manifest.kind, &report.manifest.id, &report.manifest.version, &f);
    assert_eq!(ours, vector["manifest"]);
    assert_eq!(String::from_utf8(report.manifest_bytes.clone()).unwrap(), vector["canonical"].as_str().unwrap());
    assert_eq!(report.manifest_sha256, vector["sha256"].as_str().unwrap());
}

#[test]
fn each_fixture_reaches_its_trust_state() {
    let r = ring();
    for (name, state) in [
        ("unsigned", State::Unverified),
        ("signed", State::Signed),
        ("stranger", State::Unverified),
        ("verified", State::Verified),
        ("checked", State::Checked),
        ("tampered", State::Modified),
        ("regranted", State::Modified),
    ] {
        assert_eq!(trust(name, &r).state, state, "{name}");
    }
    assert_eq!(trust("verified", &r).signer.as_deref(), Some("themely"));
    assert_eq!(trust("signed", &r).signer.as_deref(), Some("Test publisher"));
    assert_eq!(trust("tampered", &r).reason.as_deref(), Some("its files changed since Themely checked them"));
    assert_eq!(trust("regranted", &r).reason.as_deref(), Some("it asks for other permissions than Themely checked"));
}

#[test]
fn without_themelys_key_a_reviewed_package_falls_back_to_its_publisher() {
    let r = Ring { themely: vec![], ..ring() };
    assert_eq!(trust("verified", &r).state, State::Signed);
    assert_eq!(trust("checked", &r).state, State::Unverified);
    let none = Ring::default();
    assert_eq!(trust("signed", &none).state, State::Unverified);
}

#[test]
fn a_key_signs_only_for_its_publishers() {
    let r = Ring { trusted: vec![trusted(&["someone-else"])], ..ring() };
    let t = trust("signed", &r);
    assert_eq!((t.state, t.reason.as_deref()), (State::Unverified, Some("Test publisher does not sign for test")));
}

#[test]
fn withdrawn_keys_and_versions_are_refused() {
    let mut r = ring();
    r.revoked_keys.push(key("publisher"));
    assert_eq!(trust("signed", &r).state, State::Revoked);
    assert_eq!(trust("verified", &r).state, State::Revoked, "Themely's review names a withdrawn publisher key");
    assert_eq!(trust("checked", &r).state, State::Checked, "no publisher signature: the withdrawn key doesn't touch it");
    let mut r = ring();
    r.withdrawn.push(Withdrawn {
        id: Some("plugin.test.gpu-temps".into()),
        version: Some("1.0.0".into()),
        manifest_sha256: None,
        reason: "pulled".into(),
    });
    let t = trust("verified", &r);
    assert_eq!((t.state, t.reason.as_deref()), (State::Revoked, Some("pulled")));
    assert_eq!(trust("unsigned", &r).state, State::Unverified, "an id alone can't withdraw an unsigned copy someone made");
    let report = check(&files("unsigned"), &Options::default()).unwrap();
    let r = Ring {
        withdrawn: vec![Withdrawn { id: None, version: None, manifest_sha256: Some(report.manifest_sha256), reason: "these bytes".into() }],
        ..ring()
    };
    assert_eq!(trust("unsigned", &r).state, State::Revoked, "the exact bytes can be withdrawn");
}

#[test]
fn the_packed_zip_matches_the_folder_and_the_catalog() {
    let zip = std::fs::read(fixtures().join("verified.zip")).unwrap();
    assert_eq!(read_zip(&zip, &DEFAULT_LIMITS).unwrap(), files("verified"));
    assert_eq!(sidegrid_package::archive::pack(&files("verified")), zip, "pack makes the same bytes every time");
    let bytes = std::fs::read(fixtures().join("catalog.json")).unwrap();
    let sig = std::fs::read_to_string(fixtures().join("catalog.json.minisig")).unwrap();
    let c = catalog::verify(&bytes, &sig, &[key("themely")], 0).unwrap();
    assert_eq!(c.packages.len(), 1, "the plugin listing is skipped after the signature over the whole file verified");
    assert_eq!(c.skipped, [("f3nn3x.themely.fps".to_string(), "plugin".to_string())]);
    let listed = &c.packages[0].versions[0];
    assert_eq!(listed.sha256, sign::sha256_hex(&zip));
    let report = check(&files("verified"), &Options::default()).unwrap();
    assert_eq!((&listed.grants, &listed.grants_hash), (&report.grants, &report.grants_hash));
}

#[test]
fn a_catalog_is_refused_when_its_signature_sequence_or_bytes_are_wrong() {
    let bytes = std::fs::read(fixtures().join("catalog.json")).unwrap();
    let sig = std::fs::read_to_string(fixtures().join("catalog.json.minisig")).unwrap();
    assert!(catalog::verify(&bytes, &sig, &[key("themely")], 7).is_ok(), "the same sequence again is fine");
    assert_eq!(catalog::verify(&bytes, &sig, &[key("themely")], 8).unwrap_err(), Refused::Replayed { sequence: 7, seen: 8 });
    assert_eq!(catalog::verify(&bytes, &sig, &[key("publisher")], 0).unwrap_err(), Refused::Signature);
    let mut changed = bytes.clone();
    let at = changed.iter().position(|b| *b == b'7').unwrap();
    changed[at] = b'9';
    assert_eq!(catalog::verify(&changed, &sig, &[key("themely")], 0).unwrap_err(), Refused::Signature);
    assert!(catalog::verify(&bytes, &sig, &[key("publisher"), key("themely")], 0).is_ok(), "a second key, for rotation");
}

#[test]
fn issues_name_their_phase_and_place() {
    use sidegrid_package::check::issue;
    assert_eq!(
        issue("manifest", "view.script: names w.js, which is not in the package"),
        serde_json::json!({
        "severity": "error", "rule": "manifest", "field": "view.script", "message": "names w.js, which is not in the package" })
    );
    assert_eq!(issue("archive", "a/App.js: differs from a/app.js only in capitals")["file"], "a/App.js");
    assert_eq!(issue("archive", "the package has no widget.json or theme.json at its top").get("file"), None, "no place: none invented");
    let report = check(&files("verified"), &Options::default()).unwrap().to_json(&files("verified"));
    assert_eq!((report["passed"].as_bool(), report["checksVersion"].as_u64()), (Some(true), Some(sidegrid_package::check::CHECKS_VERSION)));
}

#[test]
fn every_example_package_in_the_repository_passes() {
    let mut checked = Vec::new();
    for top in ["widgets", "themes"] {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..").join(top);
        for entry in std::fs::read_dir(&root).unwrap().flatten() {
            if !entry.path().join("widget.json").exists() && !entry.path().join("theme.json").exists() {
                continue;
            }
            let files = read_dir(&entry.path(), &DEFAULT_LIMITS).unwrap_or_else(|e| panic!("{}: {e:?}", entry.path().display()));
            check(&files, &Options::default()).unwrap_or_else(|e| panic!("{}: {e:?}", entry.path().display()));
            checked.push(format!("{top}/{}", entry.file_name().to_string_lossy()));
        }
    }
    // no theme pack ships with the app; the sample packs (copies of the 13 it used to ship, test data) are bundled theme
    // packages as they were: each folder's theme.json names it by a plain id, and the checker passes it as bundled
    let packs = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../tests/fixtures/packs/sample");
    let mut bundled = 0;
    for entry in std::fs::read_dir(&packs).unwrap().flatten().filter(|e| e.path().is_dir()) {
        let files = read_dir(&entry.path(), &DEFAULT_LIMITS).unwrap_or_else(|e| panic!("{}: {e:?}", entry.path().display()));
        let report = check(&files, &Options { bundled: true }).unwrap_or_else(|e| panic!("{}: {e:?}", entry.path().display()));
        assert_eq!(report.manifest.id, entry.file_name().to_string_lossy(), "a sample pack's theme.json id is its folder's name");
        bundled += 1;
    }
    assert!(bundled >= 13, "the sample packs are there: {bundled}");
    // the built-in widgets are bundled widget packages (Phase 2): each folder's widget.json (generated from its meta.ts by
    // tools/widgets/generate.mjs) passes with its widget.ts as the component
    let widgets = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../src/widgets");
    let mut described = 0;
    for entry in std::fs::read_dir(&widgets).unwrap().flatten().filter(|e| e.path().join("widget.json").exists()) {
        let read = |name: &str| (name.to_string(), std::fs::read(entry.path().join(name)).unwrap());
        let files = sidegrid_package::archive::from_entries(vec![read("widget.json"), read("widget.ts")], &DEFAULT_LIMITS)
            .unwrap_or_else(|e| panic!("{}: {e:?}", entry.path().display()));
        check(&files, &Options { bundled: true }).unwrap_or_else(|e| panic!("{}: {e:?}", entry.path().display()));
        described += 1;
    }
    assert!(described >= 69, "the built-in widgets are described: {described}");
    for example in ["widgets/example", "themes/example"] {
        assert!(checked.iter().any(|c| c == example), "{example} is there and passes: {checked:?}");
    }
}
