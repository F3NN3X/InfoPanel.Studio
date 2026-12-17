// Rebuilds tests/fixtures/packages: signed package fixtures made with tools/packages/sign.mjs (JavaScript) and checked by the
// `sidegrid-package` crate's tests (Rust), so the two sides are held to the same bytes. Keys are thrown away after signing; only the
// public halves are kept, as TEST-ONLY-*.pub.
//
//   npm run packages:fixtures      (builds the CLI first: cargo build -p sidegrid-package)
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { generateKeyPair, readSecretKey } from "../widgets/minisign.mjs";
import { COUNTERSIG, countersign, manifestBytes, packageFiles, PUBLISHER_SIG, signCatalog, signedManifest, signPackage, identity } from "./sign.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const out = join(root, "tests/fixtures/packages");
const cli = join(root, "src-tauri/target/debug/sidegrid-package");
const ISSUED = "2026-12-01T12:00:00Z";

execFileSync("cargo", ["build", "-q", "-p", "sidegrid-package"], { cwd: join(root, "src-tauri"), stdio: "inherit" });
const report = (dir) => JSON.parse(execFileSync(cli, ["check", dir, "--json"], { encoding: "utf8" }));

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const keys = {};
for (const name of ["publisher", "themely", "stranger"]) {
  const pair = generateKeyPair();
  writeFileSync(join(out, `TEST-ONLY-${name}.pub`), pair.publicText);
  keys[name] = { secret: readSecretKey(pair.secretText), line: pair.publicText.split("\n")[1] };
}

const widget = {
  apiVersion: 1,
  id: "plugin.test.gpu-temps",
  title: "GPU temperatures",
  description: "A test fixture.",
  version: "1.0.0",
  minAppVersion: "1.5.0",
  icon: "assets/icon.svg",
  view: { script: "widget.js", css: "widget.css" },
  size: { default: [2, 2], min: [1, 1] },
  reads: ["libre.gpu."],
  settings: [{ id: "units", label: "Units", type: "choice", default: "c", options: [{ value: "c", label: "Celsius" }, { value: "f", label: "Fahrenheit" }] }],
  permissions: ["storage"],
};
const source = join(out, "src");
mkdirSync(join(source, "assets"), { recursive: true });
writeFileSync(join(source, "widget.json"), `${JSON.stringify(widget, null, 2)}\n`);
writeFileSync(join(source, "widget.js"), "export default (ui) => ui.card({ title: 'GPU' }, ui.ring({ value: 42 }));\n");
writeFileSync(join(source, "widget.css"), ".gpu { color: var(--accent); }\n");
writeFileSync(join(source, "assets/icon.svg"), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/></svg>\n');

const copy = (name) => {
  const dir = join(out, name);
  cpSync(source, dir, { recursive: true });
  return dir;
};
const sign = (dir, key) => writeFileSync(join(dir, PUBLISHER_SIG), signPackage(packageFiles(dir), key).minisig);
const counter = (dir, reviewLevel, publisherLine) => {
  const { grantsHash } = report(dir);
  const doc = countersign(packageFiles(dir), keys.themely.secret, publisherLine, { grantsHash, reviewLevel, issuedAt: ISSUED });
  writeFileSync(join(dir, COUNTERSIG), `${JSON.stringify(doc, null, 2)}\n`);
};

copy("unsigned");
sign(copy("signed"), keys.publisher.secret);
sign(copy("stranger"), keys.stranger.secret);
const verified = copy("verified");
sign(verified, keys.publisher.secret);
counter(verified, "reviewed", keys.publisher.line);
counter(copy("checked"), "automated", null);
const tampered = copy("tampered");
sign(tampered, keys.publisher.secret);
counter(tampered, "reviewed", keys.publisher.line);
writeFileSync(join(tampered, "widget.js"), "export default (ui) => ui.card({ title: 'GPU, changed' });\n");
// The same files under more permissions than Themely checked: the manifest gains a grant after the review.
const regranted = copy("regranted");
const asked = { ...widget, permissions: ["storage", "images"], images: ["covers/*.jpg"] };
writeFileSync(join(regranted, "widget.json"), `${JSON.stringify(asked, null, 2)}\n`);
writeFileSync(
  join(regranted, COUNTERSIG),
  // Re-sign with the regranted manifest's files but the old grants: only the grants differ from what Themely saw.
  `${JSON.stringify(countersign(packageFiles(regranted), keys.themely.secret, null, { grantsHash: report(verified).grantsHash, issuedAt: ISSUED }), null, 2)}\n`,
);

// The cross-language vector: the signed manifest of `verified` and its bytes, as JavaScript makes them.
const files = packageFiles(verified);
const manifest = signedManifest(identity(files), files);
const bytes = manifestBytes(manifest);
writeFileSync(
  join(out, "canonical-vector.json"),
  `${JSON.stringify({ manifest, canonical: bytes.toString("utf8"), sha256: report(verified).manifestSha256 }, null, 2)}\n`,
);

// A catalog listing the verified package and a plugin the app skips, and its signature.
const packed = JSON.parse(execFileSync(cli, ["pack", verified, "--out", join(out, "verified.zip")], { encoding: "utf8" }));
const catalog = {
  schema: 1,
  sequence: 7,
  issuedAt: ISSUED,
  expiresAt: "2099-01-01T00:00:00Z",
  packages: [
    {
      id: packed.id,
      kind: "widget",
      title: widget.title,
      author: { login: "test", verified: true },
      latest: packed.version,
      versions: [
        {
          version: packed.version,
          minAppVersion: widget.minAppVersion,
          sha256: packed.sha256,
          size: packed.size,
          grants: packed.grants,
          grantsHash: packed.grantsHash,
          reviewLevel: "reviewed",
          download: `/api/v1/packages/${packed.id}/${packed.version}.zip`,
          statement: `/api/v1/packages/${packed.id}/${packed.version}/themely.json`,
        },
      ],
      pulled: [{ version: "0.9.0", reason: "A test of pulling a version.", at: ISSUED }],
    },
    // A Rust Panel plugin, as Themely listed them before 0.62.1: the app must skip it and keep the rest.
    {
      id: "f3nn3x.themely.fps",
      kind: "plugin",
      title: "FPS",
      author: { login: "f3nn3x", verified: true },
      latest: "1.0.0",
      versions: [],
      pulled: [],
    },
  ],
};
const catalogBytes = Buffer.from(`${JSON.stringify(catalog, null, 2)}\n`);
writeFileSync(join(out, "catalog.json"), catalogBytes);
writeFileSync(join(out, "catalog.json.minisig"), signCatalog(catalogBytes, keys.themely.secret, catalog.sequence));

// The same package pulled: what Themely's catalog says once a version is taken back (a later sequence, the product's listing
// with no versions and the pull).
const pulledCatalog = {
  ...catalog,
  sequence: 8,
  packages: [{ ...catalog.packages[0], latest: "", versions: [], pulled: [{ version: packed.version, reason: "A test of pulling the installed version.", at: ISSUED }] }],
};
const pulledBytes = Buffer.from(`${JSON.stringify(pulledCatalog, null, 2)}\n`);
writeFileSync(join(out, "catalog-pulled.json"), pulledBytes);
writeFileSync(join(out, "catalog-pulled.json.minisig"), signCatalog(pulledBytes, keys.themely.secret, pulledCatalog.sequence));

rmSync(source, { recursive: true, force: true });
console.log(`wrote ${out}: ${readFileSync(join(out, "canonical-vector.json"), "utf8").length} byte vector, catalog sequence ${catalog.sequence}`);
