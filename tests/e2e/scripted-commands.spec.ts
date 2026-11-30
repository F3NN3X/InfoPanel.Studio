import path from "node:path";
import { expect, test, watchErrors } from "./fixtures";

// A widget package over the real server and worker (tests/fixtures/scripted/commands, loaded unpacked): it asks its connector
// once, in its first update, before its page listens, and must get the answer without asking again. In a zone larger than the
// design size it reads its zoom and its size on the screen from ctx.

const FOLDER = path.resolve("tests", "fixtures", "scripted", "commands");
const ID = "plugin.test.first-commands";

test("A package widget's first command is answered, and its ctx knows the zoom", async ({ page, scratch }) => {
  const { errors } = watchErrors(page);
  const loaded = await fetch(`${scratch.base}/api/packages/unpacked`, { method: "POST", headers: { "Content-Type": "application/json", "X-Dashboard-Package": "1" }, body: JSON.stringify({ path: FOLDER }) });
  expect(loaded.ok, await loaded.clone().text()).toBe(true);
  const config = await (await fetch(`${scratch.base}/api/config`)).json();
  const screen = {
    ...config.profiles[0],
    id: "cmds",
    name: "Commands",
    width: 1600,
    height: 900,
    cols: 12,
    rows: 12,
    fit: "fill",
    pages: [{ id: "main", name: "Main", placements: [{ id: "z1", module: ID, colStart: 1, rowStart: 1, colSpan: 12, rowSpan: 12, visible: true }] }],
  };
  const put = await fetch(`${scratch.base}/api/config`, { method: "POST", headers: { "Content-Type": "application/json", "x-dashboard-config": "1" }, body: JSON.stringify({ ...config, profiles: [screen, ...config.profiles] }) });
  expect(put.ok).toBe(true);

  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto(`${scratch.base}/?profile=cmds`);
  const view = page.locator("[data-first-commands]");
  // asked once, answered once: no second ask, and well inside the 10 s a dropped ask used to wait for
  await expect(view).toHaveAttribute("data-first-commands", "Oslo 1", { timeout: 8000 });

  const zoom = Number(await view.getAttribute("data-zoom"));
  const [sw, sh] = (await view.getAttribute("data-screen"))!.split("x").map(Number);
  const [w, h] = (await view.getAttribute("data-box"))!.split("x").map(Number);
  expect(zoom, "a zone this large is zoomed").toBeGreaterThan(1);
  expect(Math.abs(sw - w * zoom)).toBeLessThanOrEqual(zoom + 1);
  expect(Math.abs(sh - h * zoom)).toBeLessThanOrEqual(zoom + 1);
  expect(errors).toEqual([]);
});
