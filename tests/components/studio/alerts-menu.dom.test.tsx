// @vitest-environment happy-dom
// The Alerts bar's ⋯ menu holds Alerts on, Mute for 1 h and Defaults…; the rules list's preset list is gone and a row's
// Duplicate and Delete live in its own ⋯ menu.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AlertRules } from "@/components/studio/alerts-rules";
import { AlertsMenu } from "@/components/studio/alerts-menu";
import { addRule, alertsOf } from "@/components/studio/alerts-model";
import { blankSensorRule } from "@/lib/alert-presets";
import { defaultConfig } from "@/lib/layout";

vi.stubGlobal("EventSource", class { addEventListener() {} close() {} onerror = null; onmessage = null; });

afterEach(cleanup);

const click = async (el: HTMLElement) =>
  act(async () => {
    fireEvent.click(el);
  });

function menu(over: Partial<Parameters<typeof AlertsMenu>[0]> = {}) {
  const p = { enabled: true, onEnabled: vi.fn(), muted: false, canMute: true, onMute: vi.fn(), onDefaults: vi.fn(), ...over };
  render(<AlertsMenu {...p} />);
  return p;
}

describe("the Alerts bar menu", () => {
  it("turns alerts off and mutes for an hour from check items that show their state", async () => {
    const p = menu({ muted: true });
    await click(screen.getByRole("button", { name: "Alert options" }));
    expect(screen.getByRole("menuitemcheckbox", { name: "Alerts on" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("menuitemcheckbox", { name: "Mute for 1 h" }).getAttribute("aria-checked")).toBe("true");
    await click(screen.getByRole("menuitemcheckbox", { name: "Alerts on" }));
    expect(p.onEnabled).toHaveBeenCalledWith(false);
  });

  it("unmutes from the same item and opens Defaults…", async () => {
    const p = menu({ muted: true });
    await click(screen.getByRole("button", { name: "Alert options" }));
    await click(screen.getByRole("menuitemcheckbox", { name: "Mute for 1 h" }));
    expect(p.onMute).toHaveBeenCalledWith(false);
    await click(screen.getByRole("button", { name: "Alert options" }));
    await click(screen.getByRole("menuitem", { name: "Defaults…" }));
    expect(p.onDefaults).toHaveBeenCalled();
  });

  it("can't mute while the server is unreachable", async () => {
    const p = menu({ canMute: false });
    await click(screen.getByRole("button", { name: "Alert options" }));
    await click(screen.getByRole("menuitemcheckbox", { name: "Mute for 1 h" }));
    expect(p.onMute).not.toHaveBeenCalled();
  });
});

describe("the rules list", () => {
  function list() {
    const rule = { ...blankSensorRule(), id: "alert-a", name: "GPU hot" };
    const config = addRule(defaultConfig(), rule);
    let after = config;
    const setConfig = vi.fn((action: unknown) => {
      after = (action as (c: typeof config) => typeof config)(after);
    });
    render(
      <AlertRules
        config={config}
        setConfig={setConfig}
        active={[]}
        history={[]}
        points={[]}
        current={{ profile: config.profiles[0].id, page: config.profiles[0].pages[0].id }}
        pushPending={false}
        editingId={null}
        onEdit={() => {}}
        onOpenSources={() => {}}
      />
    );
    return { after: () => after };
  }

  it("has no permanent preset list and no fired line before a rule has fired", () => {
    list();
    expect(screen.queryByRole("region", { name: "Start from a preset" })).toBeNull();
    expect(screen.queryByText("Never fired")).toBeNull();
  });

  it("duplicates from the row's menu", async () => {
    const { after } = list();
    await click(screen.getByRole("button", { name: "GPU hot actions" }));
    await click(screen.getByRole("menuitem", { name: "Duplicate" }));
    expect(alertsOf(after()).rules).toHaveLength(2);
  });

  it("asks before deleting from the row's menu", async () => {
    const { after } = list();
    await click(screen.getByRole("button", { name: "GPU hot actions" }));
    await click(screen.getByRole("menuitem", { name: "Delete…" }));
    expect(alertsOf(after()).rules).toHaveLength(1);
    await click(screen.getByRole("button", { name: "Delete" }));
    expect(alertsOf(after()).rules).toHaveLength(0);
  });
});
