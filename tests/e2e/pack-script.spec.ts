import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, makePack, manifest, saveConfig, settled, test } from "./fixtures";

// A pack's effect script in the kiosk (G4 as changed 2026-11-23): it runs in the QuickJS worker only when the server's trust answer
// says so, and only at Full or Calm; an adversarial script reaches nothing (a local listener hears no request), an infinite loop and a
// memory bomb are ended within a second, and the kiosk keeps its frame rate. The trust and script routes are the server lane's: until
// they land, this spec answers them itself (`page.route`), as the contract gives them.

const { light } = manifest.profiles;
const ID = "script-user";
const SCRIPTS = path.join("tests", "fixtures", "packs", "script");
const script = (name: string) => fs.readFileSync(path.join(SCRIPTS, `${name}.js`), "utf8");

/**
 * Field Kit as a user pack with a script, listed in its assets like any other, worn by the screen at `fx`. The file itself is not
 * in the folder: the server serves it only through `/fx.js` (answered here), and this server's folder scan does not take a `.js` yet.
 */
async function wear(base: string, dataDir: string, fx: "full" | "calm" | "off") {
  if (!fs.existsSync(path.join(dataDir, "packs", ID))) {
    const dir = makePack(path.join(dataDir, "packs"), ID);
    const file = path.join(dir, "pack.json");
    const pack = JSON.parse(fs.readFileSync(file, "utf8"));
    fs.writeFileSync(file, JSON.stringify({ ...pack, script: { file: "fx.js" }, assets: [...pack.assets, { file: "fx.js", bytes: script("demo").length }] }));
  }
  const config = await (await fetch(`${base}/api/config`)).json();
  config.profiles = config.profiles.map((p: { id: string; performance?: object; widgetTheme?: { values?: object } }) =>
    p.id === light ? { ...p, performance: { ...p.performance, fx }, widgetTheme: { ...p.widgetTheme, values: { ...p.widgetTheme?.values, lookId: ID } } } : p
  );
  expect((await saveConfig(base, config)).ok).toBe(true);
}

type Timeline = { __fx: { at: number; state: string; reason?: string }[]; __frames: number[]; __drawn: number };

/**
 * A kiosk page whose server says the script runs and serves `source`; record worker events and animation frames on one clock. With
 * `keep` a frame over budget is counted (`over`) and not told to the page, so its watchdog can't end the script (`withinBudget`).
 */
async function kiosk(page: Page, base: string, source: string, opts: { reduce?: boolean; runs?: boolean; delay?: number; keep?: boolean } = {}): Promise<Page> {
  const k = await page.context().newPage();
  if (opts.reduce) await k.emulateMedia({ reducedMotion: "reduce" });
  const runs = opts.runs ?? true;
  const sha = createHash("sha256").update(source).digest("hex");
  await k.route("**/api/pack-scripts", (r) => r.fulfill({ json: { on: true, env: "on", fetching: false, stale: false } }));
  await k.route(`**/api/packs/${ID}/trust`, (r) => r.fulfill({ json: { state: "unverified", hasScript: true, consent: runs ? "granted" : "none", scriptRuns: runs, scriptSha256: sha } }));
  // served only while it runs and only by its hash, as the server does
  await k.route(/\/api\/packs\/script-user\/fx\.js(\?|$)/, (r) =>
    runs && new URL(r.request().url()).searchParams.get("sha256") === sha ? r.fulfill({ body: source, headers: { "Content-Type": "text/javascript", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } }) : r.fulfill({ status: 404 })
  );
  await k.addInitScript(({ delay, keep }) => {
    const w = window as unknown as Timeline;
    w.__fx = [{ at: 0, state: "navigation" }];
    w.__drawn = 0;
    const mark = (state: string, reason?: string) => w.__fx.push({ at: performance.now(), state, reason });
    window.Worker = new Proxy(Worker, {
      construct(target, args) {
        const worker: Worker = Reflect.construct(target, args);
        if (args[1]?.name !== "pack-fx") return worker;
        mark("worker");
        // Delay only the test fixture's start message. The production startup watchdog is already counting.
        let first = true;
        worker.postMessage = new Proxy(worker.postMessage, {
          apply(post, receiver, args) {
            const send = () => Reflect.apply(post, receiver, args);
            if (args[0].type === "start" && delay) {
              setTimeout(send, delay);
              return;
            }
            if (args[0].type === "frame" && first) {
              mark("frame");
              first = false;
            }
            send();
          },
        });
        // added before the host's own listener, so it hears each answer first
        worker.addEventListener("message", (event) => {
          const { data } = event;
          if (data.type === "ready") mark("ready");
          if (data.type === "end") mark("fault", data.reason);
          if (data.type === "frame") w.__drawn++;
          if (data.over) mark("over");
          if (data.over && keep) Object.defineProperty(event, "data", { value: { ...data, over: false } });
        });
        const terminate = worker.terminate.bind(worker);
        worker.terminate = () => {
          mark("terminate");
          terminate();
        };
        return worker;
      },
    });
    w.__frames = [];
    const count = (t: number) => {
      w.__frames.push(t);
      requestAnimationFrame(count);
    };
    requestAnimationFrame(count);
    new MutationObserver((records) => {
      for (const r of records) {
        const el = r.target as Element;
        if (r.attributeName === "data-fx-ready") mark("host-ready");
        else if (el.hasAttribute("data-pack-script")) mark(el.getAttribute("data-pack-script") ?? "", el.getAttribute("data-fx-reason") ?? undefined);
      }
    }).observe(document, { subtree: true, attributes: true, childList: true, attributeFilter: ["data-pack-script", "data-fx-ready"] });
  }, { delay: opts.delay ?? 0, keep: opts.keep ?? false });
  await k.setViewportSize({ width: 1280, height: 720 });
  try {
    await k.goto(`${base}/?kiosk=1&profile=${light}`);
    await expect(k.locator(`[data-wp-tier][data-look="${ID}"]`).first()).toBeAttached({ timeout: 15_000 });
    await settled(k, manifest.kioskZoneSelector);
    return k;
  } catch (error) {
    await record(k, "startup");
    throw error;
  }
}

