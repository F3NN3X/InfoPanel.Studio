// @vitest-environment happy-dom
// The rule editor keeps Timing, Also do and Override defaults closed behind a one-line summary, and every control inside stays
// reachable; the Enabled toggle is only the editor's when it stands alone (narrow).
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AlertRuleEditor } from "@/components/studio/alerts-rule-editor";
import { addRule } from "@/components/studio/alerts-model";
import { setMoreOpen, moreKey } from "@/components/studio/inspector/more-rows";
import { blankSensorRule } from "@/lib/alert-presets";
import { defaultConfig } from "@/lib/layout";

vi.stubGlobal("EventSource", class { addEventListener() {} close() {} onerror = null; onmessage = null; });

afterEach(() => {
  cleanup();
  for (const id of ["timing", "also-do", "override"]) setMoreOpen(moreKey("alerts", id), false);
});

const rule = { ...blankSensorRule(), id: "alert-a", name: "GPU hot", cooldownSeconds: 0, outputs: { display: { style: "toast" as const } }, source: { kind: "sensor" as const, conditions: [{ key: "gpu.temp", op: ">" as const, value: 80 }], forSeconds: 0 } };

function mount(onBack?: () => void) {
  const config = addRule(defaultConfig(), rule);
  render(
    <AlertRuleEditor
      rule={rule}
      config={config}
      setConfig={vi.fn()}
      active={[]}
      points={[]}
      current={{ profile: config.profiles[0].id, page: config.profiles[0].pages[0].id }}
      pushPending={false}
      onBack={onBack}
      onOpenSources={() => {}}
    />
  );
}

const open = async (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${name}`) }));
  });

describe("the rule editor's folds", () => {
  it("starts with Timing, Also do and Override defaults closed, each with its summary", () => {
    mount();
    for (const name of ["Timing", "Also do", "Override defaults"]) expect(screen.getByRole("button", { name: new RegExp(`^${name}`) }).getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByText("Fires at once, no wait to fire again")).toBeTruthy();
    expect(screen.getByText("No page switch, no highlight")).toBeTruthy();
    expect(screen.getByText("Same as the defaults")).toBeTruthy();
    expect(screen.queryByLabelText("Cooldown seconds")).toBeNull();
  });

  it("keeps the screens row out of the fold and finds every other control inside", async () => {
    mount();
    expect(screen.getByLabelText("All screens")).toBeTruthy();
    expect(screen.queryByLabelText("Switch to page")).toBeNull();
    await open("Timing");
    expect(screen.getByLabelText("Cooldown seconds")).toBeTruthy();
    expect(screen.getByLabelText("For seconds")).toBeTruthy();
    expect(screen.getByLabelText("Clears below")).toBeTruthy();
    await open("Also do");
    expect(screen.getByLabelText("Switch to page")).toBeTruthy();
    expect(screen.getByLabelText("Highlight widget")).toBeTruthy();
    await open("Override defaults");
    expect(screen.getByRole("radiogroup", { name: "Position" })).toBeTruthy();
    expect(screen.getByLabelText("Display seconds")).toBeTruthy();
  });
});

describe("the editor's Enabled toggle", () => {
  it("is the row's alone beside the list", () => {
    mount();
    expect(screen.queryByRole("switch", { name: "Enabled" })).toBeNull();
  });

  it("shows on its own when there is no list beside it", () => {
    mount(() => {});
    expect(screen.getByRole("switch", { name: "Enabled" })).toBeTruthy();
  });
});
