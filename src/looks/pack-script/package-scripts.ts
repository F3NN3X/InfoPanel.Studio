// The effect scripts of theme packages (package-themes.ts): where each one is served in the package store and whether it may run.
// The overlay (overlay.tsx) reads this instead of the `/api/packs` trust route, which knows only user packs. A theme package's script
// runs when Themely reviewed or checked the package (its `script` permission was shown on the install sheet and agreed to), or when
// it is the user's own folder under test (Marketplace › Developer); a package only signed by a publisher, or unsigned from a file,
// keeps its script off. The pack-scripts switch and the sandbox apply to all of them alike.

/** A theme package's script: its URL, and whether its trust lets it run. */
export interface PackageScript {
  url: string;
  runs: boolean;
}

/** By pack id (`theme.<publisher>.<name>`), set when the package registers and dropped when it is forgotten. */
export const packageScripts = new Map<string, PackageScript>();

/** The largest script read (the pack rules' cap for a pack's one script file). */
const SCRIPT_MAX = 256 * 1024;

/** The script's text, or undefined when it can't be read, isn't JavaScript or is too large. */
export async function readPackageScript(s: PackageScript): Promise<string | undefined> {
  try {
    const res = await fetch(s.url, { cache: "no-cache" });
    if (!res.ok || !/javascript/.test(res.headers.get("Content-Type") ?? "")) return undefined;
    const text = await res.text();
    return text.length <= SCRIPT_MAX ? text : undefined;
  } catch {
    return undefined;
  }
}
