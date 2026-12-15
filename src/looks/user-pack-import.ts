// Importing and removing a user pack (P12b), in the studio's lazy chunk. A folder or a zip becomes the files a pack has; the
// validator runs on them in `user` mode, and only a pack with no error is staged by `POST /api/packs/<id>/stage`, where the server
// checks its structure and size again (it does not take the client's word) and writes it beside the stored pack, under an op. A
// pack with a `pack.css` passes the render check first, and its CSS goes in by `POST /api/packs/<id>/sign` (with the op), which
// refuses unless the hash of what the server holds is the hash of what was checked (L94). The staged copy is read back by its op
// and validated again, and only then committed in place of the stored pack: a failure on the way abandons the staged copy and
// leaves the stored pack (and the Look the studio wears) as it was. Removing a pack takes it off every level that wears it
// (Classic is drawn there) once the folder has gone: a failed removal changes no config.
import { listEntries, readEntry } from "@/lib/infopanel/zip";
import { cssText, forgetUserPack, readUserPack, registerReadPack, USER_PACK_ID, userPackIssues } from "./user-packs";
import { FILE_COUNT_MAX, FILE_MAX_BYTES, PACK_CEILING_BYTES, type PackFile, type PackIssue, type PackSource } from "./pack-validate";

/** A file the user picked: its path from the pack folder (`/` separated) and its bytes. */
export interface PickedFile {
  path: string;
  bytes: Uint8Array;
}

/** What the importer says of a pick: the issues in plain words, whether it may be stored, and what it would store. */
export interface ImportReport {
  id?: string;
  name?: string;
  issues: PackIssue[];
  ok: boolean;
}

/** The files the server stores (`is_pack_file`, packs.rs): the fixed names, the signatures (`pack.minisig`, `themely.json`) and `assets/<name>.<ext>`, a `.js` only as the script pack.json names (the validator refuses any other). Everything else is left out. */
const STORED = /^(pack\.json|look\.json|icons\.json|OFL\.txt|thumb\.(png|jpg|webp)|pack\.minisig|themely\.json|assets\/[a-z0-9][a-z0-9-]{0,63}\.(woff2|png|jpg|webp|gif|svg|js))$/;

/** A licence file under another name than the one the server keeps (the validator accepts these names, the server stores `OFL.txt`). */
const LICENCE_NAME = /^(LICEN[CS]E(\.txt)?|OFL)$/;

/** What each rule means to someone who has not read the spec; a rule not here gives its own message. */
const PLAIN: Record<string, string> = {
  "user-css": "A pack cannot bring its own stylesheet (pack.css) unless every rule in it paints a documented part with plain colours.",
  provenance: "This pack takes the id or a font name of a built-in theme. Give it its own.",
  injection: "A value holds markup or a link; look.json and pack.json hold plain values only.",
  "remote-url": "A file is fetched from another address. A pack holds all its files itself.",
  "script-url": "A file is a script address, which a pack may not use.",
  "data-url": "A file is written inline as a data address. Put it in the assets folder.",
  "svg-unsafe": "An SVG holds script or a link out of the file.",
  "svg-animation": "An SVG animates in a way a pack may not, or is not declared as an animated page layer.",
  size: "The pack is over the size limit.",
  "asset-listed": "pack.json's list of assets and the files in the assets folder do not match.",
  "asset-missing": "A file the pack names is not in the pack.",
  "font-licence": "Fonts need their licence (OFL.txt) in the pack, and the SIL Open Font License 1.1.",
  contrast: "Some text or mark could not be read on the card.",
  tone: "The card's tone does not suit its colour.",
  "blur-fallback": "A glass card must stay at least 90% opaque where the blur is off.",
  schema: "A file does not have the shape a pack has.",
  "not-stored": "This file is not part of a pack and is left out.",
  script: "The pack's effect script is one .js file of its assets, listed in pack.json, at most 64 KB of text.",
};

/** One issue as a line of plain words: where, then what. */
export const describeIssue = (i: PackIssue): string => `${i.file ? `${i.file}: ` : ""}${PLAIN[i.rule] ? `${PLAIN[i.rule]} (${i.message})` : i.message}`;

