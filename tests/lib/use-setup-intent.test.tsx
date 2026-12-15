// @vitest-environment happy-dom
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ControlState } from "@/lib/control";
import { studioKind } from "@/lib/setup-request";
import { useSetupIntent } from "@/lib/use-setup-intent";

const intent = (id: string, over: Partial<{ kind: "native" | "browser"; expiresAt: number }> = {}) => ({ id, kind: "browser" as const, expiresAt: Date.now() + 60_000, ...over });
const control = (setup?: ReturnType<typeof intent>) => ({ setup }) as unknown as ControlState;

const ack = vi.fn<(id: string, kind: "native" | "browser") => Promise<boolean>>();
afterEach(() => ack.mockReset());

describe("studioKind", () => {
  it("is native inside the desktop app's webview and a browser otherwise", () => {
    expect(studioKind()).toBe("browser");
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    expect(studioKind()).toBe("native");
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  });
});

describe("useSetupIntent", () => {
  it("takes a pending request once, and opens the setup only when the ack says consumed", async () => {
    ack.mockResolvedValue(true);
    const onTake = vi.fn();
    const { rerender } = renderHook(({ c }) => useSetupIntent(c, onTake, { ack, kind: "browser" }), { initialProps: { c: control() as ControlState | null } });
    expect(ack).not.toHaveBeenCalled();
    rerender({ c: control(intent("one")) });
    await waitFor(() => expect(onTake).toHaveBeenCalledTimes(1));
    // The same request seen again (every control event repeats the state) is not acknowledged twice.
    rerender({ c: control(intent("one")) });
    rerender({ c: null });
    rerender({ c: control(intent("one")) });
    expect(ack).toHaveBeenCalledTimes(1);
    expect(onTake).toHaveBeenCalledTimes(1);
  });

  it("opens nothing when another studio took it first", async () => {
    ack.mockResolvedValue(false);
    const onTake = vi.fn();
    renderHook(() => useSetupIntent(control(intent("two")), onTake, { ack, kind: "browser" }));
    await waitFor(() => expect(ack).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(onTake).not.toHaveBeenCalled();
  });

  it("ignores an expired request and one for the other kind of studio", async () => {
    const onTake = vi.fn();
    renderHook(() => useSetupIntent(control(intent("old", { expiresAt: Date.now() - 1 })), onTake, { ack, kind: "browser" }));
    renderHook(() => useSetupIntent(control(intent("other", { kind: "native" })), onTake, { ack, kind: "browser" }));
    await Promise.resolve();
    expect(ack).not.toHaveBeenCalled();
    expect(onTake).not.toHaveBeenCalled();
  });

  it("takes a newer request after an earlier one", async () => {
    ack.mockResolvedValue(true);
    const onTake = vi.fn();
    const { rerender } = renderHook(({ c }) => useSetupIntent(c, onTake, { ack, kind: "browser" }), { initialProps: { c: control(intent("a")) } });
    await waitFor(() => expect(onTake).toHaveBeenCalledTimes(1));
    rerender({ c: control(intent("b")) });
    await waitFor(() => expect(onTake).toHaveBeenCalledTimes(2));
  });
});
