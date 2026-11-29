import { ChangedDot } from "../changed-dot";
import { SET_HERE, type SettingState } from "../settings-model";

/** The tooltip of a value its section does not use: it is stored, but the section follows the theme. */
const IGNORED = "Changed here but not used (its section follows the theme)";

/**
 * A row's mark before its label: a filled dot where the widget's own value differs from the theme (Reset on hover; a value
 * the screen overrides counts too), nothing otherwise, in a slot of the same width so the labels stay aligned.
 */
export function SourceDot({ state, onReset, label }: { state: SettingState; onReset?: () => void; label: string }) {
  if (state === "ignored") return <span role="img" aria-label={IGNORED} title={IGNORED} className="block h-1.75 w-1.75 shrink-0 rounded-full shadow-[inset_0_0_0_1.5px_var(--ui-warn)]" />;
  return <ChangedDot reserve changed={SET_HERE.has(state)} label={label} onReset={onReset} />;
}
