import type { ReactNode } from "react";
import { Toggle } from "@/components/ui/toggle";
import { BACKGROUND_DEFAULTS, withBackgroundType, type BackgroundType, type PageBackground } from "@/lib/appearance";
import type { ThemeTokens } from "@/lib/theme";
import { cn } from "@/lib/utils";
import { BackgroundEditor } from "./background-editor";
import { PickerShell } from "./theme-pickers";
import { BackgroundSwatch } from "./theme-swatches";

/** A 2-column tile: its 72 px preview, name and tag; ringed when it is the current one. */
export function Tile({ name, tag, title, selected, disabled, onPick, children }: { name: string; tag?: string; title?: string; selected: boolean; disabled?: boolean; onPick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onPick}
      title={title}
      disabled={disabled}
      aria-pressed={selected}
      className="flex min-w-0 flex-col gap-1 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ui-accent disabled:cursor-not-allowed disabled:opacity-40"
    >
      <div className={cn("h-18 w-full overflow-hidden rounded-lg border bg-background text-foreground", selected ? "border-ui-accent ring-1 ring-ui-accent" : "border-ui-strong hover:border-ui-hover-edge")}>{children}</div>
      <span className="truncate text-body font-medium text-ui-1">{name}</span>
      {tag && <span className="-mt-1 text-micro text-ui-hint">{tag}</span>}
    </button>
  );
}

export const GRID = "grid grid-cols-2 gap-3 px-4 pb-4 pt-1";

/** The kinds the Background picker offers besides the theme's own. */
const KINDS: { type: BackgroundType; label: string }[] = [
  { type: "color", label: "Solid" },
  { type: "gradient", label: "Gradient" },
  { type: "image", label: "Image" },
];

interface BackgroundPickerProps {
  value: PageBackground | undefined;
  /** The applied theme's background, when it has one ("This theme's"). */
  themes?: PageBackground;
  tokens: ThemeTokens;
  onChange: (bg: PageBackground) => void;
  copyLabel: string;
  profileId: string;
  onOpenLibrary: () => void;
  onBack: () => void;
  /** Keep my background, for this screen: a theme applied later leaves the background alone. */
  keep: boolean;
  onKeep: (keep: boolean) => void;
}

/**
 * The Background picker (SPEC §4.3.3): This theme's · Solid · Gradient · Image, then today's background editor for
 * the kind chosen (a video is picked there too), and Keep my background.
 */
export function BackgroundPicker({ value, themes, tokens, onChange, copyLabel, profileId, onOpenLibrary, onBack, keep, onKeep }: BackgroundPickerProps) {
  const bg = value ?? { type: "none" as const };
  const sample = (type: BackgroundType): PageBackground =>
    type === "color" ? { type, color: BACKGROUND_DEFAULTS.color } : type === "gradient" ? { type, gradient: { ...BACKGROUND_DEFAULTS.gradient } } : { type, color: BACKGROUND_DEFAULTS.color };
  return (
    <PickerShell title="Background" help={'Part of the theme. When you switch themes, the background only changes if "Include background" is ticked.'} onBack={onBack}>
      <div className={GRID}>
        <Tile
          name="This theme's"
          tag={themes ? undefined : "The theme has none"}
          disabled={!themes}
          selected={themes !== undefined && JSON.stringify(themes) === JSON.stringify(value)}
          onPick={() => themes && onChange({ ...themes })}
        >
          <BackgroundSwatch bg={themes} tokens={tokens} className="relative block h-full w-full" />
        </Tile>
        {KINDS.map((k) => (
          <Tile key={k.type} name={k.label} selected={bg.type === k.type || (k.type === "image" && bg.type === "video")} onPick={() => onChange(withBackgroundType(bg, k.type))}>
            <BackgroundSwatch bg={bg.type === k.type ? bg : sample(k.type)} tokens={tokens} className="relative block h-full w-full" />
          </Tile>
        ))}
      </div>
      <div className="flex items-center justify-between gap-3 px-4 pb-4">
        <span className="flex min-w-0 flex-col">
          <span className="text-body text-ui-1">Keep my background</span>
          <span className="text-caption text-ui-3">{keep ? "On: a theme you apply leaves your background" : "Off: a theme with a background replaces yours"}</span>
        </span>
        <Toggle checked={keep} label="Keep my background" onChange={onKeep} />
      </div>
      {bg.type !== "none" && (
        <div className="px-1 pb-4">
          <BackgroundEditor value={bg} types={["none", "color", "gradient", "image", "video"]} onChange={onChange} copyLabel={copyLabel} profileId={profileId} onOpenLibrary={onOpenLibrary} />
        </div>
      )}
    </PickerShell>
  );
}
