import { describe, expect, it } from "vitest";
import { newRecipe } from "@/components/widgets-page/builder-model";
import { commit, historyOf, undo } from "@/components/widgets-page/history";
import { copiedHistory, isUnsaved, savedHistory, trustOf } from "@/components/widgets-page/widgets-model";

// Which open recipes the browse view offers back ("Open in the builder, not saved"): leaving the builder keeps them open, and
// one that is not on the server must stay reachable.
describe("an open recipe's saved state", () => {
  const recipe = newRecipe("Card", new Set());

  it("is unsaved when never saved, saved when the server has it as it is, unsaved again after an edit", () => {
    expect(isUnsaved({ history: historyOf(recipe) })).toBe(true);
    expect(isUnsaved({ stored: recipe, history: historyOf(structuredClone(recipe)) })).toBe(false);
    expect(isUnsaved({ stored: recipe, history: commit(historyOf(recipe), { ...recipe, name: "Card 2" }) })).toBe(true);
  });
});

// A save takes a moment, and the builder stays open meanwhile: its answer must not take back what was edited since.
describe("an open recipe's history once a save of it has landed", () => {
  const first = newRecipe("New widget", new Set());
  const sent = { ...first, name: "Card" };
  const saved = { ...sent, id: "recipe:card", version: "1.0.1" };
  const h = commit(historyOf(first), sent);

  it("is the saved recipe when nothing was edited meanwhile, every step under the stored id", () => {
    const after = savedHistory(h, sent, saved);
    expect(after.present).toBe(saved);
    expect(after.past).toEqual([{ ...first, id: "recipe:card" }]);
    expect(isUnsaved({ stored: saved, history: after })).toBe(false);
  });

  it("keeps an edit made meanwhile, on top of the saved recipe, and counts as unsaved", () => {
    const after = savedHistory(commit(h, { ...sent, category: "Mine" }), sent, saved);
    expect(after.present).toEqual({ ...saved, category: "Mine" });
    expect(isUnsaved({ stored: saved, history: after })).toBe(true);
    expect(undo(after).present).toBe(saved);
  });

  it("keeps an undo made meanwhile, with the saved recipe as what Redo brings", () => {
    const after = savedHistory(undo(h), sent, saved);
    expect(after.present).toEqual({ ...first, id: "recipe:card", version: "1.0.1" });
    expect(after.future).toEqual([saved]);
  });

  it("as a copy: the copy, or the edit made meanwhile as one step on it under the copy's own name", () => {
    const copy = { ...sent, id: "recipe:card-copy", name: "Card copy", version: "1.0.0" };
    expect(copiedHistory(h, sent, copy)).toEqual(historyOf(copy));
    const after = copiedHistory(commit(h, { ...sent, category: "Mine" }), sent, copy);
    expect(after).toEqual({ past: [copy], present: { ...copy, category: "Mine" }, future: [] });
    // a name typed meanwhile is the copy's
    expect(copiedHistory(commit(h, { ...sent, name: "Mine" }), sent, copy).present).toEqual({ ...copy, name: "Mine" });
  });
});

// What the detail pane and the cards say of a package, from the server's `trust` (Phase 6b).
describe("a widget's trust state", () => {
  it.each([
    ["recipe", "unsigned", { kind: "recipe" }],
    ["recipe", "user:Mika", { kind: "recipe" }],
    ["code", "owner", { kind: "owner" }],
    ["code", "themely", { kind: "themely" }],
    ["code", "user:Mika", { kind: "user-key", signer: "Mika" }],
    ["code", "refused:signed with a revoked key (AB)", { kind: "refused", why: "signed with a revoked key (AB)" }],
    ["recipe", "refused:the signature does not match the package", { kind: "refused", why: "the signature does not match the package" }],
    ["code", "unsigned", { kind: "refused", why: "it is not signed by a key this app trusts" }],
  ])("%s %s", (kind, trust, want) => {
    expect(trustOf(kind, trust)).toEqual(want);
  });
});
