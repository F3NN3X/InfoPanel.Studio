import { Button } from "@/components/ui/button";
import { Field, FIELD_BOX, SelectField } from "@/components/ui/field";
import { SHAPE_CLASSES } from "@/lib/infopanel/templates/layout";
import { profileGap, profilePadding } from "@/lib/profile-grid";
import { cn } from "@/lib/utils";
import { BAR_FIELD, PanelHead, Pick, Row } from "./bar-fields";
import { CONTROL_HELP } from "./help-text";
import { parseCells, parseSpacing, type QaState } from "./params";
import { SCREEN_LAYOUTS, SCREEN_SIZES, screenPage, type ScreenBuild } from "./screens";

const NUMBER = "h-7 w-18 px-2 text-caption";
const sizeOf = (s: { width: number; height: number }) => `${s.width}x${s.height}`;

/** The Screen popover: the screen view's layout, page, panel size, grid and spacing (`screen=`, `page=`, `size=`, `cells=`, `spacing=`). */
export function ScreenPanel({ state, built, onChange }: { state: QaState; built: ScreenBuild | null; onChange: (patch: Partial<QaState>) => void }) {
  const profile = built && !("refused" in built) ? built.profile : undefined;
  const cells = parseCells(state.cells) ?? (profile && { cols: profile.cols, rows: profile.rows });
  const spacing = parseSpacing(state.spacing) ?? (profile && { gap: profileGap(profile), padding: profilePadding(profile, true) });
  const known = SCREEN_SIZES.some((s) => sizeOf(s) === state.size);
  return (
    <div className="w-88 space-y-2">
      <PanelHead title="Screen" line="Draws the widgets as a screen holds them, in place of their sizes: one page at its native size." />
      <Pick id="screen" value={state.screen} options={SCREEN_LAYOUTS.map((l) => l.id)} label={(id) => SCREEN_LAYOUTS.find((l) => l.id === id)?.name ?? id} blank="None" onChange={(screen) => onChange({ screen, page: "" })} />
      {state.screen && (
        <>
          <Row id="page">
            <SelectField aria-label={CONTROL_HELP.page.name} className={BAR_FIELD} disabled={!profile} value={profile ? String(screenPage(profile, state.page).n) : ""} onChange={(e) => onChange({ page: e.target.value })} options={profile ? profile.pages.map((p, i) => ({ value: String(i + 1), label: `${i + 1} · ${p.name}` })) : []} />
          </Row>
          <Row id="size">
            <select aria-label={CONTROL_HELP.size.name} className={cn(FIELD_BOX, "max-w-full cursor-pointer px-2.5", BAR_FIELD)} value={state.size} onChange={(e) => onChange({ size: e.target.value })}>
              <option value="">Own size</option>
              {state.size && !known && <option value={state.size}>{state.size.replace("x", "×")}</option>}
              {SHAPE_CLASSES.map((shape) => (
                <optgroup key={shape} label={shape}>
                  {SCREEN_SIZES.filter((s) => s.shape === shape).map((s) => (
                    <option key={sizeOf(s)} value={sizeOf(s)}>
                      {`${s.width}×${s.height}${s.hint ? ` · ${s.hint}` : ""}`}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </Row>
          <Row id="cells" as="div">
            <span className="flex items-center gap-1.5">
              <Field mono type="number" min={1} aria-label="Columns" className={NUMBER} disabled={!cells} value={cells?.cols ?? ""} onChange={(e) => cells && onChange({ cells: `${Number(e.target.value) || cells.cols}x${cells.rows}` })} />
              <span className="text-ui-3">×</span>
              <Field mono type="number" min={1} aria-label="Rows" className={NUMBER} disabled={!cells} value={cells?.rows ?? ""} onChange={(e) => cells && onChange({ cells: `${cells.cols}x${Number(e.target.value) || cells.rows}` })} />
              <Button small disabled={!state.cells} onClick={() => onChange({ cells: "" })}>
                Own
              </Button>
            </span>
          </Row>
          <Row id="spacing" as="div">
            <span className="flex items-center gap-1.5">
              <Field mono type="number" min={0} aria-label="Gap in px" title="Gap" className={NUMBER} disabled={!spacing} value={spacing?.gap ?? ""} onChange={(e) => spacing && onChange({ spacing: `${Number(e.target.value) || 0},${spacing.padding}` })} />
              <Field mono type="number" min={0} aria-label="Padding in px" title="Padding" className={NUMBER} disabled={!spacing} value={spacing?.padding ?? ""} onChange={(e) => spacing && onChange({ spacing: `${spacing.gap},${Number(e.target.value) || 0}` })} />
              <Button small disabled={!state.spacing} onClick={() => onChange({ spacing: "" })}>
                Own
              </Button>
            </span>
          </Row>
          {built && "refused" in built && <p className="text-micro text-ui-danger-text">{built.refused}</p>}
        </>
      )}
    </div>
  );
}
