import type { BrowserContext, Page, Route } from "@playwright/test";

// What the look comparison lets the Widget QA page fetch from outside the scratch server, per kind of request. Geist and Geist Mono come
// with the app; a Look or a setting can name another Google font, and the fixtures name Steam and SteamGridDB images; a late, changed or
// missing download would change a baseline. So each kind is answered from bytes this repository pins, or refused; any other outside
// request is refused and fails the test by name (`unexpected`). Nothing here changes the app.

// What every picture from another server is drawn as: the fixtures name Steam and SteamGridDB images. Plain shapes with a corner mark,
// so a wrong crop, size or turn still shows.
const PICTURE = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600"><rect width="600" height="600" fill="#2f5d8a"/><circle cx="300" cy="300" r="180" fill="#e0b24c"/><path d="M0 0h150L0 150z" fill="#d9534f"/></svg>`;
const PICTURE_HOSTS = new Set(["cdn2.steamgriddb.com", "steamcdn-a.akamaihd.net"]);
// InfoPanel's default Data API: the fixtures name it, nothing answers, and Chromium refuses its port anyway.
const DATA_API = "127.0.0.1:3921";

/** Answers a Google Fonts stylesheet with an empty one, so the family falls back as it does offline; false: it is no such request. */
async function noWebFont(route: Route): Promise<boolean> {
  const request = route.request();
  if (new URL(request.url()).hostname !== "fonts.googleapis.com" || request.resourceType() !== "stylesheet") return false;
  await route.fulfill({ contentType: "text/css", body: "" });
  return true;
}

/** The same answers for the browser suites, so no test waits for another server (a font host that answered 12 s late once held a page as long). */
export async function localAssets(context: BrowserContext): Promise<void> {
  await context.route(
    (url) => /^fonts\.(googleapis|gstatic)\.com$/.test(url.hostname) || PICTURE_HOSTS.has(url.hostname),
    async (route) => {
      if (PICTURE_HOSTS.has(new URL(route.request().url()).hostname)) return route.fulfill({ contentType: "image/svg+xml", body: PICTURE });
      if (!(await noWebFont(route))) await route.abort("internetdisconnected");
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
      if (await noWebFont(route)) return;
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
