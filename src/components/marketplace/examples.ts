// The example packages, downloadable from Marketplace › Developer as ZIPs to start from (Phase 8): the files of widgets/example,
// widgets/proxmox-nodes and themes/example, as the repository has them. Each file is its own lazy import, read only when its
// example is downloaded, so nothing here weighs on the studio until then.
import { isTauri, saveBinaryFile } from "@/lib/desktop";
import { writeZip } from "@/lib/infopanel/zip";

/** Text files come as text, a font as its URL (it is fetched). */
const TEXT = import.meta.glob<string>(["/widgets/example/**/*", "/widgets/proxmox-nodes/**/*", "/themes/example/**/*", "!**/*.woff2"], { query: "?raw", import: "default" });
const BINARY = import.meta.glob<string>(["/widgets/example/**/*.woff2", "/widgets/proxmox-nodes/**/*.woff2", "/themes/example/**/*.woff2"], { query: "?url", import: "default" });

export interface Example {
  id: string;
  title: string;
  blurb: string;
  folder: string;
  file: string;
}

export const EXAMPLES: readonly Example[] = [
  { id: "widget", title: "Widget", blurb: "A GPU temperatures widget: a ring, a trend, a unit setting and a canvas, with infopanel.d.ts.", folder: "/widgets/example/", file: "example-widget.zip" },
  { id: "proxmox", title: "Reads a server", blurb: "Proxmox nodes over an API token: sources, a data route and a Connection form.", folder: "/widgets/proxmox-nodes/", file: "example-proxmox-nodes.zip" },
  { id: "theme", title: "Theme", blurb: "Midnight: a Look, a pack with its own font and a page layer, in theme.json.", folder: "/themes/example/", file: "example-theme.zip" },
];

/** An example's files, by their path inside the package. */
export async function exampleFiles(e: Example): Promise<{ name: string; data: Uint8Array }[]> {
  const out: { name: string; data: Uint8Array }[] = [];
  for (const [path, load] of Object.entries(TEXT)) if (path.startsWith(e.folder)) out.push({ name: path.slice(e.folder.length), data: new TextEncoder().encode(await load()) });
  for (const [path, load] of Object.entries(BINARY)) {
    if (!path.startsWith(e.folder)) continue;
    const res = await fetch(await load());
    if (res.ok) out.push({ name: path.slice(e.folder.length), data: new Uint8Array(await res.arrayBuffer()) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** An example as a ZIP to unpack and change. */
export async function exampleZip(e: Example): Promise<Uint8Array> {
  return writeZip(await exampleFiles(e));
}

/** Saves a ZIP: the desktop app's Save As, else a browser download. */
export async function saveZip(name: string, zip: Uint8Array): Promise<void> {
  if (isTauri() && (await saveBinaryFile(name, "zip", zip).then(() => true, () => false))) return;
  const url = URL.createObjectURL(new Blob([zip.slice()], { type: "application/zip" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Saves an example's ZIP. */
export const downloadExample = async (e: Example): Promise<void> => saveZip(e.file, await exampleZip(e));

/** A folder under test packed as Themely takes it (`POST /api/packages/<id>/pack`): its ZIP, its file name and SHA-256. */
export async function packFolder(id: string): Promise<{ zip: Uint8Array; name: string; sha256: string }> {
  const res = await fetch(`/api/packages/${encodeURIComponent(id)}/pack`, { method: "POST", headers: { "X-Dashboard-Package": "1" } });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let message = text || `HTTP ${res.status}`;
    try {
      message = (JSON.parse(text) as { error?: string }).error ?? message;
    } catch {
      // plain text
    }
    throw new Error(message);
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? `${id}.zip`;
  return { zip: new Uint8Array(await res.arrayBuffer()), name, sha256: res.headers.get("X-Package-SHA256") ?? "" };
}

/** Where an author submits a package on Themely. */
export const THEMELY_AUTHOR_PACKAGES = "https://themely.dev/author/settings/packages";

