import { scrollBehavior } from "@/lib/scroll-behavior";
import { Fragment, lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { HistorySetter } from "@/hooks/use-config-history";
import type { AppearancePreset } from "@/lib/appearance-presets";
import { useSensorCatalog } from "@/lib/catalog";
import { FONT_CATALOG } from "@/lib/fonts";
import { resolveFont, resolveGeneral, type GeneralFont } from "@/lib/general";
import { resolveInheritance, valueText } from "@/lib/inheritance";
import { uid, type DashboardConfig } from "@/lib/layout";
import { deletePalette, duplicatePalette, paletteName, paletteUsers, renamePalette, savePalette, themePalettes } from "@/lib/palettes";
import type { TemplatePresetGroup } from "@/lib/screen-templates/template-presets";
import { templateThemeRows } from "@/lib/screen-templates/template-rows";
import { coloursUnknown, DEFAULT_RADIUS, hexToHsl, hslToHex, resolveTheme, shownLookId } from "@/lib/theme";
import { applyThemeToLevel, pagesReleased, themeState, themeUses } from "@/lib/theme-apply";
import { allLocked, isLocked, SECTION_KEYS, themedOf } from "@/lib/theme-model";
import { lookIdOf } from "@/lib/theme-model";
import type { ModuleSettings } from "@/modules/types";
import { ColorPill } from "./inspector/color-pill";
import { MoreRows, moreKey } from "./inspector/more-rows";
import { shownValue, shownValues } from "./inspector/zone-fields";
import { InspectorChromeProvider } from "./inspector-layout";
import { allSections, isVisible, rowSection, splitMore, visibleSections, type InspectorSection } from "./inspector-model";
import { loadLook } from "@/looks";
import type { Look } from "@/looks/look";
import { PACK_IDS, usePack } from "@/looks/pack";
import { isWaitingLook } from "@/looks/unread-looks";
import { smoothOffScreens, withScreenPerformance } from "./screens-model";
import { InlineRow } from "./setting-rows";
import { dropKeys } from "./settings-model";
import { SettingField, type FieldsApi } from "./settings-panel";
import { SmoothOffNote } from "./smooth-off-note";
import { focusNavTarget, type NavRequest, type NavTarget } from "./studio-nav";
import {
  atOfScope,
  cardLocked,
  cardSet,
  customiseCard,
  THEME_CARDS,
  withBackgroundAt,
  withCardLock,
  withCorners,
  withKnobReset,
  withAccentAt,
  withLookAt,
  withVariantAt,
  withPageFont,
  resetCard,
  resetCorners,
  withToken,
  withTokens,
  withValuesAt,
  type ThemeAt,
  type ThemeCard,
} from "./theme-cards";
import { scopeAppearance, scopeId, scopeLookValues, validScope, withLockAll, type ThemeScope } from "./theme-editor-model";
import { THEME_EDITOR_SETTINGS } from "./theme-editor-settings";
import { differencesOf, followAll, widgetsKeeping, widgetsKeepingAfter } from "./theme-differences";
import { exceptionsOf, widgetOverrides } from "./theme-exceptions";
import { AdvancedHeader, FineTuneRow, RowsLabel } from "./theme-fine-tune";
import { BarFill, BarTitle, PageBar } from "./page-bar";
import { advancedCounts, fineTuneChip, fineTuneSummary, resetFineTune } from "./theme-fine-tune-model";
import { lookUses, withoutLookId } from "@/looks/user-pack-config";
import { GALLERY_IDS, lookName as lookNameOf, lookPreset } from "./look-gallery-model";
import { LookKnobs } from "./look-knobs";
import { derivedFor, useVariantLooks } from "./use-variant-looks";
import { MotionKnobs } from "./motion-knobs";
import { useStablePreset } from "./look-thumb";
import { knobCustom, knobValue, lockedKnobs, modeOf } from "./look-knobs-model";
import { ThemeLookCard } from "./theme-look-card";
import { ThemeMenu, type ThemeMenuRequest } from "./theme-menu";
import { ThemeBasicsRows } from "./theme-basics";
import { ThemeBrowse } from "./theme-browse";
import type { BrowseItem } from "./theme-browse-model";
import { previewOrder, type PreviewItem } from "./theme-live-preview-model";
import { PageCanvas } from "./theme-page-canvas";
import { ThemePreviewBar } from "./theme-preview-bar";
import { useThemeLivePreview } from "./use-theme-live-preview";
import { applyPreview, type ThemePreview as LivePreviewOf } from "@/lib/theme-preview";
import { changeSummary } from "./theme-change-summary";
import { ThemeStrip } from "./theme-strip";
import { stripItems } from "./theme-strip-model";
import type { BrowseFilter } from "./theme-browse-model";
import { useFavouriteThemes } from "@/hooks/use-favourite-themes";
import { appliedThemeId } from "@/lib/theme-favourites";
import { accentReadout, cardColour, colourRoles } from "./theme-contrast";
import { getKeepBackground, setKeepBackground } from "./theme-keep-background";
import { burnInOf, packParts, protectionMissing, protectionText } from "./theme-pack-model";
import { BurnInRow } from "./theme-parts";
import { ColourRoles } from "./theme-roles";
import { useImportedPacks } from "./use-imported-packs";
import { THEMES_UNREAD, UnreadNotice } from "./unread-notice";
import type { PackImporterHandle } from "./user-packs";

const UserPacks = lazy(() => import("./user-packs"));
import { appliedToast, appliedToScreensToast, lookToast, paletteToast, paletteUsedBy, resetToast, savedToast, unknownColoursToast, waitingWay } from "./theme-messages";
import { PalettePicker } from "./theme-palette-picker";
import { BackgroundPicker } from "./theme-part-pickers";
import { SwitchThemePicker } from "./theme-pickers";
import { ThemePreview } from "./theme-preview";
import { ALL_TOKENS, type TokenRow } from "./theme-rows";
import { ThemeScopeBar } from "./theme-scope-bar";
import { ThemeToastRow, useThemeToast } from "./theme-toast";
import {
  backgroundLabel,
  cardKind,
  cardName,
  cornersPx,
  kindLine,
  otherUses,
  radiusPx,
  resetText,
  themeCounts,
  themeLinkOf,
  updateBarText,
  usedByText,
  previewFit,
  type ThemeDrill,
  type ThemeLink,
} from "./theme-view-model";
import { themeTarget, type AppearancePresetsApi } from "./use-appearance-presets";

interface ThemeEditorProps {
  config: DashboardConfig;
  /** The scope the studio holds (a page scope whose page is gone reads as the screen). */
  scope: ThemeScope;
  /** The screen and page the level control names. */
  profileId: string;
  pageId: string;
  onPick: (scope: ThemeScope, profileId: string, pageId: string) => void;
  setConfig: HistorySetter;
  navigateTo: (target: NavTarget) => void;
  /** The last link: Theme opens the place it names. */
  navRequest?: NavRequest;
  /** The palette's "Go to setting": open the section and focus the row whenever `seq` changes. */
  jumpTo?: { id: string; key?: string; seq: number };
  presets: AppearancePresetsApi;
  /** The studio's undo (the toast row's Undo). */
  onUndo: () => void;
  /** Edit with a widget selected (the preview's Open in Edit). */
  onOpenZone: (profileId: string, pageId: string, zoneId: string) => void;
}

const FONTS = FONT_CATALOG.map((f) => ({ value: f.id, label: f.label }));

/** Customise is the page; Browse is a view the header's Browse themes opens (Back to Customise returns). */
type ThemeView = "customise" | "browse";

/** How long an Import waits for the importer's chunk to load. */
const IMPORTER_WAIT_MS = 4000;

/** How long a section a link opened stays outlined. */
const FLASH_MS = 1200;

/** The last link request Theme acted on (it outlives a remount, so a stale one is not replayed). */
let handledNav = 0;
/** The last palette jump Theme acted on: Theme mounts lazily, after the jump is asked for, and must still act on it once. */
let handledJump: ThemeEditorProps["jumpTo"];

/** Each section's help text under its rows (SPEC §4.3.2). */
const HELP: Partial<Record<ThemeCard["id"], string>> = {
  colors: "These come from the theme's palette. Change one and the theme counts as edited.",
  type: "Text of the widgets. The page font is under Basics: it isn't part of a theme, so switching themes keeps it.",
  spacing: "Corners and density are quick changes of the theme, above.",
  surface: "The theme and its cards are chosen above.",
};

/** The theme row (Skin) is the theme card's; Surface & border shows the skin section's other rows. */
const PART_KEYS = new Set(["lookId"]);

/** A row of the two-level data, inset like a setting row. */
const DataRow = ({ children }: { children: ReactNode }) => <div className="py-0.75 pl-4 pr-2.5">{children}</div>;

/**
 * Theme: the theme of a level. The header holds the title, the level picker (‹screen› · whole screen, or a page), Browse
 * themes (Back to Customise while it is open) and the ⋯ menu. Customise: the preview of the screen's pages as the kiosk
 * draws them with a quick switch under it, and on the right the theme card, Basics and Advanced (or a picker drilled into:
 * template themes, Palette, Background). Browse themes: the filters, the groups of cards and the detail pane.
 */
export function ThemeEditor({ config, scope: requested, profileId, pageId, onPick, setConfig, navigateTo, navRequest, jumpTo, presets, onUndo, onOpenZone }: ThemeEditorProps) {
  const profile = config.profiles.find((p) => p.id === profileId) ?? config.profiles[0];
  const page = profile.pages.find((pg) => pg.id === pageId) ?? profile.pages[0];
  const scope = validScope(profile, requested);
  const at = atOfScope(scope, profile.id);
  const target = themeTarget(at);
  const twoLevel = at.level === "page" ? undefined : at;
  const { sources } = useSensorCatalog();
  const [drill, setDrill] = useState<ThemeDrill>("main");
  const [open, setOpen] = useState<string | null>(null);
  const [view, setView] = useState<ThemeView>("customise");
  // The pack importer mounts with the first Browse or Import, and stays (its report outlives the view).
  const [packsOn, setPacksOn] = useState(false);
  const openBrowse = () => {
    setPacksOn(true);
    setView("browse");
  };
  // Ctrl K's Import a pack, Save as new theme and Apply to other screens…: the ⋯ menu opens what they name.
  const [menuRequest, setMenuRequest] = useState<ThemeMenuRequest>();
  // Ctrl K's "Browse themes: favourites": Browse opens on that filter.
  const [openFilter, setOpenFilter] = useState<{ filter: BrowseFilter; seq: number }>();
  const favourites = useFavouriteThemes();
  const [lite, setLite] = useState(false);
  // Keep my background: remembered per screen on this PC, not saved with it.
  const [keep, setKeepNow] = useState(() => getKeepBackground(profile.id));
  useEffect(() => setKeepNow(getKeepBackground(profile.id)), [profile.id]);
  const setKeep = (on: boolean) => {
    setKeepBackground(profile.id, on);
    setKeepNow(on);
  };
  const imported = useImportedPacks();
  const importer = useRef<PackImporterHandle>(null);
  // A page has no palette or background of its own: their pickers close when the level moves to a page.
  useEffect(() => {
    if (at.level === "page") setDrill((d) => (d === "palette" || d === "background" ? "main" : d));
  }, [at.level]);
  const [flash, setFlash] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const columnRef = useRef<HTMLElement>(null);
  // A picker, and Main again after it, open at the top.
  useEffect(() => {
    columnRef.current?.scrollTo({ top: 0 });
  }, [drill]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const { toast, show, dismiss } = useThemeToast(config);
  // The page the preview draws: the level's, until another page of the screen is picked there.
  const [previewId, setPreviewId] = useState<string>();
  useEffect(() => setPreviewId(undefined), [page.id]);
  const previewPage = profile.pages.find((pg) => pg.id === previewId) ?? page;
  // The template looks come in their own chunk (they pull in the whole template catalog).
  const [templates, setTemplates] = useState<readonly TemplatePresetGroup[]>();
  useEffect(() => {
    void import("@/lib/screen-templates/template-presets").then((m) => setTemplates(m.THEME_LIST_GROUPS));
  }, []);
  const rows = useMemo(() => (templates ? templateThemeRows(templates) : undefined), [templates]);
  const templatePresets = useMemo(() => templates?.flatMap((g) => g.presets) ?? [], [templates]);
  const templatePalettes = useMemo(() => themePalettes(templatePresets), [templatePresets]);

  const openSection = (id: string) => {
    setDrill("main");
    setOpen(id);
    setFlash(id);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setFlash(null), FLASH_MS);
  };
  const follow = (link: ThemeLink | undefined) => {
    if (link) setView("customise");
    if (link?.drill) setDrill(link.drill);
    else if (link?.section) openSection(link.section);
    const anchor = link?.anchor;
    if (anchor) requestAnimationFrame(() => requestAnimationFrame(() => focusNavTarget(document, { view: "theme", section: anchor })));
  };

  // A link ("Edit Screen ↗", a LinkRow, Change a section…) opens its place; useNavFocus focuses it.
  useEffect(() => {
    if (!navRequest || navRequest.seq <= handledNav || navRequest.target.view !== "theme") return;
    handledNav = navRequest.seq;
    const asked = navRequest.target.section;
    if (asked === "favourites") {
      setOpenFilter({ filter: "favourites", seq: navRequest.seq });
      openBrowse();
      return;
    }
    if (asked === "browse") return openBrowse();
    if (asked === "import" || asked === "save-new" || asked === "apply-screens") {
      setView("customise");
      if (asked === "import") setPacksOn(true);
      setMenuRequest({ what: asked === "import" ? "import" : asked === "save-new" ? "save" : "apply", seq: navRequest.seq });
      return;
    }
    if (asked === "update") return void (saved && updateTheme(saved.id));
    follow(themeLinkOf(navRequest.target.section));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navRequest?.seq]);

  // The palette's "Go to setting": the section opens, then the row takes the cursor.
  useEffect(() => {
    if (!jumpTo || jumpTo === handledJump) return;
    handledJump = jumpTo;
    const link = themeLinkOf(jumpTo.id);
    follow(link);
    if (!link?.section) return;
    const id = link.section;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const section = document.querySelector(`[data-nav-section="${CSS.escape(id)}"]`);
        section?.scrollIntoView({ block: "nearest", behavior: scrollBehavior() });
        if (jumpTo.key)
          section?.querySelector<HTMLElement>(`[data-setting-key="${CSS.escape(jumpTo.key)}"] :is(input, select, textarea, button)`)?.focus({ preventScroll: true });
      })
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jumpTo?.seq]);

  const pick = (level: ThemeAt["level"], toProfile: string, toPage: string) =>
    onPick(level === "screen" ? { kind: "profile" } : { kind: "page", pageId: toPage }, toProfile, toPage);
  /** Another level of this screen with a section open (a chip's Edit ‹level› ↗). */
  const goTo = (level: ThemeAt["level"], card: ThemeCard) => {
    pick(level, profile.id, page.id);
    openSection(card.id);
  };

  // The widget-style rows: the level's values over the levels below it.
  const appearance = scopeAppearance(config, profile, scope);
  const values = scopeLookValues(appearance, scope.kind);
  const key = (what: string) => `theme:${profile.id}:${scopeId(scope)}:${what}`;
  const edit = (fn: (v: ModuleSettings) => ModuleSettings, what: string) => setConfig((c) => withValuesAt(c, at, fn), key(what));
  // an accent picked takes along the colours a Look variant derived from the old one (its text and secondary text)
  const variantLooks = useVariantLooks();
  const shownAt: ModuleSettings = { ...values.inherited, ...values.own };
  const writeLook = (patch: ModuleSettings, what: string) => {
    const derived = derivedFor(variantLooks, shownAt, patch.accent);
    setConfig((c) => (derived ? withAccentAt(c, at, patch, shownAt, derived) : withLookAt(c, at, patch)), key(what));
  };
  const fields: FieldsApi = {
    values,
    shown: (k, def) => shownValue(values, k, def),
    onChange: (k, v, editKey) => {
      const derived = k === "accent" ? derivedFor(variantLooks, shownAt, v) : undefined;
      if (!derived) return edit((s) => ({ ...s, [k]: v }), editKey ?? k);
      setConfig((c) => withAccentAt(c, at, { accent: v }, shownAt, derived, (c2, a, patch) => withValuesAt(c2, a, (s) => ({ ...s, ...patch }))), key(editKey ?? k));
    },
    onPatch: (patch) => edit((s) => ({ ...s, ...patch }), Object.keys(patch).join()),
    onClear: (keys) => edit((s) => dropKeys(s, new Set(keys)) ?? {}, "clear"),
    // A page edits only the sections it changes (a following Widget colors inside a changed Colors is the screen's).
    readOnly:
      scope.kind === "page"
        ? (def) => {
            const sec = rowSection(def);
            return sec !== undefined && page.widgetTheme?.follow?.[sec] !== false;
          }
        : undefined,
  };
  const effective = shownValues(values, THEME_EDITOR_SETTINGS);
  const sections = visibleSections(allSections({ kind: "theme", scope: scope.kind }), (def) => isVisible(def, effective));
  // What below the level doesn't follow it; values a theme wrote into widgets are the theme's (owner rule).
  const exceptions = differencesOf(exceptionsOf(config, at));
  const theme = resolveTheme(profile);
  // the colours `theme` gives while the screen's own theme can't be read are the built-in ones: shown, never saved
  const unknown = coloursUnknown(profile);
  const wornId = shownLookId(profile);
  const waiting = isWaitingLook(wornId) ? wornId : undefined;
  const background = profile.background;
  const font = resolveFont(profile);
  const fontLabel = FONTS.find((f) => f.value === font)?.label ?? font;
  const levelName = at.level === "screen" ? profile.name : page.name;
  const shownStyle: ModuleSettings = { ...values.inherited, ...values.own };
  // The theme the level shows (unknown ids draw Classic), and its name.
  const lookId = lookIdOf(appearance);
  const lookName = lookNameOf(lookId);
  const pack = usePack(lookId);
  const [look, setLook] = useState<Look>();
  useEffect(() => {
    let live = true;
    void loadLook(lookId).then((l) => live && setLook(l ?? undefined), () => live && setLook(undefined));
    return () => {
      live = false;
    };
  }, [lookId]);

  // The theme applied here, where else it is used, and what changed since (the card, the Update bar, the chips).
  // an installed pack's pick is a theme to Reset to, as a template's is (the pack presets Browse applies)
  const packPresets = useMemo(() => imported.packs.map((k) => lookPreset({ id: k.id, name: k.name, description: "" })), [imported.packs]);
  const knownPresets = useMemo(() => [...templatePresets, ...packPresets], [templatePresets, packPresets]);
  const state = themeState(config, target, knownPresets);
  const uses = state.applied ? themeUses(config, state.applied.id) : [];
  const others = otherUses(uses, target);
  const kind = cardKind(state);
  // A page with no theme of its own shows its screen's: it follows it.
  const shownState = at.level === "page" && !state.applied ? themeState(config, themeTarget({ level: "screen", profileId: profile.id }), templatePresets) : state;
  const name = cardName(shownState);
  const updateText = updateBarText(state, others);
  const palette = paletteName(theme.tokens, config.palettes, templatePalettes, effective.accent);
  const saved = state.theme && kind === "saved" ? state.theme : undefined;
  const { count: changeCount, what: changeWhat } = changeSummary(state);
  const isPack = PACK_IDS.has(lookId);
  const kindLabel = kind === "saved" ? kindLine(state, others, levelName) : `${isPack ? "Theme pack" : "Theme"}${kind === "custom" || kind === "deleted" ? " · not saved" : ""}`;
  const fromName = at.level === "page" ? profile.name : name;
  // The theme's cards and the colours the level shows on them: the readout and the roles.
  const nativeMode = look?.modes.supported[0];
  const knobMode = nativeMode ? modeOf(values, nativeMode) : undefined;
  // Cards: Theme draws the card from the level's tokens, whatever the look's own surface is.
  const themeCard = hslToHex(theme.tokens.card);
  const cardHex = knobValue(values, "surface") === "theme" ? themeCard : cardColour(look, knobMode ?? nativeMode, themeCard);
  const roleRows = colourRoles(look, knobMode ?? nativeMode, (k) => knobValue(values, k), cardHex);
  const accentRow = roleRows[0];
  const readout = accentRow.swatches[0] ? accentReadout(accentRow.swatches[0], cardHex, name) : undefined;
  const general = resolveGeneral(config, profile);
  const parts = packParts(pack, look);

  // One object while the look is unchanged, so the look card's thumbnail draws once (not on each slider step).
  const preview = useStablePreset({ id: "current", name, description: "", theme: theme.tokens, radius: theme.radius, style: themedOf(shownStyle), ...(background ? { background } : {}) });
  const applyPreset = (p: AppearancePreset, keepBackground: boolean) => {
    live.cancel();
    // A level with no snapshot has nothing of its own: the pick replaces its look.
    const replaced = !state.applied;
    const kept = replaced ? 0 : state.own.length;
    const widgets = widgetsKeepingAfter(applyThemeToLevel(config, p, target, { keepBackground }), at, p);
    const released = at.level === "page" ? [] : pagesReleased(config, at.profileId);
    presets.apply(p, at, keepBackground);
    setDrill("main");
    const background = at.level !== "page" && !keepBackground && p.background !== undefined;
    show({
      ...appliedToast(p.name, at.level, { replaced, background, kept, widgets }, profile.name, released),
      ...(kept > 0 ? { reset: { label: `Reset to ${p.name}`, run: () => resetTo(p, p.name) } } : {}),
      ...(widgets > 0 ? { follow: { label: "Make them follow", run: () => setConfig((c) => followAll(c, widgetsKeeping(c, at, p))) } } : {}),
    });
  };
  /** A gallery Look: its id, the level's own colors, corners and fine-tune kept (one undo step). */
  const pickLook = (p: AppearancePreset, keepBackground: boolean) => {
    live.cancel();
    const released = at.level === "page" ? [] : pagesReleased(config, at.profileId);
    presets.applyLook(p, at, keepBackground);
    const background = at.level !== "page" && !keepBackground && p.background !== undefined;
    show({ ...lookToast(p.name, at.level, background, profile.name, released), reset: { label: `Reset to ${p.name}`, run: () => resetTo(p, p.name) } });
  };
  /** The screens a screen's theme can go on as well (Apply to other screens…, beside Save and in Saved and template themes). */
  const otherScreens =
    at.level === "screen" && state.theme ? config.profiles.filter((p) => p.id !== profile.id).map((p) => ({ id: p.id, name: p.name, size: `${p.width}×${p.height}` })) : undefined;
  /** The screen's theme on it and the ticked screens: one change, one undo step. */
  const applyToScreens = (profileIds: readonly string[], keepBackground: boolean) => {
    if (!state.theme) return;
    presets.applyToScreens(state.theme, [profile.id, ...profileIds], keepBackground);
    setDrill("main");
    show(appliedToScreensToast(state.theme.name, profileIds.length + 1, keepBackground));
  };
  const resetTo = (p: AppearancePreset, themeName: string) => {
    live.cancel();
    presets.reset(p, at);
    show(resetToast(themeName, at.level, levelName, profile.name));
  };
  const updateTheme = (id: string) => (unknown ? show(unknownColoursToast(waiting)) : presets.update(id, at));
  const saveTheme = (themeName: string) => {
    if (unknown) return show(unknownColoursToast(waiting));
    presets.save(at, themeName, true);
    show(savedToast(themeName, "theme"));
  };

  /** The live preview's Apply: at the level as Switch theme does, or on every screen in one change (one undo step). */
  const applyLive = (item: PreviewItem, p: LivePreviewOf) => {
    if (p.scope.kind !== "all") return item.look ? pickLook(item.preset, p.keepBackground) : applyPreset(item.preset, p.keepBackground);
    setConfig((c) => applyPreview(c, p));
    setDrill("main");
    show(appliedToScreensToast(item.name, config.profiles.length, p.keepBackground));
  };
  const order = useMemo(() => previewOrder(presets.presets, imported.packs, GALLERY_IDS), [presets.presets, imported.packs]);
  // A card picked (or hovered) is drawn without applying it: the config as Apply would leave it.
  const live = useThemeLivePreview({ config, at, keepBackground: keep, order, onApply: applyLive });
  const itemOf = (i: BrowseItem): PreviewItem => ({ id: i.id, name: i.name, preset: i.preset, look: i.kind !== "saved" });
  const shownConfig = live.config ?? config;
  const shownProfile = shownConfig.profiles.find((p) => p.id === profile.id) ?? profile;
  const shownPage = shownProfile.pages.find((pg) => pg.id === previewPage.id) ?? previewPage;
  // Browse's detail draws the previewed page across its width (with Compare, the two frames one above the other).
  const detailScale = previewFit(338, live.compare ? 190 : 380, profile);
  // The strip under the preview: favourites, the applied theme, packs, plain and saved themes.
  const appliedId = appliedThemeId(state.applied?.id, presets.presets.map((p) => p.id), lookId);
  const strip = useMemo(
    () => stripItems(order, imported.packs.map((k) => k.id), favourites.ids, appliedId),
    [order, imported.packs, favourites.ids, appliedId]
  );
  const allCount = GALLERY_IDS.length + presets.presets.length + imported.packs.length;

  const sectionRows = (s: InspectorSection, only?: (k: string) => boolean) => {
    const split = splitMore(s);
    const keep = (def: (typeof s.settings)[number]) => !PART_KEYS.has(def.key) && (only?.(def.key) ?? true);
    const field = (def: (typeof s.settings)[number]) => <SettingField key={def.key} def={def} fields={fields} sources={sources} />;
    const more = split.more.filter(keep);
    return (
      <>
        {split.rows.filter(keep).map(field)}
        <MoreRows storeKey={moreKey("theme", s.id)} count={more.length}>
          {more.map(field)}
        </MoreRows>
      </>
    );
  };

  const tokenRow = ([k, label]: TokenRow) => (
    <InlineRow key={k} label={label}>
      <ColorPill
        value={hslToHex(theme.tokens[k])}
        label={label}
        onChange={(v) => twoLevel && setConfig((c) => withToken(c, twoLevel, k, hexToHsl(v)), key(`token:${k}`))}
      />
    </InlineRow>
  );

  /** A section's rows: Colors in its three groups and the 19 tokens, Text with the page font, the rest as they are. */
  const rowsOf = (card: ThemeCard): ReactNode => {
    const secs = card.sections.flatMap((id) => sections.filter((s) => s.id === id));
    if (card.id === "colors") {
      const widget = secs.find((s) => s.id === "colors");
      const roles = secs.find((s) => s.id === "palette");
      const status = new Set(["ok", "warn", "crit"]);
      return (
        <>
          {twoLevel && (
            <div className="px-5">
              <InlineRow label="Palette">
                <span className="min-w-0 truncate text-caption text-ui-3">{palette}</span>
                <Button small onClick={() => setDrill("palette")}>
                  Change
                </Button>
              </InlineRow>
            </div>
          )}
          <ColourRoles
            rows={roleRows}
            from={fromName}
            against={`${name}'s cards`}
            isSet={(keys) => keys.some((k) => values.own?.[k] !== undefined)}
            onReset={(keys) => fields.onClear([...keys])}
          />
          {widget && (
            <>
              <RowsLabel>Widget colors</RowsLabel>
              {sectionRows(widget)}
            </>
          )}
          {roles && (
            <>
              <RowsLabel>Status</RowsLabel>
              {sectionRows(roles, (k) => status.has(k))}
              <RowsLabel>Series colors</RowsLabel>
              {sectionRows(roles, (k) => !status.has(k))}
            </>
          )}
          {twoLevel && (
            <MoreRows storeKey={moreKey("theme", "tokens")} count={ALL_TOKENS.length} label={`More · all ${ALL_TOKENS.length} color tokens`}>
              {unknown ? (
                <p role="status" className="px-5 py-2 text-caption text-ui-3">
                  {waiting
                    ? `A change to the theme these colors come from was cut short, so it isn't in use and they can't be changed. Its copies were kept. ${waitingWay(waiting)}`
                    : "The theme these colors come from can't be read right now. They can be changed once it's back, or pick another theme."}
                </p>
              ) : (
                <DataRow>{ALL_TOKENS.map(tokenRow)}</DataRow>
              )}
            </MoreRows>
          )}
        </>
      );
    }
    return (
      <>
        {card.id === "motion" && pack?.motion && (
          <MotionKnobs
            motion={pack.motion}
            values={values}
            from={fromName}
            fx={profile.performance?.fx}
            screen={profile.name}
            locked={at.level === "page" && isLocked(appearance, "motion") ? `Locked by ${profile.name}` : undefined}
            onSet={(patch) => setConfig((c) => withLookAt(c, at, patch), key(`knob:${Object.keys(patch).join()}`))}
            onClear={(keys) => setConfig((c) => withKnobReset(c, at, keys), key(`knob-reset:${keys.join()}`))}
            onLevel={(fx) => setConfig((c) => withScreenPerformance(c, profile.id, { fx }), key("motion-level"))}
          />
        )}
        {card.id === "motion" && effective.smoothing === "smooth" && (
          <SmoothOffNote
            screens={smoothOffScreens(config).filter((s) => s.id === profile.id)}
            onOpenScreen={(id) => navigateTo({ view: "screens", profileId: id, section: "performance" })}
          />
        )}
        {secs.map((s, i) => (
          <Fragment key={s.id}>
            {secs.length > 1 && i > 0 && <RowsLabel>{s.id === "border" ? "Border" : s.title}</RowsLabel>}
            {sectionRows(s)}
          </Fragment>
        ))}
      </>
    );
  };

  const chips = THEME_CARDS.map((card) => fineTuneChip(config, at, card, state));
  const advanced = advancedCounts(chips);

  const renderSection = (card: ThemeCard, i: number) => {
    const chip = chips[i];
    const parent = resolveInheritance(config, card.sections[0], at);
    const locked = cardLocked(config, profile.id, card);
    const pageLocked = at.level === "page" && chip.state === "locked";
    return (
      <FineTuneRow
        key={card.id}
        card={card}
        chip={chip}
        summary={fineTuneSummary(card.id, effective, { paletteName: palette, fontLabel })}
        parentText={valueText(card.sections[0], parent.parentValue)}
        open={open === card.id}
        onToggle={() => setOpen(open === card.id ? null : card.id)}
        lock={
          at.level === "screen" && card.lockable
            ? { on: locked, screen: profile.name, onToggle: () => setConfig((c) => withCardLock(c, profile.id, card, !locked), key(`lock:${card.id}`)) }
            : undefined
        }
        keptOverride={pageLocked && card.sections.some((sec) => page.widgetTheme?.follow?.[sec] === false)}
        overrides={widgetOverrides(exceptions, card)}
        changedCount={card.sections.flatMap((sec) => SECTION_KEYS[sec]).filter((k) => values.own?.[k] !== undefined).length}
        help={HELP[card.id]}
        onChange={chip.state === "inherited" ? () => setConfig((c) => customiseCard(c, at, card)) : undefined}
        onReset={() => setConfig((c) => resetFineTune(c, at, card, state))}
        onJump={chip.from && chip.state !== "custom" && chip.state !== "base" ? () => goTo("screen", card) : undefined}
        flash={flash === card.id}
      >
        {rowsOf(card)}
      </FineTuneRow>
    );
  };

  const lockedAll = allLocked(profile.widgetTheme);
  const toMain = () => setDrill("main");

  const column = (): ReactNode => {
    switch (drill) {
      case "themes":
        return (
          <SwitchThemePicker
            saved={presets.presets}
            rows={rows}
            currentId={state.applied?.id}
            counts={themeCounts(presets.presets.length, rows ?? [])}
            usedBy={(id) => usedByText(themeUses(config, id))}
            onApply={applyPreset}
            otherScreens={otherScreens}
            onApplyToScreens={applyToScreens}
            onRename={presets.rename}
            onDuplicate={presets.duplicate}
            onDelete={presets.remove}
            onSaveCurrent={saveTheme}
            onBack={toMain}
            keep={keep}
            onKeep={setKeep}
          />
        );
      case "palette":
        return (
          <PalettePicker
            current={theme.tokens}
            currentAccent={effective.accent}
            saved={config.palettes ?? []}
            themes={templatePalettes}
            usedBy={(tokens) => paletteUsedBy(paletteUsers(config, tokens))}
            onBack={toMain}
            onPick={(paletteLabel, colors) => {
              if (!twoLevel) return;
              setConfig((c) => withTokens(c, twoLevel, colors.tokens, colors.accent, (v, to) => derivedFor(variantLooks, v, to)));
              toMain();
              show(paletteToast(paletteLabel));
            }}
            onRename={(id, n) => setConfig((c) => renamePalette(c, id, n))}
            onDuplicate={(id) => setConfig((c) => duplicatePalette(c, id, uid("palette")))}
            onDelete={(id) => setConfig((c) => deletePalette(c, id))}
            onSaveCurrent={(n) => {
              if (unknown) return show(unknownColoursToast(waiting));
              setConfig((c) => savePalette(c, uid("palette"), n, theme.tokens, effective.accent));
              show(savedToast(n, "palette"));
            }}
          />
        );
      case "background":
        return (
          <BackgroundPicker
            value={background}
            themes={state.theme?.background}
            tokens={theme.tokens}
            onChange={(bg) => twoLevel && setConfig((c) => withBackgroundAt(c, twoLevel, bg), key("background"))}
            copyLabel={`${profile.name} › Background`}
            profileId={profile.id}
            onOpenLibrary={() => navigateTo({ view: "library", tab: "yours" })}
            onBack={toMain}
            keep={keep}
            onKeep={setKeep}
          />
        );
      case "main": {
        // A page's corners are its own knob; a screen's are the one control over both stores (L48).
        const corners = twoLevel
          ? {
              px: cornersPx(knobValue(values, "radius"), theme.radius),
              custom: Math.abs(theme.radius - (state.theme?.radius ?? DEFAULT_RADIUS)) > 1e-6 || knobCustom(values, "corners"),
              // At the theme's own corners both stores are cleared, so nothing is left holding a value that changes nothing.
              set: (px: number) =>
                setConfig((c) => (px === radiusPx(state.theme?.radius ?? DEFAULT_RADIUS) ? resetCorners(c, twoLevel, state.theme?.radius) : withCorners(c, twoLevel, px)), key("corners")),
              reset: () => setConfig((c) => resetCorners(c, twoLevel, state.theme?.radius), key("corners-reset")),
            }
          : {
              px: cornersPx(knobValue(values, "radius"), theme.radius),
              custom: knobCustom(values, "corners"),
              set: (n: number) => setConfig((c) => withLookAt(c, at, { radius: String(n) }), key("corners")),
              reset: () => setConfig((c) => withKnobReset(c, at, ["radius"]), key("corners-reset")),
            };
        const pageCustom = at.level === "page" && THEME_CARDS.some((card) => cardSet(config, at, card));
        const toggleFollow = () =>
          setConfig((c) => THEME_CARDS.reduce((acc, card) => (pageCustom ? resetCard(acc, at, card) : customiseCard(acc, at, card)), c), key(pageCustom ? "follow-again" : "own-theme"));
        return (
          <>
            <ThemeLookCard
              preview={preview}
              name={name}
              kindLine={kindLabel}
              changes={{ count: changeCount, what: changeWhat }}
              note={at.level === "page" ? `From ${profile.name} · ${page.name} ${pageCustom ? "has its own sections" : "follows it"}` : undefined}
              onChange={openBrowse}
              reset={state.theme ? { name, onReset: () => resetTo(state.theme!, name) } : undefined}
              update={updateText && saved ? { name, text: updateText, onUpdate: () => updateTheme(saved.id) } : undefined}
              brings={isPack ? parts : []}
            />
            <LookKnobs
              title="Basics"
              region="Basics"
              values={values}
              from={fromName}
              locked={at.level === "page" ? lockedKnobs(appearance, profile.name) : undefined}
              onSet={(patch) => writeLook(patch, `knob:${Object.keys(patch).join()}`)}
              onClear={(keys) => setConfig((c) => withKnobReset(c, at, keys), key(`knob-reset:${keys.join()}`))}
              onVariant={(keys, values) => setConfig((c) => withVariantAt(c, at, keys, values), key("knob:variant"))}
              corners={corners}
              accentNote={
                readout && (
                  <p role="status" data-testid="accent-contrast" className="flex items-start gap-2 rounded-ui-md border border-ui-subtle bg-ui-panel px-3 py-2 text-caption text-ui-2">
                    <Info className={cn("mt-0.5 h-3.5 w-3.5 shrink-0", readout.low ? "text-ui-warn" : "text-ui-3")} aria-hidden />
                    <span>
                      <span className="font-ui-mono text-ui-1">{readout.text.split(" ")[0]}</span> {readout.text.split(" ").slice(1).join(" ")}
                    </span>
                  </p>
                )
              }
              extra={
                <ThemeBasicsRows
                  own={twoLevel !== undefined}
                  screen={profile.name}
                  font={font}
                  fontLabel={fontLabel}
                  fonts={FONTS}
                  onFont={(v) => twoLevel && setConfig((c) => withPageFont(c, twoLevel, v as GeneralFont), key("font"))}
                  background={backgroundLabel(background)}
                  onChangeBackground={() => setDrill("background")}
                />
              }
            />
            <AdvancedHeader
              heading="Advanced"
              from={fromName}
              fromCount={advanced.from}
              setCount={advanced.set}
              follow={at.level === "page" ? { own: pageCustom, page: page.name, screen: profile.name, onToggle: toggleFollow } : undefined}
            />
            {THEME_CARDS.flatMap((card, i) => [
              renderSection(card, i),
              ...(card.id === "motion"
                ? [
                    <BurnInRow
                      key="burnin"
                      burnIn={burnInOf(pack)}
                      needsCare={protectionMissing(pack, general) || (pack?.burnIn !== undefined && pack.burnIn !== "static-safe")}
                      protection={protectionText(general)}
                      onChangeProtection={() => navigateTo({ view: "screens", profileId: profile.id, section: "advanced", control: "pixel-shift" })}
                    />,
                  ]
                : []),
            ])}
          </>
        );
      }
    }
  };

  // The importer is a lazy chunk the editor mounts on the first Import or Browse: a click before it has loaded waits for it (a few seconds at most) rather than doing nothing.
  const pickPack = (what: "folder" | "zip", until = performance.now() + IMPORTER_WAIT_MS) => {
    setPacksOn(true);
    if (importer.current) importer.current.pick(what);
    else if (performance.now() < until) requestAnimationFrame(() => pickPack(what, until));
  };
  const removePack = (id: string) => {
    const worn = lookUses(config, id);
    if (worn > 0) setConfig((c) => withoutLookId(c, id), key("remove-pack"));
    return worn;
  };
  /** A theme package leaves the package store; what wore it goes back to Classic, as for a removed pack. */
  const removeThemePackage = async (id: string, name: string) => {
    try {
      const { removePackage } = await import("@/components/marketplace/marketplace-api");
      const { packageThemes, registerPackageThemes } = await import("@/looks/package-themes");
      // the copy the card shows: the server removes no other (one that can't be read is listed without a manifest)
      const shown = imported.packs.find((p) => p.id === id);
      const manifestSha256 = shown?.unreadable ? undefined : packageThemes().find((t) => t.id === id)?.manifestSha256;
      await removePackage({ id, origin: shown?.package === "folder" ? "unpacked" : "import", manifestSha256 });
      await registerPackageThemes();
      const worn = removePack(id);
      show({ title: `Removed ${name}`, sub: worn > 0 ? `${worn} ${worn === 1 ? "place that wore it is" : "places that wore it are"} Classic again` : "It was the only copy; the Marketplace can install it again" });
    } catch (e) {
      show({ title: `Couldn't remove ${name}`, sub: e instanceof Error ? e.message : String(e) });
    }
    await imported.refresh();
  };

  return (
    // data-toast: while the theme message shows, the scrolling columns pad their foot so their last row can scroll clear of it
    <div data-toast={toast ? "" : undefined} className="group/theme relative flex min-h-0 min-w-0 flex-1 flex-col bg-ui-app font-ui">
      <PageBar>
        <BarTitle title="Theme" />
        <ThemeScopeBar config={config} at={at} profile={profile} page={page} onPick={pick} />
        <BarFill />
        {view === "browse" ? (
          <Button icon={<ArrowLeft aria-hidden />} onClick={() => setView("customise")}>
            Back to Customise
          </Button>
        ) : (
          <Button onClick={openBrowse}>
            Browse themes <span className="text-ui-hint">{allCount}</span>
          </Button>
        )}
        <ThemeMenu
          saveName={kind === "template" ? `${name} copy` : `My ${lookName}`}
          onSave={saveTheme}
          update={updateText && saved ? { name, text: updateText, onUpdate: () => updateTheme(saved.id) } : undefined}
          reset={state.theme ? { name, text: resetText(name, state.own.length, at.level, levelName), onReset: () => resetTo(state.theme!, name) } : undefined}
          importOff={imported.off}
          onImport={pickPack}
          onRename={saved ? (n) => presets.rename(saved.id, n) : undefined}
          onDuplicate={saved ? () => presets.duplicate(saved.id) : state.theme ? () => presets.saveCopy(state.theme!) : undefined}
          onDelete={saved ? () => presets.remove(saved.id) : undefined}
          apply={state.theme && otherScreens && otherScreens.length > 0 ? { name: state.theme.name, screens: otherScreens, onApply: (ids) => applyToScreens(ids, keep) } : undefined}
          lock={at.level === "screen" ? { on: lockedAll, screen: profile.name, onToggle: () => setConfig((c) => withLockAll(c, profile.id, !lockedAll), key("lock-all")) } : undefined}
          request={menuRequest}
        />
      </PageBar>
      {(packsOn || view === "browse") && !imported.off && (
        <div className="shrink-0 px-7 pt-3 empty:hidden max-sm:px-3">
          <Suspense fallback={null}>
            <UserPacks ref={importer} onChange={() => void imported.refresh()} onRemove={removePack} compact={view !== "browse"} />
          </Suspense>
        </div>
      )}
      {toast && (
        // Out of the flow, in the bottom-right corner of the preview column (the panel is 95 wide), like a toast: it moves nothing
        // and covers none of the preview's controls (page tabs, Full / Lite, zoom), the theme strip above it or, once scrolled, the
        // last rows of a column, which scroll clear of it (data-toast). Only the card takes clicks; the empty width passes them through.
        <div className="pointer-events-none absolute bottom-4 left-7 right-102 z-20 flex justify-end max-sm:inset-x-3">
          <div className="pointer-events-auto w-fit max-w-md">
            <ThemeToastRow toast={toast} onUndo={onUndo} onDismiss={dismiss} />
          </div>
        </div>
      )}
      <div className={cn("shrink-0 px-7 max-sm:px-3", live.shown && "pt-3")}>
        <ThemePreviewBar
          live={live}
          screenName={profile.name}
          pageName={page.name}
          keepBackground={keep}
          onKeepBackground={setKeep}
          onLevel={(level) => pick(level, profile.id, page.id)}
        />
      </div>
      {view === "browse" ? (
        <ThemeBrowse
          levelName={levelName}
          currentLookId={lookId}
          currentPresetId={state.applied?.id}
          saved={presets.presets}
          packs={imported.packs}
          refusedPacks={imported.refused}
          pendingPacks={imported.pending}
          packsOff={imported.off}
          onRetryPacks={imported.unread ? () => void imported.refresh() : undefined}
          importer={importer}
          onRemovePackage={(id, name) => void removeThemePackage(id, name)}
          keepBackground={keep}
          onApply={(p, keepBackground, isLook) => (isLook ? pickLook(p, keepBackground) : applyPreset(p, keepBackground))}
          onPreview={(p, isLook) => {
            live.preview(order.find((o) => o.preset.id === p.id) ?? { id: p.id, name: p.name, preset: p, look: isLook });
            setView("customise");
          }}
          previewId={live.shown?.id}
          onPreviewCard={(i) => live.preview(itemOf(i))}
          onHoverCard={(i) => live.hover(i && itemOf(i))}
          onVisible={live.setVisible}
          favourites={favourites.ids}
          onFavourite={favourites.toggle}
          openFilter={openFilter}
          canvas={
            live.config && (
              <div className="flex flex-col gap-3">
                {live.compare && <PageCanvas config={config} profile={profile} at={at} pageId={previewPage.id} scale={detailScale} label="Now" />}
                <PageCanvas config={live.config} profile={shownProfile} at={at} pageId={previewPage.id} scale={detailScale} label={live.compare ? "Preview" : `On ${profile.name}`} />
              </div>
            )
          }
          onCustomise={() => setView("customise")}
          onDuplicate={(item) => (item.kind === "saved" ? presets.duplicate(item.id) : presets.saveCopy(item.preset))}
          onRename={presets.rename}
          onDelete={presets.remove}
          onTemplates={() => {
            setView("customise");
            setDrill("themes");
          }}
          templatesText={themeCounts(presets.presets.length, rows ?? [])}
        />
      ) : (
        /* On a phone the preview and the column stack, and the page scrolls. */
        <div className="flex min-h-0 flex-1 max-sm:flex-col max-sm:overflow-y-auto">
          <main className="flex min-w-0 flex-1 flex-col items-start overflow-y-auto bg-ui-app px-7 py-5 group-data-toast/theme:scroll-pb-24 group-data-toast/theme:pb-24 max-sm:shrink-0 max-sm:overflow-visible max-sm:p-4">
            <ThemePreview
              config={shownConfig}
              at={at}
              profile={shownProfile}
              page={shownPage}
              onPage={setPreviewId}
              levelName={levelName}
              differences={live.shown ? [] : exceptions}
              compare={live.shown && live.compare ? { config, profile } : undefined}
              lite={lite}
              onLite={setLite}
              footer={
                <>
                  {imported.unread && (
                    <UnreadNotice className="pb-3" onRetry={() => void imported.refresh()}>
                      {THEMES_UNREAD}
                    </UnreadNotice>
                  )}
                  <ThemeStrip
                    items={strip}
                    appliedId={appliedId}
                    previewId={live.shown?.id}
                    favourites={favourites.ids}
                    onFavourite={favourites.toggle}
                    onPreview={(t) => live.preview(t)}
                    onApply={(t) => (t.look ? pickLook(t.preset, keep) : applyPreset(t.preset, keep))}
                    onHover={(t) => live.hover(t)}
                    onVisible={live.setVisible}
                    allCount={allCount}
                    onAll={openBrowse}
                  />
                </>
              }
              onFollow={(list) => setConfig((c) => followAll(c, list))}
              onOpenInEdit={(pageId, zoneId) => onOpenZone(profile.id, pageId, zoneId)}
            />
          </main>
          <aside
            ref={columnRef}
            aria-label="Theme"
            className="w-95 shrink-0 overflow-y-auto border-l border-ui-subtle bg-ui-chrome text-ui-2 max-sm:w-full max-sm:overflow-visible max-sm:border-b max-sm:border-l-0"
          >
            <InspectorChromeProvider value={{ mode: "docked" }}>{column()}</InspectorChromeProvider>
          </aside>
        </div>
      )}
    </div>
  );
}
