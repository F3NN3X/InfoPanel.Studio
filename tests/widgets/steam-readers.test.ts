import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { moduleReads, modules } from "@/modules";
import type { ModuleSettings, SensorMap } from "@/modules/types";
import { renderModule } from "@/widgets/test-render";

/** The server's list of the widgets that keep its Steam poller running (ips-server steam/mod.rs `READERS`). */
const serverReaders = (): string[] => {
  const rust = readFileSync("src-tauri/crates/ips-server/src/steam/mod.rs", "utf8");
  const list = rust.match(/pub const READERS: &\[&str\] =\s*&\[([^\]]*)\]/)?.[1] ?? "";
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
    expect(readers.map((m) => m.id).sort()).toEqual(serverReaders());
    for (const m of readers) expect(moduleReads(m).some((p) => p.startsWith("plugins.")), m.id).toBe(true);
  });

  it.each(["SteamProfile", "SteamGame", "Achievements"])("%s prefers the server's readings and falls back to the plugin's", (id) => {
    const native = text(id, { ...both("plugins.InfoPanel.SteamAPI.", "Plugin"), ...both("steam.", "Native") });
    expect(native).toContain("Native");
    expect(native).not.toContain("Plugin");
    expect(text(id, both("plugins.InfoPanel.SteamAPI.", "Plugin"))).toContain("Plugin");
  });
});
