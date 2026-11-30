// @vitest-environment happy-dom
// The Block tab: Basics show, Style, Layout and Shows when stay closed until opened, the root card also has Details and Sizes,
// and Duplicate and Delete are not in the block header (the layer menu and keys have them).
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { addBlock, newRecipe } from "@/components/widgets-page/builder-model";
import { BlockTab } from "@/components/widgets-page/block-tab";
import { setMoreOpen } from "@/components/studio/inspector/more-rows";

const FOLDS = ["block:style", "block:layout", "block:shows", "block:details", "block:sizes"];
afterEach(() => {
  cleanup();
  for (const k of FOLDS) setMoreOpen(k, false);
});

const base = newRecipe("Test", new Set());
const tab = (path: number[], recipe = path.length ? addBlock(base, [], "value", "libre.cpu_total").recipe : base) =>
  render(<BlockTab recipe={recipe} path={path} onChange={vi.fn()} data={{}} devices={{}} onOpenSources={vi.fn()} onImage={vi.fn()} nextVersion="1.0.1" />);

describe("BlockTab folds", () => {
  it("keeps Style, Layout and Shows when closed on a block, with Name in Layers in view", () => {
    tab([0]);
    expect(screen.getByLabelText("Name in Layers")).toBeTruthy();
    for (const name of ["Style", "Layout", "Shows when"]) expect(screen.getByRole("button", { name }).getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("switch", { name: "Shows on a reading" })).toBeNull();
  });

  it("opens a fold on click and shows its rows", async () => {
    const user = userEvent.setup();
    tab([0]);
    await user.click(screen.getByRole("button", { name: "Shows when" }));
    expect(screen.getByRole("switch", { name: "Shows on a reading" })).toBeTruthy();
  });

  it("gives the root card Details and Sizes as closed folds, and no Shows when", async () => {
    const user = userEvent.setup();
    tab([]);
    expect(screen.queryByRole("button", { name: "Shows when" })).toBeNull();
    expect(screen.queryByLabelText("Description")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Details" }));
    expect(screen.getByLabelText("Description")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Sizes" }));
    expect(screen.getByLabelText("Smallest columns")).toBeTruthy();
  });

  it("has no Duplicate or Delete in the block header", () => {
    tab([0]);
    expect(screen.queryByRole("button", { name: /Duplicate block/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete block" })).toBeNull();
  });
});
