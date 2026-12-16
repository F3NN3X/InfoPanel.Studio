/**
 * A native screen template's thumbnail, as the New wizard and the Library show it: a live picture of the template
 * made for the size (`template-shots.tsx`; until it is taken, a plan of its zones on the template's own background and accent), so what
 * the card shows is the screen it makes. Loaded with its step, never in the first bundle.
 */
import { useMemo, useState } from "react";
import { backgroundLayers } from "@/lib/appearance";
import { cn } from "@/lib/utils";
import { instantiate } from "@/lib/screen-templates/instantiate";
import type { ScreenTemplate } from "@/lib/screen-templates/kit";
import { iconFor } from "@/widgets/core/icons";
import { ALL_MODULES } from "../studio/studio-modules";
import { useInView, useTemplateShot } from "./template-shots";

const iconOf = (module: string) => iconFor(ALL_MODULES.find((m) => m.id === module)?.icon);
const titleOf = (module: string) => ALL_MODULES.find((m) => m.id === module)?.title ?? module;

interface ScreenTemplateThumbProps {
  template: ScreenTemplate;
  variant: string;
  width: number;
  height: number;
  /** The selected card: its picture is taken before the others'. */
  first?: boolean;
}

/** The template made for the size in a palette: its picture once taken (fading in), until then its first page drawn as its zones. */
export function ScreenTemplateThumb({ template, variant, width, height, first }: ScreenTemplateThumbProps) {
  const [ref, inView] = useInView<HTMLDivElement>();
  const shot = useTemplateShot(template, variant, width, height, inView, first);
  const [loaded, setLoaded] = useState<string | null>(null);
  const profile = useMemo(() => instantiate(template, { name: template.name, variant, width, height }).profile, [template, variant, width, height]);
  const palette = template.variants?.find((v) => v.id === variant);
  const background = palette?.background ?? template.look.background;
  const bg = background ? backgroundLayers(background) : null;
  const style = { ...template.look.style, ...palette?.style };
  const accent = typeof style.accent === "string" ? style.accent : "#a1a1aa";
  return (
    <div ref={ref} aria-hidden className="absolute inset-0 overflow-hidden" style={bg?.fill}>
      {bg?.media && <div className="absolute inset-0" style={bg.media} />}
      {bg?.overlay && <div className="absolute inset-0" style={bg.overlay} />}
      <div
        className="absolute inset-[4%] grid gap-0.5"
        style={{ gridTemplateColumns: `repeat(${profile.cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${profile.rows}, minmax(0, 1fr))` }}
      >
        {profile.pages[0].placements.map((z) => {
          const Icon = iconOf(z.module);
          return (
            <div
              key={z.id}
              title={titleOf(z.module)}
              className="grid min-h-0 min-w-0 place-items-center rounded-4 border"
              style={{ gridColumn: `${z.colStart} / span ${z.colSpan}`, gridRow: `${z.rowStart} / span ${z.rowSpan}`, borderColor: `${accent}55`, background: `${accent}14` }}
            >
              <Icon className="h-[min(14px,60%)] w-[min(14px,60%)]" style={{ color: accent }} strokeWidth={1.75} />
            </div>
          );
        })}
      </div>
      {shot && (
        <img
          src={shot}
          alt=""
          decoding="async"
          draggable={false}
          onLoad={() => setLoaded(shot)}
          className={cn("absolute inset-0 h-full w-full object-cover transition-opacity duration-150", loaded === shot ? "opacity-100" : "opacity-0")}
        />
      )}
    </div>
  );
}
