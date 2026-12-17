import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import type { QuickJSWASMModule } from "quickjs-emscripten-core";
import { checkCommands } from "@/looks/pack-script/commands";
import { createGuest, loadQuickJS } from "@/looks/pack-script/guest";
import { CARDS_MAX, SCRIPT_FPS, type Signals } from "@/looks/pack-script/limits";

// The demo script (tests/fixtures/packs/script/demo.js) in the real guest: what each frame asks for and works, whatever the machine. The guest's clock
// counts how often it is read, and the runtime reads it every so many steps, so a frame that computes too long is interrupted here too. pack-script.spec.ts runs it on a real page, where only most of its frames can be asked to be in time.

const DEMO = readFileSync("tests/fixtures/packs/script/demo.js", "utf8");
const SECONDS = 12;
const TEXTS = 3;
/** What one card asks for at most: the scan line, each text it lights, and six particles. */
const PER_CARD = 1 + TEXTS + 6;
let quickjs: QuickJSWASMModule;
beforeAll(async () => {
  quickjs = await loadQuickJS();
});

const card = (n: number) => ({ x: (n % 8) * 200, y: Math.floor(n / 8) * 130, w: 180, h: 120, value: (n % 10) / 10, state: (["ok", "warn", "crit"] as const)[n % 3], texts: Array.from({ length: TEXTS }, (_, k) => ({ x: (n % 8) * 200 + 8, y: Math.floor(n / 8) * 130 + 10 + k * 30, w: 90, h: 20, n: 4 })) });

describe("the demo script", () => {
  it.each(["full", "calm"] as const)("asks for the same small amount in every frame at %s, on a screen of as many cards as a script sees", (level) => {
    const signals: Signals = { level, width: 1600, height: 1040, cards: Array.from({ length: CARDS_MAX }, (_, n) => card(n)) };
    let reads = 0;
    const guest = createGuest(quickjs, DEMO, { seed: 1, level, clock: () => ++reads });
    if ("fault" in guest) throw new Error(guest.fault);
    for (let n = 0; n < SECONDS * SCRIPT_FPS[level]; n++) {
      const frame = guest.frame((n * 1000) / SCRIPT_FPS[level], n === 0 ? signals : undefined);
      const checked = checkCommands(frame.commands, { palette: 10, cards: signals.cards });
      expect({ n, fault: frame.fault, interrupted: frame.interrupted, capped: frame.capped || checked.capped, refused: checked.refused }).toEqual({ n, fault: undefined, interrupted: false, capped: false, refused: 0 });
      expect(checked.commands.length, `frame ${n}`).toBeGreaterThanOrEqual(CARDS_MAX);
      expect(checked.cost, `frame ${n}`).toBeLessThanOrEqual(CARDS_MAX * PER_CARD);
    }
    guest.dispose();
  });
});
