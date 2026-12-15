import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const article = readFileSync("src/help/articles/updates.md", "utf8");

describe("the Updates help article", () => {
  it("says an update installs from Restart and update, and that a download belongs to the session", () => {
    expect(article).not.toMatch(/on (the next )?restart/i);
    expect(article).toMatch(/\*\*Restart and update\*\*/);
    expect(article).toMatch(/discards the download/i);
    expect(article).toMatch(/when \*\*Check for updates at startup\*\* is on/);
  });
});
