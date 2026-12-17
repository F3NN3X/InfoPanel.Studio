// User packs (P12b): theme packs from the app data folder (`DATA_DIR/packs/<id>/`, served by `GET /api/packs/<id>/<file>`).
// Everything here is a lazy chunk: the kiosk reaches it only when a config names a Look it does not know, the studio when the
// Look gallery opens. A pack is read from the route, run through `validatePack` in `user` mode (the mode is decided here, by
// where the bytes came from, never by what they say), then built as a `Pack` from its declarative files: look.json, the stage
// of pack.json, icons.json and the font faces. Its stylesheet is the loader's own font-family rule from the families the validator
// has passed, then its `pack.css` if it has one: read by the grammar in the validator, and served only with the server's word for
// its signature (L94). The loader's checks (`packIssues`) run on it again. A pack the server couldn't read when a page named it is
// registered once it can be. Each registration tells the page to draw again (late-looks.ts).
import { cappedBlur } from "@/components/widget-style";
import { fetchInTime, latestRead, pendingIds, WAITING_POLL_MS } from "@/lib/latest-read";
import { LOOK_IDS, registerUserLooks } from "./ids";
import { tellLateLooks } from "./late-looks";
import { lookMaterialId, type Look, resolveT1, withVariantCards } from "./look";
import { servedUrls, stillsOf, throughStills } from "./pack-stills";
import { m, type Material, type MaterialKind } from "./materials";
import { addPackFonts, stageChrome } from "./pack-assets";
import { registerUserPack, unregisterUserPack } from "./pack-load";
import type { Pack } from "./pack";
import { type PackJson, packDecor } from "./pack-json";
import { FILE_COUNT_MAX, type PackFile, type PackIssue, type PackSource, parseColour, validatePack } from "./pack-validate";
import { cssColour, flatOver } from "./colour";
import { lookColours, lookLayers, lookNames, sampleCards } from "./sample-cards";
import { type PackTrust, parseTrust } from "./pack-trust";
import { unreadLooks } from "./unread-looks";

/** What `GET /api/packs` says of a pack: its id, name, size and trust (the server's word on its signatures, pack-trust.ts). */
export interface UserPackInfo {
  id: string;
  name: string;
  size: number;
  trust?: PackTrust;
  /** It can't be read right now: it is there by its id (its name too), and neither gone nor refused. */
  unreadable?: boolean;
}

/** The route's own id pattern (`is_pack_id`, packs.rs). */
export const USER_PACK_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
const ROUTE = "/api/packs";
const LICENCES = ["OFL.txt"];

/** The packs the server lists, whether it has them switched off (`USER_PACKS=off`: the list is empty then and every write refused), and the ids whose copies wait for the user (a change to them was cut short, and none is in use). */
export interface UserPackList {
  packs: UserPackInfo[];
  off: boolean;
  pending: string[];
}

async function fetchList(signal: AbortSignal): Promise<UserPackList> {
  const res = await fetchInTime(ROUTE, { cache: "no-store", signal });
  const list: unknown = res.ok ? await res.json() : undefined;
  if (!Array.isArray(list)) throw new Error(`packs: HTTP ${res.status}, no list`);
  const packs = list.flatMap((p): UserPackInfo[] => {
    if (!p || typeof p.id !== "string" || !USER_PACK_ID.test(p.id)) return [];
    const trust = parseTrust(p.trust);
    return [{ id: p.id, name: typeof p.name === "string" ? p.name : p.id, size: Number(p.size) || 0, ...(trust ? { trust } : null), ...(p.unreadable === true ? { unreadable: true } : null) }];
  });
  return { packs, off: res.headers.get("X-User-Packs") === "off", pending: pendingIds(res) };
}

const listed = latestRead<UserPackList>(fetchList, { packs: [], off: false, pending: [] }, (now) => now, ({ packs }) => packs.some((p) => p.unreadable));

/** Asks the server for its packs now. `unread`: they couldn't be read, which is not the same as none, so these are the last that could (empty when none have been). */
export async function readUserPackList(): Promise<UserPackList & { unread: boolean }> {
  const now = await listed.refresh();
  return { ...now, unread: listed.unread() };
}

