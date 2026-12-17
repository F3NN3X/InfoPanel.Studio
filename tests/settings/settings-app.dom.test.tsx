// @vitest-environment happy-dom
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Settings, SettingsRecovery, Status, UpdateState } from "@/settings/types";

const settingsDefaults: Settings = {
  listen: "local",
  port: 3922,
  allowedHosts: [],
  allowRemoteEdit: false,
  autoRestart: true,
  startAtLogin: true,
  openStudioOnLaunch: true,
  startServer: true,
  closeToTray: true,
  rememberBounds: true,
  zoom: 100,
  studioRefresh: "idle",
  releaseHiddenStudio: "after10m",
  reduceUnfocusedAnimation: true,
  openStudioIn: "appWindow",
  checkForUpdates: true,
  updateChannel: "stable",
  autoDownload: false,
  agents: { enabled: false },
  experimentalTouch: false,
  debug: false,
};

const running: Status = {
  state: "running",
  owned: true,
  host: "127.0.0.1",
  port: 3922,
  origin: "http://127.0.0.1:3922",
  studioUrl: "http://127.0.0.1:3922/?studio=1",
  kioskUrl: "http://127.0.0.1:3922/?kiosk=1",
  message: null,
  foreignVersion: null,
  appVersion: "1.2.0",
  debug: false,
  pid: 10,
  startedAt: Date.now(),
  runningConfig: { listen: "local", port: 3922, debug: false, allowedHosts: [], allowRemoteEdit: false },
  errorCode: null,
  failedAt: null,
  suggestedPort: null,
};
const idle: UpdateState = { state: "current", currentVersion: "1.2.0" };
let updateNow: UpdateState = idle;
/** What settings_recovery answers: null while settings.json was fine. */
let recoveryNow: SettingsRecovery | null = null;
let setupFails = false;
let setupAnswer = "pending";

/** The saved settings the fake backend holds; set_setting changes them like the real one. */
let saved: Settings;
const invoke = vi.fn(async (command: string, args?: Record<string, unknown>): Promise<unknown> => {
  switch (command) {
    case "get_settings":
      return saved;
    case "settings_recovery":
      return recoveryNow;
    case "reset_settings":
      recoveryNow = null;
      saved = { ...settingsDefaults };
      return saved;
    case "reveal_path":
      return undefined;
    case "server_status":
      return running;
    case "update_state":
      return updateNow;
    case "check_for_update":
    case "download_update":
    case "cancel_update":
      return updateNow;
    case "install_update":
      return undefined;
    case "run_setup":
      if (setupFails) throw new Error("The studio server isn't running.");
      return { id: "f".repeat(32), kind: "native", expiresAt: Date.now() + 120_000 };
    case "setup_state":
      return setupAnswer;
    case "list_local_addresses":
      return ["192.168.1.20"];
    case "get_diagnostics":
      return { debug: false, samples: 0, latestTime: null, series: [], logsDir: "C:\\logs", sampleEverySecs: 30, status: running };
    case "default_browser_kind":
      return "other";
    case "server_stats":
      return { clients: 2, rssBytes: 83_000_000, uptimeMs: 3_600_000 };
    case "set_setting": {
      const { key, value } = args as { key: keyof Settings; value: never };
      saved = { ...saved, [key]: value };
      const rc = running.runningConfig!;
      return { ok: true, restartRequired: saved.port !== rc.port, settings: saved };
    }
    default:
      throw new Error(`unexpected command ${command}`);
  }
});

vi.mock("@tauri-apps/api/core", () => ({ invoke: (c: string, a?: Record<string, unknown>) => invoke(c, a) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    isMaximized: async () => false,
    onResized: async () => () => {},
    minimize: vi.fn(),
    toggleMaximize: vi.fn(),
    close: vi.fn(),
  }),
}));

const { SettingsApp } = await import("@/settings/app");
const { AUTO_DOWNLOAD_HINT } = await import("@/settings/model/cards");

const setCalls = () => invoke.mock.calls.filter(([c]) => c === "set_setting").map(([, a]) => a);

async function openServerPage() {
  const user = userEvent.setup({ delay: null });
  render(<SettingsApp />);
  await user.click(await screen.findByRole("button", { name: "Server" }));
  return { user, port: await screen.findByRole("textbox", { name: "Port" }) };
}

