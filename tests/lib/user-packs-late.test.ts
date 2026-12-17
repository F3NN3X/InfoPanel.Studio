// A config that names a pack or a theme package whose code hasn't come yet (`withUserPacks`): the page is drawn without it, and its colors
// aren't known until the code has loaded and taken over, so nothing is saved from the built-in ones.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withUserPacks } from "@/lib/layout";
import { coloursUnknown } from "@/lib/theme";

const { code, register } = vi.hoisted(() => {
  let come = () => {};
  const here = new Promise<void>((done) => (come = done));
  return { code: { here, come: () => come() }, register: vi.fn() };
});
vi.mock("@/looks/package-themes", async () => {
  await code.here;
  return { registerPackageThemes: register };
});
vi.mock("@/looks/user-packs", () => {
  throw new Error("the chunk did not load");
});

const wearing = (lookId: string) => ({ widgetTheme: { values: { lookId } } });

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("a Look whose code is late", () => {
  it("has no known colors from before its code is asked for until that takes over", async () => {
    const worn = wearing("theme.example.late");
    let drawn = false;
    const read = withUserPacks(worn).then(() => (drawn = true));
    expect(coloursUnknown(worn)).toBe(true);
    await vi.advanceTimersByTimeAsync(15_000);
    await read;
    expect([drawn, register.mock.calls.length, coloursUnknown(worn)]).toEqual([true, 0, true]);

    const then: boolean[] = [];
    register.mockImplementation(async () => void then.push(coloursUnknown(worn)));
    code.come();
    await vi.waitFor(() => expect(register).toHaveBeenCalledWith(["theme.example.late"]));
    expect(then, "the registration finds it marked, and marks it itself").toEqual([true]);
    await vi.waitFor(() => expect(coloursUnknown(worn)).toBe(false));
  });

  it("has none while its code can't be loaded", async () => {
    const worn = wearing("late-pack");
    await expect(withUserPacks(worn)).rejects.toThrow();
    expect(coloursUnknown(worn)).toBe(true);
  });
});