/** The packs the server lists (empty when the folder is off or the request fails). */
export const listUserPacks = async (): Promise<UserPackInfo[]> => {
  const now = await readUserPackList();
  return now.unread ? [] : now.packs;
};

/** What a removal goes by: whether the server still holds the pack as the page showed it (`shown`), asked now and not from the page's list. */
export async function storedPackStill(shown: Pick<UserPackInfo, "id" | "name"> & Partial<UserPackInfo>): Promise<"same" | "changed" | "gone" | "unread"> {
  const { packs, pending, unread } = await readUserPackList();
  if (unread) return "unread";
  const now = packs.find((p) => p.id === shown.id);
  // kept copies of it are something else than what was shown, and a removal takes them too
  if (!now) return pending.includes(shown.id) ? "changed" : "gone";
  if (!!now.unreadable !== !!shown.unreadable) return "changed";
  // one that can't be read is listed by its id, so its name and trust say nothing
  const same = now.unreadable || (now.name === shown.name && (shown.size === undefined || now.size === shown.size) && (shown.trust === undefined || JSON.stringify(now.trust) === JSON.stringify(shown.trust)));
  return same ? "same" : "changed";
}

/** A file's URL: the stored pack's, or with `op` its staged import's (read back before the import is committed). */
const urlOf = (id: string, file: string, op?: string): string => `${ROUTE}/${id}/${file}${op ? `?op=${encodeURIComponent(op)}` : ""}`;

/** A file's bytes, and whether the answer said the pack has a stylesheet and icons (`X-Pack-Css`, `X-Pack-Icons`, on `pack.json`). `unread`: no word from the server on it (an error of its own, no network), so it may well be there. */
const fileOf = async (id: string, file: string, op?: string): Promise<{ bytes?: Uint8Array; styled?: boolean; iconed?: boolean; unread?: boolean }> => {
  try {
    const res = await fetchInTime(urlOf(id, file, op), { cache: "no-cache" });
    return res.ok ? { bytes: new Uint8Array(await res.arrayBuffer()), styled: res.headers.get("X-Pack-Css") === "1", iconed: res.headers.get("X-Pack-Icons") === "1" } : { unread: res.status >= 500 };
  } catch {
    return { unread: true };
  }
};

/** The header the server puts on a `pack.css` whose signature it has just checked (`serve_css`, packs.rs). The key is the server's alone, so this is the only word the client can have. */
const SIGNATURE = "X-Pack-Signature";

/** A pack's `pack.css` as a file: anything but a 200 with the server's word for it comes back empty and unread, which the validator refuses. Asked for only when `pack.json` says there is one, so a pack with none makes no request that fails. `unread` as in `fileOf`. */
async function cssFile(id: string, op?: string): Promise<{ file: PackFile; unread?: boolean }> {
  const none: PackFile = { path: "pack.css", size: 0, bytes: new Uint8Array() };
  try {
    const res = await fetchInTime(urlOf(id, "pack.css", op), { cache: "no-cache" });
    if (!res.ok || res.headers.get(SIGNATURE) !== "valid") return { file: none, unread: res.status >= 500 };
    const bytes = new Uint8Array(await res.arrayBuffer());
    return { file: { path: "pack.css", size: bytes.length, bytes } };
  } catch {
    return { file: none, unread: true };
  }
}

/** The text of a `pack.css`, or undefined when its bytes are not UTF-8 (a byte-order mark stays in, and the grammar refuses it). */
export function cssText(bytes: Uint8Array | undefined): string | undefined {
  try {
    return bytes?.length ? new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes) : undefined;
  } catch {
    return undefined;
  }
}

const parsed = (bytes: Uint8Array | undefined): unknown => {
  try {
    return bytes && JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return undefined;
  }
};

