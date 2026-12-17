// `sidegrid-package`: the package format's command line, for authors, CI and Themely's ingest (docs/package-format.md). Every command
// reads a package ZIP or folder through the same code the app runs. Exit status: 0 when it passed, 1 when the package was
// refused, 2 for a usage error.

use std::path::Path;
use std::process::ExitCode;

use sidegrid_package::archive::{self, Files};
use sidegrid_package::check::Trusted;
use sidegrid_package::sign::{self, Key};
use sidegrid_package::{catalog, check, evaluate, Options, Ring, DEFAULT_LIMITS};

const USAGE: &str = "usage:
  sidegrid-package check <package.zip|folder> [--bundled] [--json]
  sidegrid-package pack <folder> --out <package.zip> [--bundled]
  sidegrid-package manifest <package.zip|folder> [--bundled]      the signed manifest's bytes, for a signing tool
  sidegrid-package verify <package.zip|folder> [--themely <key.pub>]... [--trust <key.pub>=<name>:<publisher>,...]...
  sidegrid-package diff <old.zip|folder> <new.zip|folder>         the grants the new version adds
  sidegrid-package catalog <catalog.json> --sig <catalog.json.minisig> --themely <key.pub>... [--seen <sequence>]";

struct Args {
    positional: Vec<String>,
    flags: Vec<(String, Option<String>)>,
}

impl Args {
    fn parse(raw: &[String]) -> Args {
        let takes_value = ["--out", "--themely", "--trust", "--sig", "--seen"];
        let (mut positional, mut flags) = (Vec::new(), Vec::new());
        let mut i = 0;
        while i < raw.len() {
            let a = &raw[i];
            if takes_value.contains(&a.as_str()) {
                flags.push((a.clone(), raw.get(i + 1).cloned()));
                i += 2;
            } else if a.starts_with("--") {
                flags.push((a.clone(), None));
                i += 1;
            } else {
                positional.push(a.clone());
                i += 1;
            }
        }
        Args { positional, flags }
    }

    fn has(&self, flag: &str) -> bool {
        self.flags.iter().any(|(f, _)| f == flag)
    }

    fn values(&self, flag: &str) -> Vec<&str> {
        self.flags.iter().filter(|(f, _)| f == flag).filter_map(|(_, v)| v.as_deref()).collect()
    }
}

fn read(path: &str) -> Result<Files, Vec<String>> {
    let p = Path::new(path);
    if p.is_dir() {
        archive::read_dir(p, &DEFAULT_LIMITS)
    } else {
        let bytes = std::fs::read(p).map_err(|e| vec![format!("{path}: {e}")])?;
        archive::read_zip(&bytes, &DEFAULT_LIMITS)
    }
}

fn key_file(path: &str) -> Result<Key, String> {
    Key::parse(&std::fs::read_to_string(path).map_err(|e| format!("{path}: {e}"))?).map_err(|e| format!("{path}: {e}"))
}

fn refused(problems: &[String]) -> ExitCode {
    for p in problems {
        eprintln!("refused: {p}");
    }
    ExitCode::from(1)
}

fn usage(why: &str) -> ExitCode {
    eprintln!("{why}\n\n{USAGE}");
    ExitCode::from(2)
}

