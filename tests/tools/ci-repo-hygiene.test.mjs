// What the repo itself must hold to, checked rather than written down: agent instruction files stay out of git and nothing
// tracked depends on them, and npm is the one package manager.
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const tracked = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);
const AGENT_FILE = /(^|\/)(AGENTS\.md|CLAUDE\.md|\.claude\/|\.codex\/|\.impeccable\/|\.cursor\/|\.cursorrules$)/;

describe("the repo", () => {
  it("tracks no coding-agent instruction or config files", () => {
    expect(tracked.filter((f) => AGENT_FILE.test(f))).toEqual([]);
  });

  it("uses npm only: package-lock.json and no other lockfile", () => {
    expect(tracked).toContain("package-lock.json");
    expect(tracked.filter((f) => /(^|\/)(pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/.test(f))).toEqual([]);
  });

  it("has no tracked code that imports from agent files or the local _docs folder", () => {
    const grep = (() => {
      try {
        return execFileSync("git", ["grep", "-lE", String.raw`(from|import\(|require\()\s*["'][^"']*(\.claude|\.codex|_docs)/`, "--", "*.ts", "*.tsx", "*.js", "*.jsx", "*.mjs", "*.cjs", "*.mts"], { encoding: "utf8" });
      } catch (error) {
        if (error.status === 1) return ""; // no match
        throw error;
      }
    })();
    expect(grep.split("\n").filter(Boolean)).toEqual([]);
  });
});