describe("the settings window", () => {
  beforeEach(() => {
    saved = { ...settingsDefaults };
    updateNow = idle;
    recoveryNow = null;
    setupFails = false;
    setupAnswer = "pending";
    invoke.mockClear();
    // The window reads the dashboard config over HTTP; with no server a fetch fails as a TypeError, without a real connection to :3000.
    vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))));
  });

  afterEach(() => vi.unstubAllGlobals());

  it("shows a retry, with the caption buttons, when the first load fails, and opens after it", async () => {
    const user = userEvent.setup({ delay: null });
    let failing = true;
    const base = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (c, a) => {
      if (failing && c === "get_settings") throw new Error("settings.json is unreadable");
      return base(c, a);
    });
    try {
      render(<SettingsApp />);
      expect(await screen.findByText("Couldn't load settings")).toBeTruthy();
      expect(screen.getByText("settings.json is unreadable")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
      failing = false;
      await user.click(screen.getByRole("button", { name: "Retry" }));
      expect(await screen.findByRole("switch", { name: "Close to tray" })).toBeTruthy();
      expect(screen.queryByText("Couldn't load settings")).toBeNull();
    } finally {
      invoke.mockImplementation(base);
    }
  });

  it("saves a toggle right away and says so", async () => {
    const user = userEvent.setup({ delay: null });
    render(<SettingsApp />);
    await user.click(await screen.findByRole("switch", { name: "Close to tray" }));
    expect(setCalls()).toEqual([{ key: "closeToTray", value: false }]);
    expect(await screen.findByText("Saved")).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Close to tray" }).getAttribute("aria-checked")).toBe("false");
  });

  it("saves where the studio opens and hints when the default browser isn't Chromium", async () => {
    const user = userEvent.setup({ delay: null });
    render(<SettingsApp />);
    await user.selectOptions(await screen.findByRole("combobox", { name: "Open the studio in" }), "defaultBrowser");
    expect(setCalls()).toEqual([{ key: "openStudioIn", value: "defaultBrowser" }]);
    expect(await screen.findByText(/isn't Chromium-based/)).toBeTruthy();
    // Opening it at every login is now a browser window each time: said, not changed.
    expect(screen.getByText(/every login opens a new browser window/)).toBeTruthy();
    expect(saved.openStudioOnLaunch).toBe(true);
  });

  it("raises the restart bar, with its Restart button, when a saved port needs a restart", async () => {
    const { user, port } = await openServerPage();
    await user.clear(port);
    await user.type(port, "3923");
    await user.tab();
    expect(await screen.findByText(/Restart to apply/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Restart server" })).toBeTruthy();
    expect(setCalls()).toEqual([{ key: "port", value: 3923 }]);
  });

  it("does not save an invalid port or raise the bar", async () => {
    const { user, port } = await openServerPage();
    await user.clear(port);
    await user.type(port, "80");
    await user.tab();
    expect(await screen.findByText("Use a number from 1024 to 65535.")).toBeTruthy();
    expect(port.getAttribute("aria-invalid")).toBe("true");
    await act(async () => {});
    expect(setCalls()).toEqual([]);
    expect(screen.queryByText(/Restart to apply/)).toBeNull();
  });


  it("tells a Stable user about a newer beta and switches the channel on request", async () => {
    updateNow = { ...idle, newerBeta: "1.3.0-beta.35" };
    const user = userEvent.setup({ delay: null });
    render(<SettingsApp />);
    await user.click(await screen.findByRole("button", { name: "Updates" }));
    expect(await screen.findByText(/Version 1\.3\.0-beta\.35 is on the Beta channel/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Switch to Beta and check" }));
    expect(setCalls()).toEqual([{ key: "updateChannel", value: "beta" }]);
  });

  it("installs a downloaded update only from Restart and update, never from the download switch or a check", async () => {
    updateNow = { state: "ready", currentVersion: "1.2.0", version: "1.3.0" };
    const user = userEvent.setup({ delay: null });
    render(<SettingsApp />);
    await user.click(await screen.findByRole("button", { name: "Updates" }));
    const installs = () => invoke.mock.calls.filter(([c]) => c === "install_update").length;
    // The auto-download switch and its hint say nothing about installing on a restart.
    expect(screen.queryByText(/next restart/i)).toBeNull();
    expect(screen.getByText(AUTO_DOWNLOAD_HINT)).toBeTruthy();
    await user.click(screen.getByRole("switch", { name: "Download in the background" }));
    await user.click(screen.getByRole("switch", { name: "Check for updates at startup" }));
    expect(installs()).toBe(0);
    await user.click(await screen.findByRole("button", { name: "Restart and update" }));
    expect(installs()).toBe(1);
  });

  it("Run setup says it is waiting for Studio, and offers Try again when the request cannot be filed", async () => {
    const user = userEvent.setup({ delay: null });
    render(<SettingsApp />);
    await user.click(await screen.findByRole("button", { name: "Run setup" }));
    expect(await screen.findByText("Waiting for Studio to open the setup.")).toBeTruthy();
    expect(invoke.mock.calls.filter(([c]) => c === "run_setup")).toHaveLength(1);
    setupFails = true;
    // A second ask while it waits files a new request, and a failure to file shows its reason.
    await user.click(screen.getByRole("button", { name: "Run setup" }));
    expect(await screen.findByText(/The setup could not be started: .*server isn't running/)).toBeTruthy();
    setupFails = false;
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Waiting for Studio to open the setup.")).toBeTruthy();
  });

  it("links the debug tools from Diagnostics only while the server runs with debug mode", async () => {
    const user = userEvent.setup({ delay: null });
    const { unmount } = render(<SettingsApp />);
    await user.click(await screen.findByRole("button", { name: "Diagnostics" }));
    expect(screen.queryByRole("button", { name: "Open" })).toBeNull();
    unmount();

    running.runningConfig!.debug = true;
    try {
      render(<SettingsApp />);
      await user.click(await screen.findByRole("button", { name: "Diagnostics" }));
      const [qa, lab] = await screen.findAllByRole("button", { name: "Open" });
      await user.click(qa);
      await user.click(lab);
      expect(invoke).toHaveBeenCalledWith("open_external", { url: "http://127.0.0.1:3922/?qa" });
      expect(invoke).toHaveBeenCalledWith("open_external", { url: "http://127.0.0.1:3922/lab/" });
    } finally {
      running.runningConfig!.debug = false;
    }
  });

  it("keeps Actions, Touch and Widget publishers under a closed Advanced group that opens from its label", async () => {
    const user = userEvent.setup({ delay: null });
    render(<SettingsApp />);
    const advanced = await screen.findByRole("button", { name: "Advanced" });
    expect(advanced.getAttribute("aria-expanded")).toBe("false");
    await user.click(advanced);
    expect(advanced.getAttribute("aria-expanded")).toBe("true");
    await user.click(screen.getByRole("button", { name: "Actions" }));
    // The page on show keeps its group open.
    expect(await screen.findByText(/Commands and OBS's go live from the panel/)).toBeTruthy();
    expect(advanced.getAttribute("aria-expanded")).toBe("true");
  });

  it("has no Releases link in the sidebar and no Design preview data on General, and Memory starts closed", async () => {
    render(<SettingsApp />);
    await screen.findByRole("switch", { name: "Close to tray" });
    expect(screen.queryByText("Releases on GitHub")).toBeNull();
    expect(screen.queryByRole("combobox", { name: "Design preview data" })).toBeNull();
    const memory = screen.getByText("Memory").closest("details")!;
    expect(memory.open).toBe(false);
    expect(memory.contains(screen.getByRole("combobox", { name: "Refresh the studio" }))).toBe(true);
  });

  it("shows a hint on a startup switch only in its non-default state", async () => {
    const user = userEvent.setup({ delay: null });
    render(<SettingsApp />);
    await user.click(await screen.findByRole("switch", { name: "Start the server on launch" }));
    expect(await screen.findByText(/start it yourself from Server/)).toBeTruthy();
  });

  it("leads Server with the Kiosk URL and keeps Restart automatically in a closed Crash recovery group", async () => {
    await openServerPage();
    const kiosk = screen.getByText("Kiosk");
    const network = screen.getByText("Network");
    expect(kiosk.compareDocumentPosition(network) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const recovery = screen.getByText("Crash recovery").closest("details")!;
    expect(recovery.open).toBe(false);
    expect(recovery.contains(screen.getByRole("switch", { name: "Restart automatically if it crashes" }))).toBe(true);
  });

  describe("when settings.json couldn't be used (F-012)", () => {
    const damaged: SettingsRecovery = {
      kind: "invalid",
      detail: "EOF while parsing an object at line 1 column 11",
      file: "C:\\cfg\\settings.json",
      backup: "C:\\cfg\\settings-recovery\\settings-1.json",
    };

    it("shows no bar when the file was fine", async () => {
      render(<SettingsApp />);
      await screen.findByRole("switch", { name: "Close to tray" });
      // Asked one microtask after the first draw, which can be later than the switch appearing.
      await waitFor(() => expect(invoke.mock.calls.some(([c]) => c === "settings_recovery")).toBe(true));
      expect(screen.queryByText(/settings\.json couldn't/)).toBeNull();
    });

    it("says why, shows the file and its backup, and resets only on request", async () => {
      recoveryNow = damaged;
      const user = userEvent.setup({ delay: null });
      render(<SettingsApp />);
      const bar = await screen.findByText(/settings\.json couldn't be used \(EOF while parsing/);
      expect(bar.textContent).toContain("the server stays stopped");
      await user.click(screen.getByRole("button", { name: "Show file" }));
      await user.click(screen.getByRole("button", { name: "Show backup" }));
      const reveals = invoke.mock.calls.filter(([c]) => c === "reveal_path").map(([, a]) => a);
      expect(reveals).toEqual([{ path: damaged.file }, { path: damaged.backup }]);
      expect(invoke.mock.calls.some(([c]) => c === "reset_settings")).toBe(false);
      await user.click(screen.getByRole("button", { name: "Reset to defaults" }));
      expect(await screen.findByText("Settings reset to the defaults")).toBeTruthy();
      expect(invoke.mock.calls.filter(([c]) => c === "reset_settings")).toHaveLength(1);
      expect(screen.queryByText(/settings\.json couldn't/)).toBeNull();
    });

    it("offers no reset without a backup", async () => {
      recoveryNow = { ...damaged, kind: "unreadable", detail: "Access is denied. (os error 5)", backup: null };
      render(<SettingsApp />);
      const bar = await screen.findByText(/settings\.json couldn't be read/);
      expect(bar.textContent).toContain("can't be reset here");
      expect(screen.queryByRole("button", { name: "Show backup" })).toBeNull();
      expect((screen.getByRole("button", { name: "Reset to defaults" }) as HTMLButtonElement).disabled).toBe(true);
    });
  });
});