/** The files of a pack as the route holds them: pack.json, look.json, icons.json, the licence and each asset pack.json lists (the route has no folder listing), but its script, which the server serves only by the pack's trust (pack-script/trust.ts). With `op`, those of its staged import. `unread`: one of them couldn't be read now. */
export async function readUserPack(id: string, op?: string): Promise<PackSource & { unread?: true }> {
  const [head, lookFile] = await Promise.all([fileOf(id, "pack.json", op), fileOf(id, "look.json", op)]);
  const [pack, look] = [head.bytes, lookFile.bytes];
  // icons.json only when pack.json's answer says there is one, as with pack.css: no request that fails
  const iconsFile = head.iconed ? await fileOf(id, "icons.json", op) : undefined;
  const icons = iconsFile?.bytes;
  const styles = head.styled ? await cssFile(id, op) : undefined;
  const css = styles?.file;
  const meta = parsed(pack) as { assets?: { file?: unknown }[]; script?: { file?: unknown } } | undefined;
  const listed = (meta?.assets ?? []).flatMap((a) => (typeof a?.file === "string" && a.file !== meta?.script?.file ? [`assets/${a.file}`] : [])).slice(0, FILE_COUNT_MAX);
  const names = [...LICENCES, ...listed];
  const rest = await Promise.all(names.map((f) => fileOf(id, f, op)));
  const found: [string, Uint8Array | undefined][] = [["pack.json", pack], ["look.json", look], ["icons.json", icons], ...names.map((n, k): [string, Uint8Array | undefined] => [n, rest[k].bytes])];
  const unread = [head, lookFile, iconsFile, styles, ...rest].some((f) => f?.unread);
  const files: PackFile[] = [...found.flatMap(([path, bytes]) => (bytes ? [{ path, size: bytes.length, bytes }] : [])), ...(css ? [css] : [])];
  return { pack: parsed(pack), look: parsed(look), icons: parsed(icons), css: cssText(css?.bytes), files, ...(unread ? { unread } : null) };
}

/** What is wrong with a pack's files, as a user pack: the validator in `user` mode, always; `script` says where its script is (`route`: read back from the server, which keeps it). */
export const userPackIssues = (src: PackSource, script: "files" | "route" = "files"): PackIssue[] => validatePack(src, { source: "user", script });

/** The font-family rules the loader writes from the families the validator passed (`pack-` names, plain characters): the only CSS a user pack has. */
export function fontCss(fonts: Look["fonts"]): string {
  const stack = (family: string | undefined, rest: string) => (family ? `${family}, ${rest}` : rest);
  const body = stack(fonts.body, "system-ui, sans-serif");
  return `* { font-family: ${body}; }\n${fonts.display ? `[data-part="num"] { font-family: ${stack(fonts.display, body)}; }\n` : ""}${fonts.mono ? `[data-part="mono"] { font-family: ${stack(fonts.mono, "ui-monospace, monospace")}; }\n` : ""}`;
}

