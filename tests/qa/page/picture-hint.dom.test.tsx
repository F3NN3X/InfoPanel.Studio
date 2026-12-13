// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PictureHint } from "@/qa/page/AgentChannel";
import type { Activity } from "@/qa/page/channel";

afterEach(cleanup);
const a = (tool: string, at: number): Activity => ({ tool, args: null, ok: true, at });

describe("PictureHint", () => {
  it("shows in a tab once the agent asked for a picture, offers the repro command, and stays dismissed until the agent asks again", () => {
    const onCopy = vi.fn();
    const { rerender } = render(<PictureHint activity={[a("qa_findings", 1), a("qa_shot", 2)]} inWindow={false} repro="npm run qa:widget -- Clock" onCopy={onCopy} since={0} />);
    expect(screen.getByText(/The agent asked for a picture\. This page can't take one/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Copy repro command" }));
    expect(onCopy).toHaveBeenCalledWith("npm run qa:widget -- Clock");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("status")).toBeNull();
    rerender(<PictureHint activity={[a("qa_shot", 2), a("qa_findings", 3)]} inWindow={false} repro="npm run qa:widget -- Clock" onCopy={onCopy} since={0} />);
    expect(screen.queryByRole("status")).toBeNull();
    rerender(<PictureHint activity={[a("qa_shot", 2), a("qa_resolve", 4)]} inWindow={false} repro="npm run qa:widget -- Clock" onCopy={onCopy} since={0} />);
    expect(screen.getByRole("status")).toBeTruthy();
  });

  it("says nothing in the QA window, or when the agent asked for no picture", () => {
    render(<PictureHint activity={[a("qa_shot", 2)]} inWindow since={0} />);
    expect(screen.queryByRole("status")).toBeNull();
    cleanup();
    render(<PictureHint activity={[a("qa_findings", 2)]} inWindow={false} since={0} />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("says nothing in a tab whose pictures the server takes in the QA window", () => {
    render(<PictureHint activity={[a("qa_shot", 2)]} inWindow={false} windowTakes since={0} />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("leaves out a picture asked before the tab opened: the QA window answered that one", () => {
    const { rerender } = render(<PictureHint activity={[a("qa_shot", 5)]} inWindow={false} since={10} />);
    expect(screen.queryByRole("status")).toBeNull();
    rerender(<PictureHint activity={[a("qa_shot", 5), a("qa_shot", 12)]} inWindow={false} since={10} />);
    expect(screen.getByRole("status")).toBeTruthy();
  });
});
