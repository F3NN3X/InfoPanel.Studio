// @vitest-environment happy-dom
// A fold starts closed, opens on click, and stays as left for the session (so selecting another block does not close it).
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { Fold } from "@/components/studio/inspector/fold";
import { setMoreOpen } from "@/components/studio/inspector/more-rows";

const KEY = "test:fold";
afterEach(() => setMoreOpen(KEY, false));

describe("Fold", () => {
  it("starts closed, with its rows out of the page and its summary shown", () => {
    render(<Fold storeKey={KEY} title="Style" summary="Weight and case"><button type="button">Weight</button></Fold>);
    expect(screen.getByRole("button", { name: /Style/ }).getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("button", { name: "Weight" })).toBeNull();
    expect(screen.getByText("Weight and case")).toBeTruthy();
  });

  it("opens and closes on click", async () => {
    const user = userEvent.setup();
    render(<Fold storeKey={KEY} title="Style"><button type="button">Weight</button></Fold>);
    await user.click(screen.getByRole("button", { name: "Style" }));
    expect(screen.getByRole("button", { name: "Weight" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Style" }));
    expect(screen.queryByRole("button", { name: "Weight" })).toBeNull();
  });

  it("stays open when it is shown again, and forceOpen shows it without remembering", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<Fold storeKey={KEY} title="Style"><button type="button">Weight</button></Fold>);
    await user.click(screen.getByRole("button", { name: "Style" }));
    unmount();
    render(<Fold storeKey={KEY} title="Style"><button type="button">Weight</button></Fold>);
    expect(screen.getByRole("button", { name: "Weight" })).toBeTruthy();
    setMoreOpen(KEY, false);
    render(<Fold storeKey="test:other" title="Layout" forceOpen><button type="button">Spans</button></Fold>);
    expect(screen.getByRole("button", { name: "Spans" })).toBeTruthy();
  });
});
