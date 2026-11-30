import { describe, expect, it } from "vitest";
import { SAMPLE_PACK_IDS } from "../fixtures/packs/sample";
import { PACK_STYLES } from "../fixtures/packs/sample/styles.mjs";

// No pack ships with the app: the styles the pack specs pass are those of the sample packs (test fixtures).
describe("the sample packs' widget styles", () => {
  it("name every sample pack, so none goes unchecked by the specs that wear them", () => {
    expect(Object.keys(PACK_STYLES).sort()).toEqual([...SAMPLE_PACK_IDS].sort());
  });

  it.each(Object.keys(PACK_STYLES))("%s wears its own Look and card", (id) => {
    expect(PACK_STYLES[id]).toMatchObject({ lookId: id, surface: `look-${id}` });
  });
});
