// The variants of a Look the app no longer ships, kept as data a stored config may still carry (see `LEGACY_VARIANTS`).
const CYBER_TEXT = { from: "accent", l: 0.94, c: 0.03 } as const;
const CYBER_MUTED = { from: "accent", l: 0.68, cMul: 0.5 } as const;
const cyber = (id: string, accent: string) => ({ id, name: id, values: { accent, textColor: CYBER_TEXT, mutedColor: CYBER_MUTED } });

/**
 * The variants the app's own Cyberspec Look had (their accents and the text and secondary text they derive from it), kept after the
 * built-in packs were removed: a config saved then may still show colours one of them derived from another accent (`withDerivedColours`
 * on read, layout.ts). The derivation only; the pack itself is a theme package now.
 */
export const LEGACY_VARIANTS = [
  cyber("crimson", "#FF3B45"),
  cyber("voltage", "#F4CE23"),
  cyber("toxin", "#40EF7C"),
  cyber("ice", "#41D9F8"),
  cyber("ultraviolet", "#B96AFF"),
  { id: "monochrome", name: "monochrome", values: { accent: "#C6C6C6", textColor: "#F2F2F2", mutedColor: CYBER_MUTED } },
];
