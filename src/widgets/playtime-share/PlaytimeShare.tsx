import { seriesColour, Widget, shell, num, fmt, rows, roomy, Num, LegendRow, useIpTag, type ShellProps } from "../kit";
import { steamKey, steamOf } from "../shared/steam-data";
import { packMarks } from "../core/t3-tokens";
import { meta } from "./meta";
import { PALETTE } from "./palette";

export { meta, PALETTE };

export interface PlaytimeShareProps extends ShellProps {
  /** Segment colours; default = accent-derived palette. */
  colors?: string[];
}

export default function PlaytimeShare(p: PlaytimeShareProps) {
  const d = p.data;
  const libOf = steamOf(d, "Library");
  const games = rows(libOf("recent-games")).map(([name, two, total]) => ({ name, two: num(two), total: num(total) }));
  const sum = games.reduce((a, g) => a + (g.two || 0), 0) || 1;
  // the slices: the card's series under a pack Look (the last, "other", a wash of its ink), else the accent turned round the wheel
  const marks = packMarks(p);
  const pal = p.colors?.length ? p.colors : marks.packLook ? PALETTE.map((c, i) => (i < 5 ? seriesColour(marks, (i + 1) as 1 | 2 | 3 | 4 | 5, c) : "color-mix(in oklab, var(--w-fg) 35%, transparent)")) : PALETTE;
  const tag = useIpTag();
  const lib = (s: string) => steamKey(d, `SteamAPI-Library.${s}`);
  return (
    <Widget
      {...shell(p)}
      title={p.title ?? "Playtime"}
      icon="stacked_bar_chart"
      studio={{ label: "Playtime · 2 weeks", value: num(libOf("recent-playtime")), d: 1, unit: "h", rows: games.map((g) => ({ n: g.name, v: `${fmt(g.two, 1)} h`, pct: (g.two / sum) * 100 })) }}
      compact={{ label: "Last 2 weeks", value: num(libOf("recent-playtime")), d: 1, unit: "h", sub: games[0]?.name, pct: ((games[0]?.two || 0) / sum) * 100 }}
    >
      {({ w, h }) => {
        // what the figures, the share bar and the lifetime line leave of the height, in 20px rows 6px apart
        const room = roomy(w, h);
        const sessions = num(libOf("recent-sessions"));
        const footer = h > 170,
          slim = h > 0 && h < 110;
        const rowsN = slim || (w > 0 && w < 150) ? 0 : Math.max(0, Math.floor((h - 99 - (footer ? 28 : 0) + 6) / 28));
        return (
          <div data-part="body" className={`flex h-full min-w-0 flex-col ${slim ? "justify-center gap-2" : "gap-3"}`}>
            {slim ? (
              <span className="flex min-w-0 items-baseline gap-1.5 whitespace-nowrap text-xs text-[color:var(--w-muted)]">
                <Num ip={tag(lib("recent-playtime"), { decimals: 1, unit: "" })} className="text-xl font-semibold leading-none text-[color:var(--w-fg)]">{fmt(num(libOf("recent-playtime")), 1)}</Num>h
                <span className="truncate">· {fmt(num(libOf("recent-sessions")))} sessions · 2 weeks</span>
              </span>
            ) : (
            <div className="flex items-end gap-6">
              <div className="flex flex-col gap-1">
                <span className="text-micro font-medium uppercase tracking-[0.06em] text-[color:var(--w-muted)]">Last 2 weeks</span>
                <span className="text-[28px]">
                  <Num ip={tag(lib("recent-playtime"), { decimals: 1, unit: "" })} className="leading-none">{fmt(num(libOf("recent-playtime")), 1)}</Num>
                  <span className="ml-1 text-sm text-[color:var(--w-muted)]">h</span>
                </span>
              </div>
              {w >= 240 && (
              <div className="flex flex-col gap-1">
                <span className="text-micro font-medium uppercase tracking-[0.06em] text-[color:var(--w-muted)]">Sessions</span>
                <span className="text-[28px]">
                  <Num ip={tag(lib("recent-sessions"), { decimals: 0, unit: "" })} className="leading-none">{fmt(num(libOf("recent-sessions")))}</Num>
                </span>
              </div>
              )}
              {room && sessions > 0 && (
              <div className="flex flex-col gap-1">
                <span className="text-micro font-medium uppercase tracking-[0.06em] text-[color:var(--w-muted)]">Avg session</span>
                <span className="text-[28px]">
                  <Num className="leading-none">{fmt(num(libOf("recent-playtime")) / sessions, 1)}</Num>
                  <span className="ml-1 text-sm text-[color:var(--w-muted)]">h</span>
                </span>
              </div>
              )}
            </div>
            )}
            <div className={`flex ${room ? "h-6" : "h-3"} w-full gap-0.5 overflow-hidden rounded-md`}>
              {games.map((g, i) => (
                <span key={g.name} title={`${g.name} · ${fmt(g.two, 1)} h`} className={room ? "flex h-full items-center justify-center overflow-hidden text-micro font-semibold leading-none first:rounded-l-md last:rounded-r-md" : "h-full first:rounded-l-md last:rounded-r-md"} style={{ flexGrow: g.two, background: pal[i % pal.length], ...(room ? { color: `oklch(from ${pal[i % pal.length]} clamp(0, (0.7 - l) * 1000, 1) 0 0)` } : null) }}>
                  {room && (g.two / sum) * 100 >= 14 && `${fmt((g.two / sum) * 100, 0)} %`}
                </span>
              ))}
            </div>
            {rowsN > 0 && (
              <ul className="flex min-h-0 flex-col gap-1.5 overflow-hidden">
                {games.slice(0, rowsN).map((g, i) => (
                  <li key={g.name}>
                    <LegendRow
                      color={pal[i % pal.length]}
                      label={<span className="text-[color:var(--w-fg)]">{g.name}</span>}
                      className="text-body"
                      value={
                        <span className="whitespace-nowrap font-normal text-[color:var(--w-muted)]">
                          <b className="font-medium text-[color:var(--w-fg)]">
                            {fmt(g.two, 1)}
                            {w >= 160 && " h"}
                          </b>
                          {room && ` · ${fmt((g.two / sum) * 100, 0)} %`}
                          {w > 300 && ` · ${fmt(g.total, 1)} h total`}
                        </span>
                      }
                    />
                  </li>
                ))}
              </ul>
            )}
            {footer && (
              <span className="mt-auto truncate text-xs text-[color:var(--w-faint)]">
                Library: {fmt(num(libOf("total-games")))} games · {fmt(num(libOf("total-playtime")))} h lifetime
              </span>
            )}
          </div>
        );
      }}
    </Widget>
  );
}
