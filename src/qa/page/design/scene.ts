/**
 * Gate 1's design states (`?qa&design=<scene>`): the page with the target states' fixtures on. The scene only says which control starts
 * open (so a screenshot or a spec can land on it); every control works from any scene. No known `design=`: the page as it is, none of these; the fixtures are then not even loaded (`design/loaded.ts`).
 */
export const SCENES = ["list", "group", "accepted", "copy", "picker", "box", "tweak", "proposal", "sizes"] as const;
export type Scene = (typeof SCENES)[number];

/** The scene a query string names (`design=picker`); undefined, design mode off, for no `design`, an empty or an unknown value (`0`, `1`). */
export function sceneOf(search: string): Scene | undefined {
  const v = new URLSearchParams(search).get("design") ?? "";
  return (SCENES as readonly string[]).includes(v) ? (v as Scene) : undefined;
}
