import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { moduleReads, modules } from "@/modules";
import type { ModuleSettings, SensorMap } from "@/modules/types";
import { renderModule } from "@/widgets/test-render";

/** One of the server's lists of the widgets that keep its Steam poller running (ips-server steam/mod.rs `READERS`, `ISLAND_READERS`). */
const serverList = (name: string): string[] => {
  const rust = readFileSync("src-tauri/crates/ips-server/src/steam/mod.rs", "utf8");
  const list = rust.match(new RegExp(String.raw`pub const ${name}: &\[&str\] =\s*&\[([^\]]*)\]`))?.[1] ?? "";
  return [...list.matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
};

const text = (id: string, sensors: SensorMap, settings: ModuleSettings = {}) =>
  renderModule(modules.find((m) => m.id === id)!, settings, sensors).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

const both = (prefix: string, name: string): SensorMap => ({
  [`${prefix}SteamAPI-Profile.player-name`]: { text: name, unit: "" },
  [`${prefix}SteamAPI-Profile.online-status`]: { text: "Online", unit: "" },
  [`${prefix}SteamAPI-Profile.steam-level`]: { value: 42, unit: "" },
  [`${prefix}SteamAPI-Session.current-game`]: { text: `${name}'s game`, unit: "" },
  [`${prefix}SteamAPI-Achievements.achievements-unlocked`]: { value: 2, unit: "" },
  [`${prefix}SteamAPI-Achievements.achievements-total`]: { value: 4, unit: "" },
  [`${prefix}SteamAPI-Achievements.latest-achievement`]: { text: `${name} win`, unit: "" },
});

describe("the Steam widgets", () => {
  it("are the server's list of Steam readers, and each streams both the server's steam. and the plugin's keys", () => {
    const readers = modules.filter((m) => moduleReads(m).some((p) => p.startsWith("steam.")));
    expect(readers.map((m) => m.id).sort()).toEqual(serverList("READERS"));
    for (const m of readers) expect(moduleReads(m).some((p) => p.startsWith("plugins.")), m.id).toBe(true);
  });

  it("whose island source reads Steam beyond the widget are the server's island readers", () => {
    const island = modules.filter((m) => m.island?.from === "data" && (m.island.reads ?? []).some((p) => p.startsWith("steam.")) && !moduleReads(m).some((p) => p.startsWith("steam.")));
    expect(island.map((m) => m.id).sort()).toEqual(serverList("ISLAND_READERS"));
  });

  it.each(["SteamProfile", "SteamGame", "Achievements"])("%s prefers the server's readings and falls back to the plugin's", (id) => {
    const status = (s: string): SensorMap => ({ "steam.status": { text: s, unit: "" } });
    const native = text(id, { ...both("plugins.InfoPanel.SteamAPI.", "Plugin"), ...both("steam.", "Native"), ...status("ok") });
    expect(native).toContain("Native");
    expect(native).not.toContain("Plugin");
    expect(text(id, both("plugins.InfoPanel.SteamAPI.", "Plugin"))).toContain("Plugin");
    // a refused key: what the server still holds is not shown, the plugin's is
    const refused = text(id, { ...both("plugins.InfoPanel.SteamAPI.", "Plugin"), ...both("steam.", "Native"), ...status("error") });
    expect(refused).toContain("Plugin");
    expect(refused).not.toContain("Native");
  });
});