const normal = (path: string): string => path.replace(/\\/g, "/").replace(/^\.\//, "");
const rootOf = (paths: readonly string[]): string => paths.find((p) => /(^|\/)pack\.json$/.test(p))?.replace(/pack\.json$/, "") ?? "";

/** A picked folder or archive with its one top folder taken off (`my-pack/pack.json` is `pack.json`). */
export function withoutRoot(files: readonly PickedFile[]): PickedFile[] {
  const norm = files.map((f) => ({ ...f, path: normal(f.path) }));
  const root = rootOf(norm.map((f) => f.path));
  return norm.filter((f) => f.path.startsWith(root)).map((f) => ({ ...f, path: f.path.slice(root.length) }));
}

/** The files of a pick as a pack source, and what was left out: only what the server stores goes in, and a `pack.css` for the validator to read. */
export function sourceOf(picked: readonly PickedFile[]): { src: PackSource; skipped: string[] } {
  const stored = picked.filter((f) => STORED.test(f.path) || f.path === "pack.css");
  // a theme package's envelope (theme.json, Phase 3) is the package store's, not this store's: left out without a note
  const skipped = picked.filter((f) => !stored.includes(f) && f.path !== "theme.json").map((f) => f.path);
  const files: PackFile[] = stored.map((f) => ({ path: f.path, size: f.bytes.length, bytes: f.bytes }));
  const json = (path: string): unknown => {
    const bytes = files.find((f) => f.path === path)?.bytes;
    try {
      return bytes && JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      return undefined;
    }
  };
  return { src: { pack: json("pack.json"), look: json("look.json"), icons: json("icons.json"), css: cssText(files.find((f) => f.path === "pack.css")?.bytes), files }, skipped };
}

/** The validator's verdict on a pick: errors refuse it, warnings and the left-out files are shown. */
export function checkImport(picked: readonly PickedFile[]): ImportReport & { src: PackSource } {
  const { src, skipped } = sourceOf(withoutRoot(picked));
  const id = (src.pack as { id?: unknown } | undefined)?.id;
  const name = (src.pack as { name?: unknown } | undefined)?.name;
  const issues = [
    ...userPackIssues(src),
    ...skipped.map((p): PackIssue => ({ rule: "not-stored", severity: "warn", file: p, message: LICENCE_NAME.test(p) ? "a licence is kept only as OFL.txt: rename it to OFL.txt" : "not a file a pack has" })),
  ];
  const idOk = typeof id === "string" && USER_PACK_ID.test(id);
  if (!idOk) issues.unshift({ rule: "id", severity: "error", file: "pack.json", message: "the pack's id is lowercase letters, digits and hyphens, 48 at most" });
  return { id: idOk ? id : undefined, name: typeof name === "string" ? name : undefined, issues: [...issues.filter((i) => i.severity === "error"), ...issues.filter((i) => i.severity === "warn")], ok: !issues.some((i) => i.severity === "error"), src };
}

/** Whether a path of a pick is a file the server stores, its top folder taken off (or a `pack.css`, for the validator to read). */
function keeps(paths: readonly string[]): (name: string) => boolean {
  const root = rootOf(paths.map(normal));
  return (name) => {
    const path = normal(name).startsWith(root) ? normal(name).slice(root.length) : "";
    return STORED.test(path) || path === "pack.css";
  };
}

/** The files of a `.zip` (stored or deflated), under the pack's caps. A file the server does not store is listed but never read, so its size cannot fail the import; a file it stores is counted as it is unpacked, whatever its header says. */
export async function filesOfZip(buf: Uint8Array): Promise<PickedFile[]> {
  const entries = listEntries(buf).filter((e) => !e.name.endsWith("/"));
  if (entries.length > FILE_COUNT_MAX * 2) throw new Error(`the archive holds ${entries.length} files`);
  const kept = keeps(entries.map((e) => e.name));
  return Promise.all(
    entries.map(async (e) => {
      if (!kept(e.name)) return { path: e.name, bytes: new Uint8Array() };
      try {
        return { path: e.name, bytes: await readEntry(buf, e, FILE_MAX_BYTES + 1) };
      } catch {
        throw new Error(`${e.name} is too big for a pack (a file is ${FILE_MAX_BYTES} bytes at most), or the archive is damaged`);
      }
    }),
  );
}

/** The files of a picked folder (`webkitdirectory`) or of several files at once. As in a zip, a file the server does not store is listed but never read, so its size cannot fail the import. */
export async function filesOfInput(list: FileList): Promise<PickedFile[]> {
  const files = [...list];
  if (files.length === 1 && /\.zip$/i.test(files[0].name)) return filesOfZip(new Uint8Array(await files[0].arrayBuffer()));
  const pathOf = (f: File) => (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
  const kept = keeps(files.map(pathOf));
  if (files.filter((f) => kept(pathOf(f))).reduce((n, f) => n + f.size, 0) > PACK_CEILING_BYTES * 4) throw new Error("that is far more than a pack holds");
  return Promise.all(files.map(async (f) => ({ path: pathOf(f), bytes: kept(pathOf(f)) ? new Uint8Array(await f.arrayBuffer()) : new Uint8Array() })));
}

const WRITE = { "Content-Type": "application/json", "X-Dashboard-Pack": "1" };

const base64 = (bytes: Uint8Array): string => {
  let s = "";
  for (let k = 0; k < bytes.length; k += 0x8000) s += String.fromCharCode(...bytes.subarray(k, k + 0x8000));
  return btoa(s);
};

/** The hash the server signs: over each file in path order, `<path>\0<length>\0<bytes>` (`content_hash`, pack_sign.rs). Needs a secure context, so a pack with CSS cannot be imported over plain http from another machine. */
export async function packContentHash(files: readonly { path: string; bytes?: Uint8Array }[]): Promise<string> {
  const enc = new TextEncoder();
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : 1));
  const parts = sorted.flatMap((f) => [enc.encode(`${f.path}\0${f.bytes?.length ?? 0}\0`), f.bytes ?? new Uint8Array()]);
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((at, p) => (all.set(p, at), at + p.length), 0);
  return sha256Hex(all);
}

