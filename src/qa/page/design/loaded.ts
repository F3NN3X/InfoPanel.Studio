/**
 * The design fixtures, loaded only for a page that names a scene: the release `?qa` chunk carries none of them (nothing imports
 * `design/fixtures` but as a type, or through here).
 */
export type Fixtures = typeof import("./fixtures");

let loaded: Fixtures | undefined;

export const loadFixtures = (): Promise<Fixtures> => import("./fixtures").then((m) => (loaded = m));

/** The fixtures, once `loadFixtures` has resolved: the design components draw only after. */
export const fx = (): Fixtures => loaded!;
