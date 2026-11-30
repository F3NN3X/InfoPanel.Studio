// The sample packs: copies of the 13 theme packs the app used to ship (src/looks/packs, removed when they became theme packages
// in F3NN3X/infopanel-themes). Test data only, never in the app: a test that needs a whole pack registers these in the bundle
// (`registerPack`, pack-load.ts) under their old ids, so they load, validate and draw as a pack in the bundle does.
import type { Pack } from "@/looks/pack";
import { registerPack, unregisterPack } from "@/looks/pack-load";

const WRAPPERS = import.meta.glob<{ default: Pack }>("./*.tsx");

/** Each sample pack's folder (`tests/fixtures/packs/sample/<id>/`), by id. */
export const SAMPLE_PACK_DIR = "tests/fixtures/packs/sample";

/** The sample packs' ids, in the order the app listed them. */
export const SAMPLE_PACK_IDS: readonly string[] = ["field-kit", "tape-86", "neon-stripe", "overdrive", "swiss-mono", "term", "holo", "night-glow", "paper", "classy-black", "liquid-glass", "black-and-gold", "cyberspec"];

/** The loader of one sample pack (its `.tsx` wrapper). */
export const samplePackSource = (id: string): (() => Promise<{ default: Pack }>) => {
  const load = WRAPPERS[`./${id}.tsx`];
  if (!load) throw new Error(`no sample pack ${id}`);
  return load;
};

/** Registers the sample packs (all, or `ids`) as packs in the bundle, and their ids as Looks. */
export function registerSamplePacks(ids: readonly string[] = SAMPLE_PACK_IDS): void {
  for (const id of ids) registerPack(id, samplePackSource(id));
}

/** Takes them out again. */
export function unregisterSamplePacks(ids: readonly string[] = SAMPLE_PACK_IDS): void {
  for (const id of ids) unregisterPack(id);
}

/**
 * Wears the sample packs (all, or `ids`) as user packs: each pack registered with its card (`look-<id>`) and its Look layer, as a
 * user pack or theme package the server listed is (`register`, user-packs.ts). What a test of the Look layer or a pack's card needs.
 */
export async function wearSamplePacks(ids: readonly string[] = SAMPLE_PACK_IDS): Promise<void> {
  const { register } = await import("@/looks/user-packs");
  const { registerUserLooks } = await import("@/looks/ids");
  for (const id of ids) {
    const pack = (await samplePackSource(id)()).default;
    if (!register(id, pack)) throw new Error(`the sample pack ${id} was not registered`);
    registerUserLooks([id]);
  }
}

/** Lets go of them again. */
export async function forgetSamplePacks(ids: readonly string[] = SAMPLE_PACK_IDS): Promise<void> {
  const { forgetUserPack } = await import("@/looks/user-packs");
  for (const id of ids) forgetUserPack(id);
}
