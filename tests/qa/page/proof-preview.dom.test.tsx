// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProofPreview } from "@/qa/page/ProofPreview";

vi.mock("@/qa/capture/images", () => ({ getImage: async () => new Uint8Array([137, 80, 78, 71]) }));
afterEach(cleanup);

const proof = { frames: [{ frameKey: "W@2x1", hash: "a".repeat(64) }, { frameKey: "W@3x1", none: "not drawn" }], diff: { summary: "1 finding gone · no new findings", gone: ["x"], added: [], changes: [], colours: [] as never[] } };

describe("ProofPreview", () => {
  it("says the diff's line and shows the stored after picture of each frame that has one, and why the others have none", async () => {
    URL.createObjectURL = () => "blob:after";
    URL.revokeObjectURL = () => undefined;
    render(<ProofPreview proof={proof} />);
    expect(screen.getByText("1 finding gone · no new findings")).toBeTruthy();
    expect((await screen.findByAltText("After: W@2x1")).getAttribute("src")).toBe("blob:after");
    expect(screen.getByText("W@3x1: not drawn")).toBeTruthy();
  });

  it("says why there is no proof", () => {
    render(<ProofPreview proof={{ none: "no page answered" }} />);
    expect(screen.getByText("No proof: no page answered")).toBeTruthy();
  });
});