fn run(raw: &[String]) -> ExitCode {
    let Some((command, rest)) = raw.split_first() else {
        return usage("no command");
    };
    let args = Args::parse(rest);
    let options = Options { bundled: args.has("--bundled") };
    let checked = |path: &str| -> Result<(Files, sidegrid_package::Report), Vec<String>> {
        let files = read(path)?;
        let report = check(&files, &options)?;
        Ok((files, report))
    };
    match (command.as_str(), args.positional.as_slice()) {
        ("check", [path]) => {
            // Archive problems and manifest problems are told apart, so the JSON report can say which phase found each.
            let outcome = read(path).map_err(|e| ("archive", e)).and_then(|files| match check(&files, &options) {
                Ok(report) => Ok((files, report)),
                Err(e) => Err(("manifest", e)),
            });
            match outcome {
                Ok((files, report)) => {
                    if args.has("--json") {
                        println!("{}", serde_json::to_string_pretty(&report.to_json(&files)).expect("a report is JSON"));
                    } else {
                        let m = &report.manifest;
                        println!("ok: {} {} {} ({} files, {} bytes)", m.kind.word(), m.id, m.version, report.files, report.bytes);
                        for g in &report.grants {
                            println!("  grant {g}");
                        }
                    }
                    ExitCode::SUCCESS
                }
                Err((rule, problems)) if args.has("--json") => {
                    let issues: Vec<_> = problems.iter().map(|p| sidegrid_package::check::issue(rule, p)).collect();
                    let report = serde_json::json!({ "tool": concat!("sidegrid-package ", env!("CARGO_PKG_VERSION")),
                        "checksVersion": sidegrid_package::check::CHECKS_VERSION, "passed": false, "issues": issues,
                        "manifest": null, "grants": [] });
                    println!("{}", serde_json::to_string_pretty(&report).expect("a report is JSON"));
                    ExitCode::from(1)
                }
                Err((_, problems)) => refused(&problems),
            }
        }
        ("pack", [folder]) => {
            let Some(out) = args.values("--out").first().copied() else {
                return usage("pack needs --out");
            };
            match checked(folder) {
                Ok((files, report)) => {
                    let zip = archive::pack(&files);
                    if let Err(e) = std::fs::write(out, &zip) {
                        return refused(&[format!("{out}: {e}")]);
                    }
                    let m = &report.manifest;
                    println!(
                        "{}",
                        serde_json::json!({ "id": m.id, "kind": m.kind.word(), "version": m.version, "sha256": sign::sha256_hex(&zip),
                            "size": zip.len(), "grants": report.grants, "grantsHash": report.grants_hash, "manifestSha256": report.manifest_sha256 })
                    );
                    ExitCode::SUCCESS
                }
                Err(problems) => refused(&problems),
            }
        }
        ("manifest", [path]) => match checked(path) {
            Ok((_, report)) => {
                use std::io::Write;
                std::io::stdout().write_all(&report.manifest_bytes).expect("stdout");
                ExitCode::SUCCESS
            }
            Err(problems) => refused(&problems),
        },
        ("verify", [path]) => {
            let mut ring = Ring::default();
            for k in args.values("--themely") {
                match key_file(k) {
                    Ok(key) => ring.themely.push(key),
                    Err(e) => return usage(&e),
                }
            }
            for t in args.values("--trust") {
                let Some((file, who)) = t.split_once('=') else {
                    return usage("--trust takes <key.pub>=<name>:<publisher>,...");
                };
                let (name, publishers) = who.split_once(':').unwrap_or((who, ""));
                match key_file(file) {
                    Ok(key) => ring.trusted.push(Trusted {
                        key,
                        name: name.to_string(),
                        publishers: publishers.split(',').filter(|p| !p.is_empty()).map(str::to_string).collect(),
                    }),
                    Err(e) => return usage(&e),
                }
            }
            match checked(path) {
                Ok((files, report)) => {
                    let trust = evaluate(&files, &report, &ring);
                    println!("{}", trust.to_json());
                    if trust.state.refused() {
                        ExitCode::from(1)
                    } else {
                        ExitCode::SUCCESS
                    }
                }
                Err(problems) => refused(&problems),
            }
        }
        ("diff", [old, new]) => match (checked(old), checked(new)) {
            (Ok((_, a)), Ok((_, b))) => {
                println!(
                    "{}",
                    serde_json::json!({ "added": sidegrid_package::grants::added(&a.grants, &b.grants),
                    "removed": sidegrid_package::grants::added(&b.grants, &a.grants) })
                );
                ExitCode::SUCCESS
            }
            (Err(p), _) | (_, Err(p)) => refused(&p),
        },
        ("catalog", [path]) => {
            let (Some(sig), keys) = (args.values("--sig").first().copied(), args.values("--themely")) else {
                return usage("catalog needs --sig");
            };
            let keys: Result<Vec<Key>, String> = keys.into_iter().map(key_file).collect();
            let Ok(keys) = keys else {
                return usage("a --themely key can't be read");
            };
            let seen = args.values("--seen").first().and_then(|s| s.parse().ok()).unwrap_or(0);
            let (Ok(bytes), Ok(minisig)) = (std::fs::read(path), std::fs::read_to_string(sig)) else {
                return refused(&["the catalog or its signature can't be read".into()]);
            };
            match catalog::verify(&bytes, &minisig, &keys, seen) {
                Ok(c) => {
                    println!(
                        "ok: sequence {}, {} packages, {}",
                        c.sequence,
                        c.packages.len(),
                        if c.is_current(jiff::Timestamp::now()) { "current" } else { "expired" }
                    );
                    ExitCode::SUCCESS
                }
                Err(e) => refused(&[e.to_string()]),
            }
        }
        _ => usage("unknown command or wrong arguments"),
    }
}

fn main() -> ExitCode {
    let raw: Vec<String> = std::env::args().skip(1).collect();
    run(&raw)
}
