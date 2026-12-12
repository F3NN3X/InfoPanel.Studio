import type { ModuleSettings } from "@/modules/types";
import { Widget, shell, get, num, fmt, gbStat, fmtRate, rateUnitOf, adapterOf, pretty, hue, seriesColour, Spark, Stat, Icon, Num, roomy, useHistory, useIpTag, Empty, type RateUnit, type ShellProps } from "../kit";
import { packMarks } from "../core/t3-tokens";
import { meta } from "./meta";
import { NetworkSignal } from "./NetworkSignal";

export { meta };

export interface NetworkThroughputProps extends ShellProps {
  look?: ModuleSettings;
  /** Adapter slug, e.g. "ethernet", "wifi", "tailscale"; default = busiest adapter. */
  adapter?: string;
  chart?: "overlay" | "mirrored";
  /** The session totals + utilisation row (default on). */
  showTotals?: boolean;
  /** The rolling download / upload trend (default off, as the setting). */
  sparkline?: boolean;
  /** Download / upload colours; empty = accent / violet. */
  downloadColor?: string;
  uploadColor?: string;
  /** The speeds' unit; `auto` scales bytes per second to the reading. */
  rateUnit?: RateUnit;
}

// A rate readout; called as a function so nothing is defined during render.
const rate = (dir: "down" | "up", v: number, unit: RateUnit | undefined, big: string, color: string, custom: boolean, label?: string, ip?: Record<string, string | number>) => (
  <div className="flex min-w-0 flex-col" style={{ color }}>
    <div className="flex items-center gap-1.5">
      <Icon name={dir === "down" ? "south" : "north"} className="text-title" />
      {label && <span className="text-micro font-medium uppercase tracking-[0.08em] text-[color:var(--w-muted)]">{label}</span>}
      {!label && <Num ip={ip} className={`${big} truncate font-semibold`} style={custom ? undefined : { color: "var(--w-fg)" }}>{fmtRate(v, unit)}</Num>}
    </div>
    {label && <Num ip={ip} className={`${big} truncate font-semibold`} style={custom ? undefined : { color: "var(--w-fg)" }}>{fmtRate(v, unit)}</Num>}
  </div>
);

/** The standard layout, or the `signal` one the zone's Look or Layout pick names (`meta.layouts`). */
export default function NetworkThroughput(p: NetworkThroughputProps) {
  return p.lookLayout === "signal" ? <NetworkSignal {...p} /> : <StandardNetwork {...p} />;
}

function StandardNetwork(p: NetworkThroughputProps) {
  const d = p.data;
  const id = adapterOf(d, p.adapter);
  const k = (s: string) => num(get(d, `libre.${id}_${s}`));
  const dn = k("download_speed"),
    up = k("upload_speed");
  const dH = useHistory(dn),
    uH = useHistory(up);
  const tag = useIpTag();
  // A rate is shown in the unit it has now (InfoPanel can't change it as the rate moves).
  const rateTag = (s: string, v: number) => {
    const [u, div] = rateUnitOf(v, p.rateUnit);
    return tag(`libre.${id}_${s}`, { unit: ` ${u}`, mul: 1 / div });
  };
  if (!id)
    return (
      <Widget {...shell(p)} title="Network" icon="swap_vert">
        <Empty />
      </Widget>
    );
  // outside the card's skin context: the Look's series from its T3 values
  const marks = packMarks(p);
  const dlColor = p.downloadColor || seriesColour(marks, 1, "var(--w-accent)");
  const ulColor = p.uploadColor || seriesColour(marks, 2, hue(70));
  const showTotals = p.showTotals !== false;
  const showChart = p.sparkline === true;
  const name = p.title ?? pretty(id).replace(/ {2,}/g, " ");
  return (
    <Widget
      {...shell(p)}
      title={name}
      icon="swap_vert"
      compact={(box) =>
        // a 2x1 tile has no room for the sub line: lay both speeds out instead of dropping the upload
        box.shape === "tile" && box.w >= 200 ? undefined : { label: name, value: fmtRate(dn, p.rateUnit), sub: `↑ ${fmtRate(up, p.rateUnit)}`, hist: dH, min: 0, icon: "south" }
      }
      right={<span className="tabular-nums text-[color:var(--w-muted)]">{fmt(k("network_utilization"), 1)}%</span>}
    >
      {({ size, outerW, outerH }) => {
        // 4x4: the trend is always drawn (the setting still decides the smaller spans), mirrored unless another chart is set, and the speeds are bigger
        const big = roomy(outerW, outerH);
        const chart = showChart || big;
        const mirrored = p.chart === "mirrored" || (big && !p.chart);
        const bigFig = big ? "[[data-wp-roomy]_&]:!text-[length:calc(var(--w-hero)*0.5)]" : "";
        return size === "xs" ? (
          <div className="flex h-full flex-col justify-center gap-1">
            {rate("down", dn, p.rateUnit, "text-base", dlColor, !!p.downloadColor, undefined, rateTag("download_speed", dn))}
            {rate("up", up, p.rateUnit, "text-base", ulColor, !!p.uploadColor, undefined, rateTag("upload_speed", up))}
          </div>
        ) : (
          <div data-part="body" className={`flex h-full flex-col gap-2 ${chart ? "" : "justify-center gap-4"}`}>
            <div className={`flex gap-x-8 gap-y-1 ${big ? "flex-col" : "flex-wrap"}`}>
              {rate("down", dn, p.rateUnit, `${size === "lg" ? "text-3xl" : "text-xl"} ${bigFig}`, dlColor, !!p.downloadColor, "Download", rateTag("download_speed", dn))}
              {rate("up", up, p.rateUnit, `${size === "lg" ? "text-3xl" : "text-xl"} ${bigFig}`, ulColor, !!p.uploadColor, "Upload", rateTag("upload_speed", up))}
            </div>
            {!chart ? null : mirrored ? (
              <div className={`relative flex-1 ${big ? "min-h-16" : "min-h-6"}`}>
                <Spark values={dH} min={0} max={Math.max(1, ...dH, ...uH)} color={dlColor} className="absolute inset-x-0 top-0 h-1/2" />
                <Spark values={uH} min={0} max={Math.max(1, ...dH, ...uH)} color={ulColor} className="absolute inset-x-0 bottom-0 h-1/2 -scale-y-100" />
                <div className="absolute inset-x-0 top-1/2 h-px bg-[color:var(--w-track)]" />
              </div>
            ) : (
              <div className="relative min-h-6 flex-1">
                <Spark ipKey={`libre.${id}_download_speed`} values={dH} min={0} color={dlColor} className="absolute inset-0 h-full" />
                <Spark ipKey={`libre.${id}_upload_speed`} values={uH} min={0} fill={false} color={ulColor} className="absolute inset-0 h-full" />
              </div>
            )}
            {/* at the small tier the totals give way to the chart (there is room for one) */}
            {showTotals && (size !== "sm" || !chart) && (
              <div className="grid grid-cols-3 gap-3 border-t border-[color:var(--w-track)] pt-2.5">
                <Stat label="Downloaded" {...gbStat(k("data_downloaded"))} tag={tag(`libre.${id}_data_downloaded`)} />
                <Stat label="Uploaded" {...gbStat(k("data_uploaded"))} tag={tag(`libre.${id}_data_uploaded`)} />
                <Stat label="Utilisation" value={fmt(k("network_utilization"), 2)} unit="%" tag={tag(`libre.${id}_network_utilization`)} />
              </div>
            )}
          </div>
        );
      }}
    </Widget>
  );
}
