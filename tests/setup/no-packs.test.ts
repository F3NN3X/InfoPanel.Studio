// Node tests have no server: dom-setup.ts answers for the stores of packs, or a config that names one would have the app ask for it for ever.
import { expect, it } from "vitest";
import { registerPackageThemes } from "@/looks/package-themes";
import { isUnreadLook } from "@/looks/unread-looks";
import { registerUserPacks } from "@/looks/user-packs";

it("a pack or theme package named where no server is stubbed is gone, not asked for again", async () => {
  const ids = ["no-such-pack", "theme.nobody.nothing"];
  expect([await registerUserPacks([ids[0]]), await registerPackageThemes([ids[1]])]).toEqual([[], []]);
  expect(ids.map(isUnreadLook)).toEqual([false, false]);
});