/** The SHA-256 of `bytes` in hex (a secure context's `crypto.subtle`). */
async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The render check on a pack's CSS, in words; undefined when it passed (the chunk loads only for a pack with CSS). */
async function renderRefusal(src: PackSource): Promise<string | undefined> {
  const refusals = await (await import("./pack-render-check")).runRenderCheck(src);
  return refusals.length ? `The render check refused this pack: ${refusals.join("; ")}` : undefined;
}

/** Stores the pack's CSS in its staged import `op` and has the server sign it there; undefined when it did. */
async function signPack(id: string, src: PackSource, op: string): Promise<string | undefined> {
  const css = src.files.find((f) => f.path === "pack.css")?.bytes ?? new Uint8Array();
  const res = await fetch(`/api/packs/${id}/sign`, { method: "POST", headers: WRITE, body: JSON.stringify({ css: base64(css), hash: await packContentHash(src.files), op }) });
  return res.ok ? undefined : (await res.text()) || `the server would not sign the pack (${res.status})`;
}

/** What an import that failed before its commit says, or one the server refused at its commit: the stored pack was never touched. */
const UNCHANGED = "The pack you had is unchanged.";

/** Drops a staged import (best effort: the server also sweeps one left behind). Never touches the stored pack. */
const drop = (id: string, op: string): Promise<unknown> =>
  fetch(`/api/packs/${id}/abort`, { method: "POST", headers: WRITE, body: JSON.stringify({ op }) }).catch(() => undefined);

/** `drop`, for a failure that never reached the stored pack. */
async function abandon(id: string, op: string, why: string): Promise<string> {
  await drop(id, op);
  return `${why} ${UNCHANGED}`;
}

/** Whether two reads of a pack hold the same files, byte for byte. */
function samePack(a: PackSource, b: PackSource): boolean {
  const bytes = (src: PackSource) => new Map(src.files.map((f) => [f.path, f.bytes ?? new Uint8Array()]));
  const [x, y] = [bytes(a), bytes(b)];
  return x.size > 0 && x.size === y.size && [...x].every(([path, v]) => {
    const w = y.get(path);
    return w !== undefined && w.length === v.length && w.every((byte, k) => byte === v[k]);
  });
}

/**
 * A commit with no answer, or a server error, may have put the new version in place or not: the staged copy is dropped if it
 * is still there, and the pack stored now is read and compared with the one staged. Undefined when the new version is stored
 * (it is worn); otherwise what is stored, as read, never assumed.
 */
