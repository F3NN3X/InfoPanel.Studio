import fs from "node:fs";
import { createRequire } from "node:module";
import type { BrowserContext, Page, Route } from "@playwright/test";

// What the look comparison lets the Widget QA page fetch from outside the scratch server, per kind of request. The page links Geist
// and Geist Mono from Google Fonts (index.html) and the fixtures name Steam and SteamGridDB images; a late, changed or missing
// download would change a baseline. So each kind is answered from bytes this repository pins, or refused; any other outside
// request is refused and fails the test by name (`unexpected`). Nothing here changes the app.

const require = createRequire(import.meta.url);

// Geist and Geist Mono are the latin subsets Google Fonts serves, byte for byte (the same files as @fontsource-variable's, which
// the app depends on); every other subset is a different unicode-range the page does not draw in.
const FONT_FILES: Record<string, string> = {
  "/s/geist/v5/gyByhwUxId8gMEwcGFU.woff2": "@fontsource-variable/geist/files/geist-latin-wght-normal.woff2",
  "/s/geistmono/v6/or3nQ6H-1_WfwkMZI_qYFrcdmg.woff2": "@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2",
};
const LATIN = "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD";
// The stylesheet Google answers each of the page's three links with (the weights asked for fall inside 400 to 800), reduced to the
// faces above.
const FONT_CSS = [
  ["Geist", "/s/geist/v5/gyByhwUxId8gMEwcGFU.woff2"],
  ["Geist Mono", "/s/geistmono/v6/or3nQ6H-1_WfwkMZI_qYFrcdmg.woff2"],
]
  .map(
    ([family, path]) =>
      `@font-face { font-family: '${family}'; font-style: normal; font-weight: 400 800; font-display: swap; src: url(https://fonts.gstatic.com${path}) format('woff2'); unicode-range: ${LATIN}; }`
  )
  .join("\n");

// What every picture from another server is drawn as: the fixtures name Steam and SteamGridDB images. Plain shapes with a corner mark,
// so a wrong crop, size or turn still shows.
const PICTURE = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600"><rect width="600" height="600" fill="#2f5d8a"/><circle cx="300" cy="300" r="180" fill="#e0b24c"/><path d="M0 0h150L0 150z" fill="#d9534f"/></svg>`;
const PICTURE_HOSTS = new Set(["cdn2.steamgriddb.com", "steamcdn-a.akamaihd.net"]);
// InfoPanel's default Data API: the fixtures name it, nothing answers, and Chromium refuses its port anyway.
const DATA_API = "127.0.0.1:3921";

/** Answers a request to Google Fonts from the pinned bytes; false: it is none, or asks for a file that isn't pinned. */
async function pinnedFont(route: Route): Promise<boolean> {
  const request = route.request();
  const { hostname, pathname } = new URL(request.url());
  const kind = request.resourceType();
  if (hostname === "fonts.googleapis.com" && kind === "stylesheet") await route.fulfill({ contentType: "text/css", body: FONT_CSS });
  else if (hostname === "fonts.gstatic.com" && kind === "font" && FONT_FILES[pathname]) await route.fulfill({ contentType: "font/woff2", body: fs.readFileSync(require.resolve(FONT_FILES[pathname])) });
  else return false;
  return true;
}

/**
 * The same answers for the browser suites: the page draws nothing until index.html's font stylesheet is there, so one slow answer
 * (12 s late: a 12 s load) failed whichever test was waiting. Another font family falls back, as it does offline. A screen's
 * thumbnail reads the stylesheets again with `fetch`: that read is refused, and the thumbnail draws in the fallback.
 */
export async function localAssets(context: BrowserContext): Promise<void> {
  await context.route(
    (url) => /^fonts\.(googleapis|gstatic)\.com$/.test(url.hostname) || PICTURE_HOSTS.has(url.hostname),
    async (route) => {
      if (PICTURE_HOSTS.has(new URL(route.request().url()).hostname)) return route.fulfill({ contentType: "image/svg+xml", body: PICTURE });
      if (!(await pinnedFont(route))) await route.abort("internetdisconnected");
    }
  );
}

/** Answers every request outside the scratch server's origin by its kind; returns the ones nothing approves, as "kind url". */
export async function isolateNetwork(context: BrowserContext, scratchOrigin: string): Promise<{ unexpected: string[] }> {
  const unexpected: string[] = [];
  await context.route(
    (url) => url.origin !== scratchOrigin,
    async (route: Route) => {
      const request = route.request();
      const { hostname, host } = new URL(request.url());
      const kind = request.resourceType();
      if (await pinnedFont(route)) return;
      if (kind === "image" && PICTURE_HOSTS.has(hostname)) return route.fulfill({ contentType: "image/svg+xml", body: PICTURE });
      // The media and Steam plugins' own servers (cover art, logos) are up only while those plugins run: refused, the widgets draw
      // their fallback on every machine.
      if (hostname === "localhost" || host === DATA_API) return route.abort("connectionrefused");
      unexpected.push(`${kind} ${request.url()}`);
      return route.abort("blockedbyclient");
    }
  );
  return { unexpected };
}

/** Waits for the page's fonts and pictures: every face loaded or failed, every <img> decoded (a refused one has nothing to decode). */
export async function settleAssets(on: Page): Promise<string[]> {
  return on.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].map((img) => img.decode().catch(() => undefined)));
    return [...document.fonts].filter((f) => f.status === "error").map((f) => f.family);
  });
}
