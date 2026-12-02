// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConnectionCard } from "@/components/studio/connection-card";
import { forgetIdentities } from "@/lib/use-data-source";

const RUST = { name: "Rust Panel Data API", app: "rust-panel", version: "0.3.1", endpoints: [] };
const INFOPANEL = { name: "InfoPanel Data API", endpoints: [] };

/** `/api` answers per port: 3921 as InfoPanel, 39210 as Rust Panel, anything else refuses. */
function serve() {
  const fetchMock = vi.fn(async (url: string) => {
    const port = new URL(url).port;
    const body = port === "3921" ? INFOPANEL : port === "39210" ? RUST : null;
    if (!body) throw new TypeError("Failed to fetch");
    return new Response(JSON.stringify(body), { status: 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function open(value?: string) {
  const onChange = vi.fn<(url: string) => void>();
  render(<ConnectionCard value={value} onChange={onChange} dataApi={{ state: "connected", latencyMs: 12 }} />);
  return { onChange };
}

const preset = () => screen.getByRole("combobox", { name: "Data source" }) as HTMLSelectElement;
const host = () => screen.getByLabelText("Data API host") as HTMLInputElement;
const port = () => screen.getByLabelText("Data API port") as HTMLInputElement;
const answered = () => screen.getByRole("status", { name: "Answered by" });

beforeEach(() => forgetIdentities());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ConnectionCard presets", () => {
  it("shows InfoPanel's preset, host and port for the default address, and what answered", async () => {
    serve();
    open();
    expect(preset().value).toBe("infopanel");
    expect([...preset().options].map((o) => o.text)).toEqual(["InfoPanel (3921)", "Rust Panel (39210)", "Custom"]);
    expect([host().value, port().value]).toEqual(["127.0.0.1", "3921"]);
    expect(await screen.findByText("InfoPanel")).toBeTruthy();
  });

  it("saves Rust Panel's default address when its preset is picked, and names it with its version", async () => {
    serve();
    const { onChange } = open();
    fireEvent.change(preset(), { target: { value: "rust-panel" } });
    expect(onChange).toHaveBeenCalledWith("http://127.0.0.1:39210");
    expect(port().value).toBe("39210");
    expect(await screen.findByText("Rust Panel 0.3.1")).toBeTruthy();
  });

  it("reads a saved Rust Panel address as its preset", async () => {
    serve();
    open("http://127.0.0.1:39210");
    expect(preset().value).toBe("rust-panel");
    expect(await screen.findByText("Rust Panel 0.3.1")).toBeTruthy();
  });

  it("goes Custom for another port, saves host and port on Enter, and says when nothing answers", async () => {
    serve();
    const { onChange } = open();
    fireEvent.change(port(), { target: { value: "3930" } });
    expect(preset().value).toBe("custom");
    fireEvent.change(host(), { target: { value: "192.168.1.40" } });
    fireEvent.keyDown(host(), { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("http://192.168.1.40:3930");
    fireEvent.click(screen.getByRole("button", { name: "Test" }));
    expect(await screen.findByText("not reachable")).toBeTruthy();
    expect(answered().textContent).toBe("Nothing answered");
  });

  it("keeps Custom picked on a default address, and refuses a port outside 1 to 65535", () => {
    serve();
    const { onChange } = open();
    fireEvent.change(preset(), { target: { value: "custom" } });
    expect(preset().value).toBe("custom");
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(port(), { target: { value: "70000" } });
    fireEvent.blur(port());
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("port from 1 to 65535");
  });
});