async function record(k: Page, name: string) {
  const timeline = await k.evaluate(() => {
    const { __fx, __frames } = window as unknown as Timeline;
    return { events: __fx, gaps: __frames?.slice(1).map((at, i) => [at, at - __frames[i]]) };
  }).catch(String);
  console.log(name, JSON.stringify(typeof timeline === "string" ? timeline : timeline.events));
  const file = test.info().outputPath(`${name}.json`);
  fs.writeFileSync(file, JSON.stringify(timeline));
  await test.info().attach(name, { contentType: "application/json", path: file });
  await k.close();
}

const state = (k: Page) => k.locator("[data-pack-script]").getAttribute("data-pack-script");
const canvas = (k: Page) => k.locator("canvas[data-pack-script-canvas]");
/** The animation frames the page drew in the last `ms`, as frames a second. */
const fps = (k: Page, ms: number) =>
  k.evaluate((span) => {
    const f = (window as unknown as { __frames: number[] }).__frames;
    const end = f[f.length - 1];
    return (f.filter((t) => t > end - span).length * 1000) / span;
  }, ms);

/** The longest time between two of the page's animation frames from `from` to `to` (page time, ms). */
const longestGap = (k: Page, from: number, to: number) =>
  k.evaluate(([a, b]) => {
    const f = (window as unknown as { __frames: number[] }).__frames.filter((t) => t >= a - 50 && t <= b);
    // Include both boundaries, so even an interval with no frames fails the responsiveness check.
    return Math.max(b - (f.at(-1) ?? a), f.slice(1).reduce((m, t, i) => Math.max(m, t - f[i]), Math.max(0, (f[0] ?? b) - a)));
  }, [from, to] as const);

/**
 * The demo keeps to its budget: it draws about the same each frame, so a demo that costs too much is over in most of them, while a
 * machine that is busy for a moment is late in a few. The watchdog can't tell the two apart (it ends any script after three late
 * frames in ten seconds, as it should), so the test keeps it out of the demo's run and reads the frames itself. Its own tests are
 * the adversarial script's below and gate.test.ts; that no frame of the demo is over a cap, on any machine, is demo.test.ts.
 */
async function withinBudget(k: Page) {
  const read = () =>
    k.evaluate(() => {
      const w = window as unknown as Timeline;
      return { drawn: w.__drawn, over: w.__fx.filter((e) => e.state === "over").length };
    });
  await expect.poll(async () => (await read()).drawn, { timeout: 10_000 }).toBeGreaterThan(30);
  const { drawn, over } = await read();
  expect(over / drawn, `${over} of ${drawn} frames over budget`).toBeLessThan(0.25);
}

/** Keep the first attempt and its timeline. */
async function withDemo(page: Page, base: string, name: string, check: (k: Page) => Promise<void>) {
  const k = await kiosk(page, base, script("demo"), { keep: true });
  try {
    await expect(canvas(k)).toHaveAttribute("data-fx-ready", "", { timeout: 10_000 });
    await check(k);
  } finally {
    await record(k, name);
  }
}

const events = (k: Page) => k.evaluate(() => (window as unknown as Timeline).__fx);

async function startup(k: Page) {
  // A plan is allowed to be running before the worker loads. Terminal before ready is a separate failure.
  await expect.poll(() => state(k), { timeout: 10_000 }).not.toBe("waiting");
  const outcome = async () => (await events(k)).find((e) => ["ready", "terminate", "stopped", "fallback"].includes(e.state));
  await expect.poll(outcome, { timeout: 10_000, message: "worker did not start" }).toBeDefined();
  return (await outcome())!;
}

