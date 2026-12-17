import type { Page } from "@playwright/test";
import { expect, manifest, test, watchErrors } from "./fixtures";
import { openStudio, renameWidget } from "./studio-saves";

// The screens' thumbnails (src/lib/profile-shot.ts): the studio takes one of each screen by itself, the edited one from its canvas and the
// others drawn offscreen. Nothing is told when one fails, so this is where it shows.

test("every screen gets its thumbnail, a WebP picture with something drawn in it", async ({ page, scratch }) => {
  test.setTimeout(90_000); // three pages drawn offscreen one after another, each with a warm-up of 1.5 s
  const { errors } = watchErrors(page);
  await page.goto(`${scratch.base}/?studio=1&profile=${manifest.profiles.heavy}`);
  await page.getByRole("navigation", { name: "Studio views" }).getByRole("button", { name: /^Edit / }).click();
  const ids = Object.values(manifest.profiles as Record<string, string>).sort();
  const pictures = () =>
    page.evaluate(async () => {
      const stored = JSON.parse(localStorage.getItem("infopanel.studio.profile-shots") ?? "{}") as Record<string, unknown>;
      const out: Record<string, { webp: boolean; colours: boolean }> = {};
      for (const [id, entry] of Object.entries(stored)) {
        const url = JSON.stringify(entry).match(/data:image\/[^"]+/)?.[0] ?? "";
        const image = new Image();
        image.src = url;
        await image.decode();
        const canvas = new OffscreenCanvas(image.width, image.height);
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(image, 0, 0);
        const { data } = ctx.getImageData(0, 0, image.width, image.height);
        const light = Array.from({ length: data.length / 4 }, (_, i) => data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2]);
        out[id] = { webp: url.startsWith("data:image/webp"), colours: Math.max(...light) - Math.min(...light) > 150 };
      }
      return out;
    });
  await expect.poll(pictures, { timeout: 75_000 }).toEqual(Object.fromEntries(ids.map((id) => [id, { webp: true, colours: true }])));
  // the copy finds the app's own fonts without asking for a wrong address or a <base> the page's policy blocks
  expect(errors).toEqual([]);
});

const stored = (page: Page, id: string) => page.evaluate((i) => JSON.stringify((JSON.parse(localStorage.getItem("infopanel.studio.profile-shots") ?? "{}") as Record<string, unknown>)[i] ?? null), id);

test("another page shown while the screen is being copied is not stored as its thumbnail; back on the first page it is taken", async ({ page, scratch }) => {
  test.setTimeout(90_000);
  const { light } = manifest.profiles;
  await openStudio(page, scratch);
  await expect.poll(() => page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem("infopanel.studio.profile-shots") ?? "{}")).length), { timeout: 60_000 }).toBe(Object.keys(manifest.profiles).length);
  const before = await stored(page, light);
  // An edit asks for a new one, from the canvas. As its copy starts (the library adds its frame) every step of it takes a pause, and in the first the second page is opened.
  await page.evaluate(() => {
    const tab = [...document.querySelectorAll<HTMLElement>("button, [role=tab]")].find((b) => b.textContent?.trim() === "Second")!;
    const w = window as unknown as { __switched?: boolean; __back?: () => void };
    new MutationObserver((records, observer) => {
      if (!records.some((r) => [...r.addedNodes].some((n) => n instanceof HTMLIFrameElement && n.id.startsWith("__SANDBOX__")))) return;
      observer.disconnect();
      const now = performance.now.bind(performance);
      let steps = 0;
      performance.now = () => now() + 10 * steps++;
      setTimeout(() => {
        // No new copy starts meanwhile (each waits for an idle moment; the ones still wanted get it at `__back`): what is stored can only be this one's.
        const { requestIdleCallback: idle, cancelIdleCallback: cancel } = window;
        const held = new Map<number, IdleRequestCallback>();
        let handle = 0;
        window.requestIdleCallback = (run) => {
          held.set(--handle, run);
          return handle;
        };
        window.cancelIdleCallback = (h) => void (held.delete(h) || cancel(h));
        w.__back = () => {
          window.requestIdleCallback = idle;
          for (const run of held.values()) idle(run);
          held.clear();
        };
        tab.click();
        w.__switched = true;
      });
    }).observe(document.body, { childList: true });
  });
  await renameWidget(page, "Another name");
  await page.waitForFunction(() => (window as unknown as { __switched?: boolean }).__switched, undefined, { timeout: 30_000 });
  await expect(page.locator('[data-studio-page] [data-zone-id="perf-second"]')).toBeAttached();
  // Its copy is over once the library's frame is gone.
  await expect(page.locator('iframe[id^="__SANDBOX__"]')).toHaveCount(0, { timeout: 30_000 });
  expect(await stored(page, light)).toBe(before);
  // On its first page again it is the canvas that is copied (the offscreen page is for a screen that isn't open there).
  await page.getByRole("tab", { name: "Main" }).or(page.getByRole("button", { name: "Main", exact: true })).first().click();
  await expect(page.locator('[data-studio-page] [data-zone-id="perf-cpu"]')).toBeAttached();
  await page.evaluate(() => (window as unknown as { __back: () => void }).__back());
  await expect.poll(() => stored(page, light), { timeout: 30_000 }).not.toBe(before);
});