const rgba = (value: string | undefined, factor = 1): string | undefined => {
  const c = value ? parseColour(value) : undefined;
  if (!c?.hex) return undefined;
  const [r, g, b] = [1, 3, 5].map((k) => parseInt(c.hex!.slice(k, k + 2), 16));
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, c.alpha * factor))})`;
};

/** A Look's card as a material: the paint of one of its T2 materials (its default unless `name` names another) (fill, fill-alpha, fill-2, fill-angle, blur, border, or its own
 * background, shadow, clip and text-shadow). A blur's fallback is `resolveMaterial`'s own (`BLUR_FALLBACK_ALPHA`): the card is never painted under 0.9 where the blur is off. */
export function cardOf(id: string, look: Look, name = look.t2?.default ?? "", served?: { root: string; stills?: Readonly<Record<string, string>> }): Material | undefined {
  const mat = look.t2?.materials?.[name];
  if (!mat) return undefined;
  const tone = mat.tone === "light" ? "light" : "dark";
  const alpha = mat["fill-alpha"] ?? 1;
  const first = rgba(mat.fill ?? mat.export ?? undefined, alpha) ?? "transparent";
  const second = rgba(mat["fill-2"], alpha);
  const angle = /^-?\d+(\.\d+)?deg$/.test(mat["fill-angle"] ?? "") ? mat["fill-angle"] : "155deg";
  const blur = mat.blur !== undefined ? Math.min(64, parseFloat(mat.blur)) : 0;
  const edge = rgba(mat.border);
  // the material's own CSS (checked by the validator as a card rule) takes the place of the fill and the edge
  const paint = m(mat.kind as MaterialKind, "", {
    // a pack image in the paint is served from the pack's folder, an animated one read through its still (pack-stills.ts)
    background: mat.background !== undefined ? (served ? throughStills(servedUrls(mat.background, served.root), served.stills ?? {}) : mat.background) : second ? `linear-gradient(${angle}, ${first}, ${second})` : first,
    ...(mat.shadow ? { boxShadow: mat.shadow } : edge ? { boxShadow: `inset 0 0 0 1px ${edge}` } : null),
    ...(mat.clip ? { clipPath: mat.clip } : null),
    ...(mat["text-shadow"] ? { textShadow: mat["text-shadow"] } : null),
    ...(blur > 0 ? { backdropFilter: `blur(${cappedBlur(blur)})`, WebkitBackdropFilter: `blur(${cappedBlur(blur)})` } : null),
  }, mat.export ?? undefined);
  const text = { ...(mat.faint ? { faint: mat.faint } : null), ...(mat.track ? { track: mat.track } : null) };
  return { id: lookMaterialId({ id, t2: look.t2 }, name), origin: "sample", tone, ...paint, ...(Object.keys(text).length ? { text } : null) };
}

/** Every card a Look's materials give: its default first, then the others a variant's `surface` may name. */
const cardsOf = (id: string, look: Look, served?: { root: string; stills?: Readonly<Record<string, string>> }): Material[] => {
  const names = Object.keys(look.t2?.materials ?? {});
  return [look.t2?.default ?? "", ...names.filter((n) => n !== look.t2?.default)].flatMap((n) => cardOf(id, look, n, served) ?? []);
};

/** The widget-style values the Look sets under its level's own (the Look layer): its card, accent, text and status colours, resolved in its first mode. */
function layerOf(id: string, look: Look): Record<string, string> {
  const mode = look.modes.supported[0];
  const t1: Record<string, { value: string } | undefined> = look.t1[mode] ?? {};
  const v = (name: string) => {
    const raw = t1[name]?.value ?? "";
    const alias = /^\{([\w-]+)\}$/.exec(raw)?.[1];
    return cssColour(alias ? (t1[alias]?.value ?? raw) : raw);
  };
  return { surface: `look-${id}`, accent: v("accent"), textColor: v("fg"), mutedColor: v("muted"), ok: v("ok"), warn: v("warn"), crit: v("crit") };
}

/** The Look's T1 colours as flat `#rrggbb` in its first mode (an alpha laid over its surface); none when its T1 cannot be read. */
function coloursOf(look: Look): Record<string, string> | undefined {
  try {
    const t1 = resolveT1(look, look.modes.supported[0]);
    const surface = flatOver(cssColour(t1.surface), "#000000");
    return Object.fromEntries(Object.entries(t1).flatMap(([name, value]) => {
      const flat = flatOver(cssColour(value), surface);
      return /^#[\da-f]{6}$/i.test(flat) ? [[name, flat.toLowerCase()]] : [];
    }));
  } catch {
    return undefined;
  }
}

/** The font faces each user pack added to the document, taken out again when the pack is forgotten. */
const faces = new Map<string, FontFace[]>();

/**
 * A validated pack's files as a `Pack`: the stage and slots its pack.json and icons.json declare, served from the route; fonts added
 * to the document unless it is a candidate, which is not stored yet (the render check reads computed paint, not glyphs or images).
 * `as` builds it under another id and assets folder: a theme package, validated with its own plain id, worn as its package id.
 */
