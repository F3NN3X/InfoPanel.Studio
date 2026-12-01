// @vitest-environment happy-dom
// The left panel after D3: Layers is the body, Add widget opens the picker as a popover that a press outside closes, and
// "/" opens it from anywhere.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { LeftPanelFrame, takeSearchRequest, type LeftTab } from "@/components/studio/design-left-panel";

afterEach(cleanup);

/** A picker whose search renders a moment after it opens (its list loading). */
function Late() {
  const [ready, setReady] = useState(false);
  useEffect(() => void setTimeout(() => setReady(true), 30), []);
  return ready ? <input type="search" aria-label="Search widgets" /> : <p>Loading</p>;
}

function Host({ start = "layers" as LeftTab }) {
  const [tab, setTab] = useState<LeftTab>(start);
  return (
    <LeftPanelFrame tab={tab} onTab={setTab} width={280} add={<div data-testid="picker">picker</div>}>
      <section aria-label="Layers" />
    </LeftPanelFrame>
  );
}

describe("LeftPanelFrame", () => {
  it("opens on Layers with no tabs, and the picker closed", () => {
    render(<Host />);
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(screen.queryByTestId("picker")).toBeNull();
    expect(screen.getByRole("button", { name: "Add widget" }).getAttribute("aria-expanded")).toBe("false");
  });

  it("Add widget toggles the picker and asks for its search", () => {
    render(<Host />);
    fireEvent.click(screen.getByRole("button", { name: "Add widget" }));
    expect(screen.getByTestId("picker")).toBeTruthy();
    expect(takeSearchRequest()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Add widget", expanded: true }));
    expect(screen.queryByTestId("picker")).toBeNull();
  });

  it("closes on a press outside but not inside, closes with Close and with Esc, and '/' opens it", () => {
    render(<Host start="add" />);
    fireEvent.pointerDown(screen.getByTestId("picker"));
    expect(screen.getByTestId("picker")).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByTestId("picker")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add widget" }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByTestId("picker")).toBeNull();
    fireEvent.keyDown(window, { key: "/" });
    expect(screen.getByTestId("picker")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("picker")).toBeNull();
  });

  it("focuses the picker's search once it renders, however it opened", async () => {
    render(
      <LeftPanelFrame tab="add" onTab={() => {}} width={280} add={<Late />}>
        <section aria-label="Layers" />
      </LeftPanelFrame>
    );
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("searchbox", { name: "Search widgets" })));
  });
});
