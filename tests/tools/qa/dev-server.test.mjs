import path from "node:path";
import { describe, expect, it } from "vitest";
import { IMAGES_DIR as PAGE_IMAGES_DIR } from "../../../src/qa/capture/images-dev.ts";
import { NOTES_PATH } from "../../../src/qa/engine/notes-file.ts";
import { cargoArgs, devServerEnv, IMAGES_DIR, NOTES_FILE } from "../../../tools/qa/dev-server.mjs";

describe("the dev server's environment (npm run dev:server)", () => {
  it("names the notes file and the images folder the Vite dev page writes, in debug mode", () => {
    // the dev page's own paths: a server pointed elsewhere would read notes the page never wrote
    expect(NOTES_FILE).toBe(NOTES_PATH);
    expect(IMAGES_DIR).toBe(PAGE_IMAGES_DIR);
    const root = path.resolve("repo");
    expect(devServerEnv(root)).toEqual({ DASHBOARD_DEBUG: "1", DASHBOARD_QA_NOTES: path.join(root, "src/qa/data/notes.json"), DASHBOARD_QA_IMAGES: path.join(root, "src/qa/data/images") });
  });

  it("is a debug build, which takes the Vite dev page's origin; npm start stays a release build", () => {
    expect(cargoArgs(true)).toEqual(["run", "-p", "sidegrid-server"]);
    expect(cargoArgs(false)).toEqual(["run", "--release", "-p", "sidegrid-server"]);
  });
});