export function userPackOf(src: PackSource, candidate = false, as?: { id: string; base: string }): Pack {
  const meta = src.pack as PackJson;
  const id = as?.id ?? meta.id;
  // a variant that names one of the Look's materials wears the card it is registered as (look.ts `withVariantCards`)
  const look = withVariantCards(src.look as Look, id);
  const base = as?.base ?? `${ROUTE}/${meta.id}/assets/`;
  const { frame, ornaments } = packDecor(meta);
  if (!candidate) faces.set(id, addPackFonts({ base, names: Object.fromEntries(meta.fonts.map((f) => [f.file, f.file])) }, meta.fonts));
  return {
    id,
    look,
    base,
    css: fontCss(look.fonts) + (src.css ?? ""),
    // the still copy of each animated SVG, by the URL the cards read it at (the pack's folder: the CSS's base, `register`'s root)
    stills: stillsOf(src.files, as ? as.base.replace(/assets\/$/, "") : `${ROUTE}/${encodeURIComponent(meta.id)}/`),
    assets: (meta.assets ?? []).map((a) => a.file),
    slots: { icons: src.icons as NonNullable<Pack["slots"]>["icons"] },
    stage: { layers: meta.stage.layers, effects: meta.stage.effects, overlayMinSizeClass: meta.stage.overlayMinSizeClass, ...stageChrome(meta.stage) },
    burnIn: meta.burnIn,
    fonts: meta.fonts.map((f) => ({ source: f.source, licence: f.licence })),
    statusBar: meta.statusBar,
    connectors: meta.connectors,
    ...(frame ? { frame } : null),
    ...(ornaments.length ? { ornaments } : null),
    // the render check measures the pack's own paint at rest: the app's motion is checked as numbers, and a run mid-measure would make the check flake
    ...(meta.motion && !candidate ? { motion: meta.motion } : null),
    // a candidate is the render check's: its script never runs there
    ...(meta.script && !candidate ? { script: meta.script } : null),
  };
}

const registered = new Set<string>();
/** How often each pack was let go of: files asked for before that are not the pack's any more, however late they come. */
const forgotten = new Map<string, number>();
/** How often a pack's files are asked for when one can't be read though the list can. */
export const FILE_TRIES = 3;
/** The packs a page named that couldn't be read then: registered once they can be, unless they are gone, refused or removed. One whose copies wait for the user is among them. */
const wanted = unreadLooks(() => listed.value().pending);
/** The calls of `registerPacks` that are still out: the next retry waits for them. */
let running = 0;
let letGo: (() => void) | undefined;
/** Reads the list now and then while one of them waits for the user. */
let slow: ReturnType<typeof setInterval> | undefined;
/** Asks for the files of the wanted packs that the list, just read, doesn't say can't be had. */
function retryWanted(): void {
  const { packs, pending } = listed.value();
  const held = [...packs.filter((p) => p.unreadable).map((p) => p.id), ...pending];
  if (!running) void registerPacks([...wanted].filter((id) => !held.includes(id)), 1);
}
/** Has the list asked for again while a pack is wanted (seldom for one whose copies wait), and after each good read of it the files. */
function follow(): void {
  const waiting = listed.value().pending.filter((id) => wanted.has(id));
  if (wanted.size > waiting.length) letGo ??= listed.needed(retryWanted);
  else {
    letGo?.();
    letGo = undefined;
  }
  if (waiting.length && !slow) {
    slow = setInterval(() => void listed.poll().then(() => listed.unread() || retryWanted()), WAITING_POLL_MS);
    // what the page says of it is another thing now
    tellLateLooks();
  }
  if (!waiting.length) {
    clearInterval(slow);
    slow = undefined;
  }
}

/** Registers a checked pack like a built-in one: its id a pack, its card and Look layer where the theme resolution looks; `cssBase` is a theme package's folder. */
export function register(id: string, pack: Pack, cssBase?: string): boolean {
  // the pack's folder as served (a theme package's in the package store, a user pack's under its route): its images' URLs start there
  const cards = cardsOf(id, pack.look, { root: cssBase ?? `${ROUTE}/${encodeURIComponent(id)}/`, stills: pack.stills });
  if (cards[0]?.id !== `look-${id}` || !registerUserPack(id, async () => ({ default: pack }), cssBase)) return false;
  for (const card of cards) sampleCards[card.id] = card;
  lookLayers[id] = layerOf(id, pack.look);
  const colours = coloursOf(pack.look);
  if (colours) lookColours[id] = colours;
  else delete lookColours[id];
  lookNames[id] = pack.look.name;
  return true;
}

/**
 * The loader's candidate path, for the render check's frame alone: a pack that is not stored, worn from the files the studio holds.
 * The frame is a page of its own, so this registers nothing in the studio or a kiosk. Returns the pack's id and the widget style
 * that wears it, or undefined for a pack the validator or the loader refuses.
 */
