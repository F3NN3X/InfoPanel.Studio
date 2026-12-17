import fs from "node:fs";
import { expect, manifest, test } from "./fixtures";

// The deterministic load budget (tools/perf/budgets.json): requests to the server while the heavy kiosk loads.
const budgets = JSON.parse(fs.readFileSync("tools/perf/budgets.json", "utf8")) as { kioskLoadRequests: number };

/** How long the page is watched after its zones appear: a request that comes later than this is not part of the load. */
const SETTLE_MS = 2000;

for (const view of ["kiosk", "studio"]) {
  test(`the ${view} draws in its own font while nothing outside answers`, async ({ page, scratch }) => {
    const outside: string[] = [];
    await page.route(
      (url) => url.origin !== scratch.base,
      (route) => void outside.push(route.request().url()) // held: neither answered nor refused, as on a dead connection
    );
    await page.goto(`${scratch.base}/?${view}=1&profile=${manifest.profiles.light}`);
    await expect(page.locator("#root > *").first()).toBeVisible();
    const loaded = () => page.evaluate(async () => (await Promise.all(["500 14px Geist", "500 14px 'Geist Mono'"].map((f) => document.fonts.load(f)))).map((faces) => faces.map((f) => `${f.family.replaceAll('"', "")} ${f.status}`)));
    expect(await loaded()).toEqual([["Geist loaded"], ["Geist Mono loaded"]]);
    expect(outside.filter((u) => /fonts\./.test(u))).toEqual([]);
  });
}

test("the heavy kiosk loads within its request budget", async ({ page, scratch }) => {
  const requests: string[] = [];
  page.on("request", (req) => {
    if (req.url().startsWith(scratch.base)) requests.push(req.url().slice(scratch.base.length));
  });
  await page.goto(`${scratch.base}/?kiosk=1&profile=${manifest.profiles.heavy}`);
  await expect(page.locator(manifest.kioskZoneSelector)).toHaveCount(manifest.zones.heavy.length);
  await page.waitForTimeout(SETTLE_MS);
  expect(requests.length, requests.join("\n")).toBeLessThanOrEqual(budgets.kioskLoadRequests);
  // The kiosk reports only the profile it shows: not the local copy's (the defaults) before the server's config.
  // (its streams share one connection, src/lib/event-mux.ts: the control stream is one `s=` of the mux)
  const streams = requests.filter((r) => r.startsWith("/events/")).flatMap((r) => (r.startsWith("/events/mux?") ? new URLSearchParams(r.slice(12)).getAll("s") : [r]));
  const control = [...new Set(streams.filter((r) => r.startsWith("/events/control")))];
  expect(control).toEqual([`/events/control?profile=${manifest.profiles.heavy}`]);
});
