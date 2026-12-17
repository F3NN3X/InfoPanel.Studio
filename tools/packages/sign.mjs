// Package signatures in JavaScript (docs/package-format.md, Signatures): a second, independent maker of the bytes the
// `sidegrid-package` crate checks, for publishers, for Themely's signer and for the crate's test fixtures. It signs only; the app
// verifies with its own Rust verifier, and tests/fixtures/packages pins that both sides agree.
//
//   node tools/packages/sign.mjs <package-folder> --key <secret.key> [--password-env VAR]        writes package.minisig
//   node tools/packages/sign.mjs <package-folder> --countersign --key <themely.key> --grants-hash <hex> [--publisher-key <line>]
//        [--review automated|reviewed] [--checks-version N] [--source-hash <hex>]               writes themely.json
//   node tools/packages/sign.mjs --catalog <catalog.json> --key <themely.key>                  writes catalog.json.minisig
//   node tools/packages/sign.mjs --generate <name>                                              a throwaway key pair, for tests
//
// The grants hash is the checker's word, not this tool's: take it from `sidegrid-package check --json` (`grantsHash`).
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { canonicalJson, fingerprint, generateKeyPair, readSecretKey, signBytes } from "../widgets/minisign.mjs";

export const PACKAGE_DOMAIN = "infopanel-studio package 1\n";
export const REVIEW_DOMAIN = "infopanel-studio package review 1\n";
export const CATALOG_DOMAIN = "infopanel-studio catalog 1\n";
export const PUBLISHER_SIG = "package.minisig";
export const COUNTERSIG = "themely.json";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const byPath = (a, b) => (Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)));

/** Every file of a package folder by path, dot files and folders left out (as `sidegrid-package` reads a folder). */
export function packageFiles(dir, prefix = "") {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (name.startsWith(".")) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...packageFiles(path, `${prefix}${name}/`));
    else out.push({ path: `${prefix}${name}`, bytes: readFileSync(path) });
  }
  return out.sort(byPath);
}

/** The kind, id and version a package folder's manifest names. */
export function identity(files) {
  const manifest = files.find((f) => f.path === "widget.json" || f.path === "theme.json");
  if (!manifest) throw new Error("the folder has no widget.json or theme.json");
  const json = JSON.parse(manifest.bytes.toString("utf8"));
  return { kind: manifest.path === "widget.json" ? "widget" : "theme", id: json.id, version: json.version };
}

/** The signed manifest of a package: kind, id, version, and every file but the two signatures, by path. */
export function signedManifest({ kind, id, version }, files) {
  const listed = files
    .filter((f) => f.path !== PUBLISHER_SIG && f.path !== COUNTERSIG)
    .sort(byPath)
    .map((f) => ({ path: f.path, size: f.bytes.length, sha256: sha256(f.bytes) }));
  return { format: 1, kind, id, version, files: listed };
}

/** The bytes a publisher signs. */
export const manifestBytes = (manifest) => Buffer.from(PACKAGE_DOMAIN + canonicalJson(manifest), "utf8");

/** The publisher's signature over the package in `files`, as package.minisig's text. */
export function signPackage(files, key) {
  const who = identity(files);
  const bytes = manifestBytes(signedManifest(who, files));
  return { minisig: signBytes(bytes, key, `${who.id} ${who.version}`), manifestSha256: sha256(bytes) };
}

/** Themely's statement about the package in `files`. `publisherKeyId` is null when it carries no publisher signature. */
export function statementOf(files, { grantsHash, reviewLevel = "reviewed", checksVersion = 1, sourceHash, issuedAt = new Date().toISOString() }) {
  const who = identity(files);
  const minisig = files.find((f) => f.path === PUBLISHER_SIG);
  const publisherKeyId = minisig ? fingerprint(Buffer.from(minisig.bytes.toString("utf8").split("\n")[1], "base64").subarray(2, 10)) : null;
  return {
    kind: who.kind,
    packageId: who.id,
    version: who.version,
    manifestSha256: sha256(manifestBytes(signedManifest(who, files))),
    grantsHash,
    publisherKeyId,
    checksVersion,
    reviewLevel,
    sourceHash: sourceHash ?? "0".repeat(64),
    issuedAt: issuedAt.replace(/\.\d{3}Z$/, "Z"),
  };
}

/** themely.json for the package in `files`: the statement, the publisher key line it names (or null), Themely's signature. */
export function countersign(files, themelyKey, publisherKey, options) {
  const statement = statementOf(files, options);
  const minisign = signBytes(Buffer.from(REVIEW_DOMAIN + canonicalJson(statement), "utf8"), themelyKey, `${statement.packageId} ${statement.version} ${statement.reviewLevel}`);
  return { statement, publisherKey: statement.publisherKeyId ? publisherKey : null, minisign };
}

/** Themely's signature over a catalog file's exact bytes. */
export function signCatalog(bytes, themelyKey, sequence) {
  return signBytes(Buffer.concat([Buffer.from(CATALOG_DOMAIN, "utf8"), bytes]), themelyKey, `catalog ${sequence}`);
}

function main(args) {
  const flag = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const generate = flag("--generate");
  if (generate) {
    const pair = generateKeyPair();
    writeFileSync(`${generate}.pub`, pair.publicText);
    writeFileSync(`${generate}.key`, pair.secretText, { mode: 0o600 });
    console.log(`wrote ${generate}.pub and ${generate}.key (not encrypted: for tests only)`);
    return 0;
  }
  const keyFile = flag("--key");
  const passwordEnv = flag("--password-env");
  if (!keyFile) {
    console.error("usage: see the top of tools/packages/sign.mjs");
    return 2;
  }
  const key = readSecretKey(readFileSync(keyFile, "utf8"), passwordEnv ? process.env[passwordEnv] : undefined);
  const catalog = flag("--catalog");
  if (catalog) {
    const bytes = readFileSync(catalog);
    writeFileSync(`${catalog}.minisig`, signCatalog(bytes, key, JSON.parse(bytes.toString("utf8")).sequence));
    console.log(`signed ${catalog}`);
    return 0;
  }
  const valued = new Set(["--key", "--password-env", "--grants-hash", "--publisher-key", "--review", "--checks-version", "--source-hash"]);
  const dir = args.find((a, i) => !a.startsWith("--") && !valued.has(args[i - 1]));
  if (!dir) {
    console.error("usage: see the top of tools/packages/sign.mjs");
    return 2;
  }
  const files = packageFiles(dir);
  if (args.includes("--countersign")) {
    const grantsHash = flag("--grants-hash");
    if (!/^[0-9a-f]{64}$/.test(grantsHash ?? "")) throw new Error("give the grants hash from `sidegrid-package check --json` with --grants-hash");
    const doc = countersign(files, key, flag("--publisher-key") ?? null, {
      grantsHash,
      reviewLevel: flag("--review") ?? "reviewed",
      checksVersion: Number(flag("--checks-version") ?? 1),
      sourceHash: flag("--source-hash"),
    });
    writeFileSync(join(dir, COUNTERSIG), `${JSON.stringify(doc, null, 2)}\n`);
    console.log(`countersigned ${doc.statement.packageId} ${doc.statement.version} (${doc.statement.reviewLevel})`);
    return 0;
  }
  const { minisig, manifestSha256 } = signPackage(files, key);
  writeFileSync(join(dir, PUBLISHER_SIG), minisig);
  console.log(`signed ${identity(files).id}: manifest ${manifestSha256}`);
  return 0;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  }
}
