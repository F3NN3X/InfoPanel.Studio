/**
 * Gate 1's design states (`?qa&design=<scene>`): the page with the target states' fixtures on. The scene only says which control starts
 * open (so a screenshot or a spec can land on it); every control works from any scene. No `design=`: the page as it is, none of these.
 */
export const SCENES = ["list", "group", "accepted", "copy", "picker", "box", "tweak", "proposal", "sizes"] as const;
export type Scene = (typeof SCENES)[number];

/** The scene a query string names (`design=1`, or a bare `design`: the list); undefined: design mode is off. */
export function sceneOf(search: string): Scene | undefined {
  const q = new URLSearchParams(search);
  if (!q.has("design")) return undefined;
  const v = q.get("design") ?? "";
  return (SCENES as readonly string[]).includes(v) ? (v as Scene) : "list";
}
