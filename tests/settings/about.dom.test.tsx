// @vitest-environment happy-dom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";

const invoke = vi.fn(async (command: string, _args?: Record<string, unknown>): Promise<unknown> => {
  if (command !== "app_info") return undefined;
  return { version: "1.2.0", channel: "stable", buildDate: "2026-12-17", webview: null, os: "Windows 11", paths: { settingsFile: "s", dataDir: "d", logsDir: "l" } };
});
vi.mock("@tauri-apps/api/core", () => ({ invoke: (c: string, a?: Record<string, unknown>) => invoke(c, a) }));
vi.mock("@/settings/store", () => ({ useStore: () => ({ go: vi.fn(), toast: vi.fn() }), useFound: () => ({ ref: vi.fn(), className: "" }) }));
vi.mock("@/settings/sections/history-card", () => ({ HistoryGroup: () => null }));

const { AboutSection } = await import("@/settings/sections/about");

it("names the app and its maker, and opens the website", async () => {
  const user = userEvent.setup({ delay: null });
  render(<AboutSection />);
  expect((await screen.findByText("by Themely")).parentElement?.textContent).toBe("Sidegrid by Themely");
  await user.click(screen.getByRole("button", { name: "Website" }));
  expect(invoke).toHaveBeenCalledWith("open_external", { url: "https://sidegrid.themely.dev" });
});