export function wearCandidate(src: PackSource): { id: string; style: Record<string, string> } | undefined {
  if (userPackIssues(src).some((i) => i.severity === "error")) return undefined;
  const pack = userPackOf(src, true);
  if (!register(pack.id, pack)) return undefined;
  registerUserLooks([pack.id]);
  return { id: pack.id, style: { lookId: pack.id, ...lookLayers[pack.id] } };
}

/**
 * Reads, validates and registers the user packs `only` names (every listed pack without it): its id becomes a Look id, the
 * pack loads like a built-in one, its card and Look layer are where the theme resolution looks. A pack with an error, or an
 * id a built-in Look has, is not registered and the Look it names is Classic. Returns the ids registered now.
 */
export const registerUserPacks = async (only?: readonly string[]): Promise<string[]> => registerPacks(only ?? (await listUserPacks()).map((p) => p.id), FILE_TRIES);

async function registerPacks(named: readonly string[], most: number): Promise<string[]> {
  const ids = named.filter((id) => USER_PACK_ID.test(id) && !registered.has(id) && !LOOK_IDS.includes(id));
  running++;
  // until the server has answered, what these set isn't known
  for (const id of ids) wanted.add(id);
  const done = await Promise.all(ids.map(async (id) => ((await registerStored(id, most)) ? id : undefined))).finally(() => running--);
  const loaded = done.flatMap((id) => id ?? []);
  registerUserLooks(loaded);
  for (const id of loaded) wanted.delete(id);
  follow();
  if (ids.some((id) => !wanted.has(id))) tellLateLooks();
  return loaded;
}

/** Reads, validates and registers the stored pack `id`, its files asked for `most` times; one that can't be read now stays `wanted`. */
async function registerStored(id: string, most: number): Promise<boolean> {
  const before = forgotten.get(id);
  const moved = () => forgotten.get(id) !== before;
  for (let tries = 1; ; tries++) {
    const src = await readUserPack(id);
    if (moved()) return false;
    if (!src.unread && registerRead(id, src)) return true;
    if (src.unread) {
      // the list, asked now, says whether it is the folder or the pack that can't be read; if neither, the folder came back in between
      const { packs } = await listed.poll();
      if (moved()) return false;
      const entry = packs.find((p) => p.id === id);
      if (listed.unread() || entry?.unreadable) return false;
      if (tries < most) continue;
      if (entry) return false;
    } else {
      // none of it is served while its copies wait for the user, which only the list says
      const { pending } = await listed.get();
      if (moved()) return false;
      if (listed.unread() || pending.includes(id)) return false;
    }
    wanted.delete(id);
    return false;
  }
}

/** Registers pack `id` from files read from the route, when the validator passes them; its Look is not listed yet. */
function registerRead(id: string, src: PackSource): boolean {
  if (!USER_PACK_ID.test(id) || LOOK_IDS.includes(id) || userPackIssues(src, "route").some((i) => i.severity === "error")) return false;
  if (!register(id, userPackOf(src))) return false;
  registered.add(id);
  return true;
}

/** Registers pack `id` from the files the import read back from its staged copy, once that copy is the stored pack (its files are then served at the URLs the pack is built with). */
export function registerReadPack(id: string, src: PackSource): boolean {
  if (!registerRead(id, src)) return false;
  registerUserLooks([id]);
  wanted.delete(id);
  follow();
  return true;
}

/** Lets go of a pack (it was removed, or replaced and is read again). */
export function forgetUserPack(id: string): void {
  // a pack a later build's built-in shadows was never registered: the card and layer under that id are the built-in's
  if (LOOK_IDS.includes(id)) return;
  registered.delete(id);
  wanted.delete(id);
  follow();
  forgotten.set(id, (forgotten.get(id) ?? 0) + 1);
  if (typeof document !== "undefined") for (const face of faces.get(id) ?? []) document.fonts.delete(face);
  faces.delete(id);
  unregisterUserPack(id);
  registerUserLooks([id], false);
  for (const key of Object.keys(sampleCards)) if (key === `look-${id}` || key.startsWith(`look-${id}--`)) delete sampleCards[key];
  delete lookLayers[id];
  delete lookColours[id];
  delete lookNames[id];
}