async function settle(id: string, op: string, staged: PackSource, why: string): Promise<string | undefined> {
  await drop(id, op);
  const stored = await readUserPack(id);
  if (samePack(stored, staged)) {
    forgetUserPack(id);
    return registerReadPack(id, stored) ? undefined : "The pack was stored, but this window could not load it. Reload Studio to wear it.";
  }
  if (stored.pack !== undefined) return `${why} The version stored is still the one you had.`;
  return `${why} No version of this pack could be read from the server just now. Reload Studio to see what is stored.`;
}

/**
 * Stores a pack the importer passed: staged beside the stored pack, signed there when it has CSS, read back by its op the way the
 * kiosk will read it (the validator runs again on those bytes), and only then committed in its place. Returns why it was not
 * stored, undefined when it is worn-ready. A failure after the stage abandons the staged copy and never deletes the pack stored
 * under that id, nor the Look the studio wears.
 */
export async function storePack(report: ImportReport & { src: PackSource }): Promise<string | undefined> {
  if (!report.ok || !report.id) return "the pack has errors";
  const id = report.id;
  const styled = report.src.css !== undefined;
  const refused = styled ? await renderRefusal(report.src) : undefined;
  if (refused) return refused;
  const files = report.src.files.filter((f) => f.path !== "pack.css").map((f) => ({ path: f.path, data: base64(f.bytes ?? new Uint8Array()) }));
  // the CSS comes next by the signing route; its size and hash let the server check now a publisher's signature, which covers it
  const sheet = report.src.files.find((f) => f.path === "pack.css")?.bytes;
  // with no hash (no secure context) the signing route refuses below, which abandons the staged copy
  const css = sheet ? await sha256Hex(sheet).then((sha256) => ({ size: sheet.length, sha256 }), () => undefined) : undefined;
  const res = await fetch(`/api/packs/${id}/stage`, { method: "POST", headers: WRITE, body: JSON.stringify({ id, files, ...(css ? { css } : null) }) });
  // a server older than this studio has no staged import: nothing was stored, and the one-step import is not used instead
  if (res.status === 404 || res.status === 405) return "This server is older than Studio and cannot import a pack safely. Update InfoPanel Studio, then import it again.";
  if (!res.ok) return (await res.text()) || `the server refused the pack (${res.status})`;
  const { op } = (await res.json().catch(() => ({}))) as { op?: unknown };
  if (typeof op !== "string") return "the server did not stage the pack";
  const unsigned = styled ? await signPack(id, report.src, op).catch((e: Error) => e.message) : undefined;
  if (unsigned) return abandon(id, op, unsigned);
  const staged = await readUserPack(id, op);
  if (userPackIssues(staged, "route").some((i) => i.severity === "error")) {
    return abandon(id, op, "The pack did not pass the check when it was read back from the server, so it was not stored.");
  }
  const committed = await fetch(`/api/packs/${id}/commit`, { method: "POST", headers: WRITE, body: JSON.stringify({ op }) }).catch(() => undefined);
  // no answer, or a server error: the commit may have happened; what is stored now is read again
  if (!committed) return settle(id, op, staged, "The server did not confirm the import.");
  if (committed.status >= 500) {
    const said = (await committed.text().catch(() => "")) || `error ${committed.status}`;
    return settle(id, op, staged, `The server failed while putting the pack in place (${said}).`);
  }
  // a refusal is answered before anything is moved
  if (!committed.ok) return abandon(id, op, (await committed.text()) || `the server would not put the pack in place (${committed.status})`);
  forgetUserPack(id);
  return registerReadPack(id, staged) ? undefined : "The pack was stored, but this window could not load it. Reload Studio to wear it.";
}

/** Takes a pack off the server and out of the app. */
export async function removePack(id: string): Promise<boolean> {
  try {
    const res = await fetch(`/api/packs/${encodeURIComponent(id)}`, { method: "DELETE", headers: WRITE });
    // a 404 is a pack already gone (removed elsewhere): the card and the config's references still go
    const gone = res.ok || res.status === 404;
    if (gone) forgetUserPack(id);
    return gone;
  } catch {
    return false;
  }
}
