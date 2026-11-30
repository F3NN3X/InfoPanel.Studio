// A scripted widget's checked tree (schema.ts), drawn with the widget kit: the same Metric, Ring, Bar, Spark and Stat the built-in
// widgets use, inside the same shell, so skins, Look tokens, pack CSS and treatments apply to it unchanged. Text is always set as
// text, never as markup.
import type { CSSProperties, ReactNode } from "react";
import { Bar, Icon, Metric, Ring, Spark, Stat, TONES } from "../kit";
import type { Child, Node } from "./schema";

const TEXT_SIZE = { xs: "text-micro", sm: "text-caption", md: "text-sm", lg: "text-title", xl: "text-xl" } as const;
const ALIGN = { start: "flex-start", center: "center", end: "flex-end", stretch: "stretch" } as const;
const JUSTIFY = { start: "flex-start", center: "center", end: "flex-end", between: "space-between" } as const;

function kids(c: Child[]): ReactNode[] {
  // Index keys: a tree is redrawn whole on each answer, and its shape rarely changes between two.
  return c.map((x, i) => <Draw key={i} node={x} />);
}

function Draw({ node }: { node: Child }): ReactNode {
  if (typeof node === "string") return node;
  return drawNode(node);
}

function drawNode(n: Node): ReactNode {
  switch (n.t) {
    case "fragment":
      return <>{kids(n.c)}</>;
    case "text": {
      const style: CSSProperties = n.tone ? { color: TONES[n.tone] } : {};
      const cls = [TEXT_SIZE[n.size ?? "md"], n.muted ? "text-[color:var(--w-muted)]" : "text-[color:var(--w-fg)]", n.bold ? "font-semibold" : "", n.mono ? "font-mono" : "", "tabular-nums min-w-0 truncate"];
      return (
        <span className={cls.join(" ")} style={style}>
          {kids(n.c)}
        </span>
      );
    }
    case "box":
      return (
        <div
          className="flex min-h-0 min-w-0"
          style={{
            flexDirection: n.dir === "row" ? "row" : "column",
            gap: n.gap ?? 8,
            alignItems: n.align ? ALIGN[n.align] : undefined,
            justifyContent: n.justify ? JUSTIFY[n.justify] : undefined,
            flex: n.grow ? "1 1 0%" : undefined,
            flexWrap: n.wrap ? "wrap" : undefined,
          }}
        >
          {kids(n.c)}
        </div>
      );
    case "grid":
      return (
        <div className="grid min-h-0 min-w-0" style={{ gridTemplateColumns: `repeat(${n.cols}, minmax(0, 1fr))`, gap: n.gap ?? 8 }}>
          {kids(n.c)}
        </div>
      );
    case "metric":
      return <Metric value={n.value} unit={n.unit} label={n.label} sub={n.sub} scale={n.scale ?? "md"} t={n.tone ?? "ok"} />;
    case "ring":
      return (
        <Ring value={n.value} max={n.max} t={n.tone ?? "ok"} className="h-full max-h-28">
          {n.c.length > 0 ? kids(n.c) : null}
        </Ring>
      );
    case "bar":
      return <Bar value={n.value} max={n.max} t={n.tone ?? "ok"} />;
    case "spark":
      return <Spark values={n.values} min={n.min} max={n.max} fill={n.fill} className="min-h-0 flex-1" />;
    case "stat":
      return <Stat label={n.label} value={n.value} unit={n.unit} />;
    case "icon":
      return <Icon name={n.name} />;
  }
}

/** A tree's body. */
export function ScriptedBody({ body }: { body: Child }) {
  // The shell's body box, as a built-in widget's content fills it: a column the tree's `grow` boxes share.
  return (
    <div className="flex h-full min-h-0 flex-col">
      <Draw node={body} />
    </div>
  );
}