test.describe("a pack's effect script", () => {
  test.setTimeout(90_000);

  test("draws at Full and Calm over the cards, click-through and hidden from assistive tech, and not at Off, under reduced motion or without the server's word", async ({ page, scratch }) => {
    await wear(scratch.base, scratch.dataDir, "full");
    await withDemo(page, scratch.base, "full", async (full) => {
      await expect(canvas(full)).toBeAttached({ timeout: 10_000 });
      expect(await state(full)).toBe("running");
      expect(await canvas(full).getAttribute("aria-hidden")).toBe("true");
      expect(await canvas(full).evaluate((c) => getComputedStyle(c).pointerEvents)).toBe("none");
      // it moves: two shots of the overlay a moment apart differ, and it stays running
      await full.waitForTimeout(1000);
      const a = await canvas(full).screenshot({ timeout: 5000 });
      await full.waitForTimeout(400);
      expect((await canvas(full).screenshot({ timeout: 5000 })).equals(a)).toBe(false);
      await full.waitForTimeout(1500);
      expect(await state(full)).toBe("running");
      expect(await fps(full, 1000)).toBeGreaterThan(45);
      await withinBudget(full);
      // a hidden page ends the worker; back in view, a new one starts
      await full.evaluate(() => {
        Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await expect(canvas(full)).toHaveCount(0);
      await full.evaluate(() => {
        Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await expect(canvas(full)).toBeAttached();
    });

    await wear(scratch.base, scratch.dataDir, "calm");
    await withDemo(page, scratch.base, "calm", async (calm) => {
      await expect(canvas(calm)).toBeAttached({ timeout: 10_000 });
      await withinBudget(calm);
    });

    await wear(scratch.base, scratch.dataDir, "off");
    const off = await kiosk(page, scratch.base, script("demo"));
    await off.waitForTimeout(1500);
    expect(await canvas(off).count()).toBe(0);
    expect(await state(off)).toBe("waiting");
    await off.close();

    await wear(scratch.base, scratch.dataDir, "full");
    const reduced = await kiosk(page, scratch.base, script("demo"), { reduce: true });
    const refused = await kiosk(page, scratch.base, script("demo"), { runs: false });
    await reduced.waitForTimeout(1500);
    expect(await canvas(reduced).count()).toBe(0);
    // the kiosk never asks: an unanswered unverified pack just keeps its declarative parts
    expect(await canvas(refused).count()).toBe(0);
    expect(await refused.getByTestId("script-consent").count()).toBe(0);
  });

  test("a top-level fault terminates before readiness", async ({ page, scratch }) => {
    await wear(scratch.base, scratch.dataDir, "full");
    const k = await kiosk(page, scratch.base, 'throw new Error("startup")');
    try {
      expect((await startup(k)).state).toBe("terminate");
      await expect.poll(() => state(k), { timeout: 2000 }).toBe("stopped");
      expect((await events(k)).map((e) => e.state)).not.toContain("ready");
      await expect(canvas(k)).toHaveCount(0);
    } finally {
      await record(k, "startup-fault");
    }
  });

  for (const [name, delay] of [["adversarial", 0], ["bomb", 0], ["adversarial", 3500]] as const) {
    test(`${name} ends within a second of readiness and reaches nothing (startup delay ${delay} ms)`, async ({ page, scratch }) => {
      const heard: string[] = [];
      const listener = http.createServer((req, res) => {
        heard.push(req.url ?? "");
        res.end();
      });
      listener.on("upgrade", (req, socket) => {
        heard.push(req.url ?? "");
        socket.destroy();
      });
      await new Promise<void>((done) => listener.listen(0, "127.0.0.1", done));
      const url = `http://127.0.0.1:${(listener.address() as AddressInfo).port}`;
      try {
        await wear(scratch.base, scratch.dataDir, "full");
        const k = await kiosk(page, scratch.base, script(name).replace("LISTENER", url), { delay });
        try {
          const first = await startup(k);
          expect(first.state, `${name} terminated before worker readiness`).toBe("ready");
          await expect.poll(() => state(k), { timeout: 2000 }).toMatch(/^(fallback|stopped)$/);
          const log = await events(k);
          expect(log.map((e) => e.state)).toEqual(expect.arrayContaining(["host-ready", "frame", "terminate"]));
          const ready = first.at;
          const terminal = log.find((e) => e.state === "fallback" || e.state === "stopped")!;
          const ended = terminal.at;
          expect(terminal.reason).toBeTruthy();
          expect(log.find((e) => e.state === "frame")!.at).toBeGreaterThanOrEqual(ready);
          expect(first.at - log.find((e) => e.state === "worker")!.at).toBeGreaterThanOrEqual(delay);
          expect(log.find((e) => e.state === "terminate")!.at - first.at).toBeLessThan(1000);
          // from the worker's first frame to the script's end (a fault before that is the test above)
          expect(ready, name).toBeDefined();
          expect(ended - ready, name).toBeLessThan(1000);
          expect(await canvas(k).count()).toBe(0);
          // the page's own frames never stalled while the script ran: its loop is the worker's, not the kiosk's
          await k.waitForTimeout(500);
          const gap = await longestGap(k, ready, ended + 200);
          expect(gap, name).toBeLessThan(100);
          // the page still answers, and its own cards are all there
          expect(await k.locator(`[data-wp-tier][data-look="${ID}"]`).count()).toBeGreaterThan(0);
        } finally {
          await record(k, name);
        }
        expect(heard).toEqual([]);
      } finally {
        listener.close();
      }
    });
  }
});
