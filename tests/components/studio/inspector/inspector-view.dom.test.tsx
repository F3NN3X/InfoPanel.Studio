// @vitest-environment happy-dom
// The widget inspector's chrome after declutter D3 (through a panel widget's inspector, which shares it): the tab row ends in a
// search icon that expands into the field, Advanced sits under Style only, the tabs carry a changed dot and no count pill, and
// a row's dot resets its setting.
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { ItemInspector } from "@/components/studio/item-inspector";
import type { Placement } from "@/lib/layout";
import type { Widget } from "@/lib/panel-model";

afterEach(cleanup);

const stat = { id: "w", kind: "stat", visible: true, label: "CPU", color: "#f37986", follow: { colors: false } } as Widget;
const panel = (widget: Widget): Placement => ({
  id: "p", module: "Panel", colStart: 1, rowStart: 1, colSpan: 2, rowSpan: 2, visible: true,
  panel: { id: "p", title: "Rig", titleVisible: true, visible: true, background: "panel", layout: "stack", widgets: [widget] },
});

function Host() {
  const [zone, setZone] = useState(panel(stat));
  const [query, setQuery] = useState("");
  return (
    <ItemInspector
      zone={zone}
      widget={zone.panel!.widgets[0]}
      appearance={{ profile: { values: { accent: "#00ff00" } }, profileName: "Desk" }}
      header={null}
      bound={null}
      update={(fn) => setZone(fn)}
      onChangeKind={() => {}}
      onOpenExplorer={() => {}}
      onEditLock={() => {}}
      query={query}
      onQuery={setQuery}
      identity={{ icon: null, name: "CPU", meta: () => "Panel item", hidden: false, onToggleVisible: () => {} }}
    />
  );
}

describe("the inspector's tab row", () => {
  it("ends in a search icon that expands into the field, and goes back on Esc", () => {
    render(<Host />);
    expect(screen.queryByRole("textbox", { name: "Search settings" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Search settings" }));
    const field = screen.getByRole("textbox", { name: "Search settings" });
    expect(document.activeElement).toBe(field);
    expect(screen.queryByRole("tablist")).toBeNull();
    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.queryByRole("textbox", { name: "Search settings" })).toBeNull();
    expect(screen.getByRole("tablist")).toBeTruthy();
  });

  it("keeps a search in progress open and lists matches from every tab", () => {
    render(<Host />);
    fireEvent.click(screen.getByRole("button", { name: "Search settings" }));
    const field = screen.getByRole("textbox", { name: "Search settings" });
    fireEvent.change(field, { target: { value: "color" } });
    expect(screen.getByText(/matching settings?/)).toBeTruthy();
    fireEvent.change(field, { target: { value: "" } });
    fireEvent.blur(field);
    expect(screen.getByRole("tablist")).toBeTruthy();
  });
});

describe("Advanced and the changed dots", () => {
  it("shows Advanced under Style only", () => {
    render(<Host />);
    // the tab chosen last is remembered across tests: start on Content
    fireEvent.click(screen.getByRole("tab", { name: /Content/ }));
    expect(screen.queryByRole("button", { name: /^Advanced/ })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: /Style/ }));
    expect(screen.getByRole("button", { name: /^Advanced/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /Data/ }));
    expect(screen.queryByRole("button", { name: /^Advanced/ })).toBeNull();
  });

  it("puts a dot on the tab that holds a change, not a count, and a dot on the section instead of the N changed text", () => {
    render(<Host />);
    const style = screen.getByRole("tab", { name: /Style/ });
    expect(within(style).getByRole("img", { name: /changed/ })).toBeTruthy();
    fireEvent.click(style);
    expect(screen.getByRole("button", { name: "Changed here" })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\d+ changed/);
    // the per-section reset stays
    fireEvent.click(screen.getByRole("button", { name: /^Reset Color/ }));
    expect(screen.queryByRole("button", { name: /^Reset Color/ })).toBeNull();
  });
});
