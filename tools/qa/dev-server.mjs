// The dashboard server for `npm run dev` (`npm run dev:server`, tools/start.mjs --dev): in debug mode, with Widget QA's notes and images
// where the Vite dev page keeps them (src/qa/data/notes.json and src/qa/data/images: src/qa/engine/notes-file.ts NOTES_PATH,
// src/qa/capture/images-dev.ts IMAGES_DIR), so qa_inbox, qa_resolve and a confirmed proposal read and write the notes the dev page
// shows. ips-server takes them from DASHBOARD_QA_NOTES and DASHBOARD_QA_IMAGES (qa_notes.rs and qa_images.rs `DEV_ENV`); nothing else
// sets them.
import path from "node:path";

export const NOTES_FILE = "src/qa/data/notes.json";
export const IMAGES_DIR = "src/qa/data/images";

/** The environment a dev server for the repo at `root` runs with. */
export const devServerEnv = (root) => ({
  DASHBOARD_DEBUG: "1",
  DASHBOARD_QA_NOTES: path.join(root, NOTES_FILE),
  DASHBOARD_QA_IMAGES: path.join(root, IMAGES_DIR),
});
