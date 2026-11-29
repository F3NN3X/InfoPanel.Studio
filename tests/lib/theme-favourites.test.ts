import { describe, expect, it } from "vitest";
import { appliedThemeId, FAVOURITES_MAX, parseFavourites, toggleFavourite } from "@/lib/theme-favourites";

describe("theme favourites", () => {
  it("reads the server's array or localStorage's JSON, keeping each id once, in order, and nothing that is not an id", () => {
    expect(parseFavourites(["cyberspec", "t1", "cyberspec", "", 3, null])).toEqual(["cyberspec", "t1"]);
    expect(parseFavourites('["a","b"]')).toEqual(["a", "b"]);
    for (const bad of [null, undefined, "", "not json", "{}", 5, { a: 1 }]) expect(parseFavourites(bad)).toEqual([]);
    expect(parseFavourites(["x".repeat(201), "ok"])).toEqual(["ok"]);
  });

  it("caps the list at 50", () => {
    const many = Array.from({ length: 80 }, (_, i) => `t${i}`);
    expect(parseFavourites(many)).toHaveLength(FAVOURITES_MAX);
    const full = many.slice(0, FAVOURITES_MAX);
    expect(toggleFavourite(full, "extra")).toEqual(full);
    expect(toggleFavourite(full, "t3")).toHaveLength(FAVOURITES_MAX - 1);
  });

  it("adds at the end and takes out, without touching the list it was given", () => {
    const list = ["a", "b"];
    expect(toggleFavourite(list, "c")).toEqual(["a", "b", "c"]);
    expect(toggleFavourite(list, "a")).toEqual(["b"]);
    expect(list).toEqual(["a", "b"]);
  });

  it("names the applied theme: the snapshot when it is a saved theme here, else the Look", () => {
    expect(appliedThemeId("mine", ["mine"], "classic")).toBe("mine");
    expect(appliedThemeId("builtin:tpl-x", ["mine"], "classic")).toBe("classic");
    expect(appliedThemeId(undefined, ["mine"], "hud")).toBe("hud");
  });
});
