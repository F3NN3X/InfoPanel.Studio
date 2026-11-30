import { expect, manifest, settled, test } from "./fixtures";

// A browser keeps at most 6 HTTP/1.1 connections to one server, and each EventSource holds one. The page's /events streams share
// one connection (src/lib/event-mux.ts, events_mux.rs), so a touch kiosk (config, extras, control, devices, Stream Deck, touch)
// holds one, and every other request still starts.

test("a touch kiosk holds one event connection to the server, and its widgets still load", async ({ page, scratch }) => {
  const open = new Map<object, string>();
  const done = new Set<object>();
  page.on("request", (r) => {
    if (r.url().startsWith(scratch.base)) open.set(r, r.url().slice(scratch.base.length));
  });
  page.on("requestfinished", (r) => done.add(r));
  page.on("requestfailed", (r) => done.add(r));
  await page.goto(`${scratch.base}/?kiosk=1&touch=panel-1&profile=${manifest.profiles.light}`);
  await expect(page.locator(manifest.kioskZoneSelector)).toHaveCount(manifest.zones.light.length);
  await settled(page, manifest.kioskZoneSelector);
  await page.waitForTimeout(1500);
  const pending = [...open].filter(([r]) => !done.has(r)).map(([, u]) => u);
  const streams = pending.filter((u) => u.startsWith("/events"));
  expect(streams, JSON.stringify(pending)).toHaveLength(1);
  expect(streams[0]).toMatch(/^\/events\/mux\?s=/);
  expect(decodeURIComponent(streams[0])).toContain("/events/touch?panel=panel-1");
  expect(pending.filter((u) => !u.startsWith("/events")), "nothing else is left waiting").toEqual([]);
});
