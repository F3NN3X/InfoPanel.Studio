// Anime (F3NN3X/infopanel-themes themes/anime, a light pack): test data for the theming checks (docs/theming.md); not in SAMPLE_PACK_IDS.
import type { Look } from "@/looks/look";
import { builtPack, packFiles, type PackMeta } from "@/looks/pack-assets";
import look from "./f3nn3x-anime/look.json";
import meta from "./f3nn3x-anime/pack.json";
import css from "./f3nn3x-anime/pack.css?raw";

const files = packFiles(import.meta.glob<string>("./f3nn3x-anime/assets/*", { query: "?url&no-inline", import: "default", eager: true }));

export default builtPack(meta as PackMeta, look as unknown as Look, files, { css, slots: {} });
