import { useEffect, useMemo, useState, type ReactNode } from "react";
import { pageSkinOf } from "@/components/island/island-look";
import { GeneralProvider } from "@/hooks/use-general";
import { PerformanceProvider } from "@/hooks/use-performance";
import { resolveGeneral } from "@/lib/general";
import type { Appearance } from "@/lib/style-resolve";
import { LOOK_IDS, loadLook } from "@/looks";
import { resolveVariants, type Look, type ResolvedVariant } from "@/looks/look";
import { PACK_IDS, PackStage, packBackground, usePack, type Pack } from "@/looks/pack";
import { PackScript } from "@/looks/pack-script/mount";
import type { QaFx } from "./params";

/**
 * The Look the QA page wears as a screen wears it, through the kiosk's own parts: the Look and its variant on the screen's theme
 * level (`Appearance`, resolved per widget by `placementContent` as a kiosk zone's is), the pack's stage and effect script on the
 * page (`PackStage`, `PackScript`, as App.tsx mounts them) and the screen's effects level through the General and Performance
 * providers. So a widget here draws what it draws on a kiosk wearing that Look: tokens, pack CSS, frames, layouts, treatments,
 * card style, fonts and motion.
 */

export interface QaTheme {
  /** The screen level the widgets resolve under; unset: no Look worn (the page's own settings only). */
  appearance?: Appearance;
  pack?: Pack;
  variants: readonly ResolvedVariant[];
  /** The worn variant, when one is (`lookVariant=`). */
  variant?: ResolvedVariant;
  /** The worn Look's name, once it has loaded (the top bar's Look button). */
  name?: string;
}

/** The screen theme level a Look and one of its variants set, as the Theme page writes them: the Look's id, then the variant's values. */
export function lookLevel(look: string, variant?: ResolvedVariant): Appearance | undefined {
  if (!look) return undefined;
  return { profile: { values: { lookId: look, ...variant?.values } } };
}

/** The Looks the picker offers: every built-in one, then the packs registered since (an imported pack). */
export const qaLookIds = (): string[] => [...new Set([...LOOK_IDS, ...PACK_IDS])];

let qaPacks: Promise<unknown> | undefined;
/**
 * Registers every user pack and theme package the server holds, once: no pack ships with the app, so these are the pack Looks
 * the page can wear (the Look picker lists them; a `look` or a `settings` lookId that names one wears it, as a config that names
 * one does). An id the server does not hold draws Classic.
 */
export function registerQaPacks(first: readonly unknown[] = []): Promise<unknown> {
  // the pack the URL wears goes first, so its frames do not wait on every other pack's read and check
  const named = first.filter((id): id is string => typeof id === "string" && id !== "" && !LOOK_IDS.includes(id));
  qaPacks ??= (async () => {
    const [users, themes] = await Promise.all([import("@/looks/user-packs"), import("@/looks/package-themes")]);
    const plain = named.filter((id) => !id.startsWith("theme."));
    const packaged = named.filter((id) => id.startsWith("theme."));
    await Promise.all([plain.length ? users.registerUserPacks(plain) : undefined, packaged.length ? themes.registerPackageThemes(packaged) : undefined]);
    await Promise.all([users.registerUserPacks(), themes.registerPackageThemes()]);
  })().catch(() => undefined);
  return qaPacks;
}

/** The worn Look's pack (none for Classic or a skin) and its variants, and the level the widgets resolve under. */
export function useQaTheme(look: string, variantId: string): QaTheme {
  const pack = usePack(look || undefined);
  const [loaded, setLoaded] = useState<Look>();
  useEffect(() => {
    let live = true;
    setLoaded(undefined);
    if (look) void loadLook(look).then((l) => live && setLoaded(l));
    return () => {
      live = false;
    };
  }, [look]);
  // a pack's own look.json carries its variants
  const source = pack?.look ?? loaded;
  const variants = useMemo(() => (source ? resolveVariants(source) : []), [source]);
  const variant = variants.find((v) => v.id === variantId);
  const appearance = useMemo(() => lookLevel(look, variant), [look, variant]);
  return { appearance, pack, variants, variant, name: source?.name };
}

/** The page under a worn Look: its effects level, the pack's page layers and overlay, and its script (unless `script` is off). */
export function QaScreen({ theme, fx, script, children }: { theme: QaTheme; fx: QaFx; script: boolean; children: ReactNode }) {
  const general = useMemo(() => resolveGeneral({}, fx ? { performance: { fx } } : undefined), [fx]);
  const skin = useMemo(() => pageSkinOf(theme.appearance), [theme.appearance]);
  const page = { width: window.innerWidth, height: window.innerHeight };
  // no Look and no level: the page as it always was, outside the providers
  if (!theme.appearance && !fx) return children;
  return (
    <GeneralProvider value={general}>
      <PerformanceProvider value={undefined}>
        <PackStage pack={theme.pack} page={page} className="fixed inset-0 -z-10" overlayClassName="pointer-events-none fixed inset-0 z-10" accent={skin.accent} motionEffects={skin.motionEffects} />
        {script && <PackScript pack={theme.pack} className="pointer-events-none fixed inset-0 z-10" accent={skin.accent} />}
        {children}
      </PerformanceProvider>
    </GeneralProvider>
  );
}

/** Whether the worn pack draws the page's background (the page then keeps none of its own, as the kiosk's). */
export const wornBackground = (theme: QaTheme): boolean => packBackground(theme.pack);
