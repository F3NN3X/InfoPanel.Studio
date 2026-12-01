// Anime (F3NN3X/infopanel-themes themes/anime, a light pack): test data for the theming checks (docs/theming.md); not in SAMPLE_PACK_IDS.
import type { Look } from "@/looks/look";
import { builtPack, packFiles, type PackMeta } from "@/looks/pack-assets";
import look from "./anime/look.json";
import meta from "./anime/pack.json";
import css from "./anime/pack.css?raw";

const files = packFiles(import.meta.glob<string>("./anime/assets/*", { query: "?url&no-inline", import: "default", eager: true }));

export default builtPack(meta as PackMeta, look as unknown as Look, files, { css, slots: {} });
