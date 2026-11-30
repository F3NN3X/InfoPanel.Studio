import { useEffect, useRef, useState } from "react";
import { FIELD, ToggleRow } from "@/components/studio/setting-rows";
import type { Deck, DeckAction, DeckResult, DeckStatus, StreamDeckLink, StreamDeckState } from "@/lib/streamdeck";
import { cn } from "@/lib/utils";
import type { StatusTone } from "./connection-status";
import { BUTTON } from "./obs-block";

export interface StreamDeckBlockProps {
  /** The server's Stream Deck state (`useStreamDeck`). */
  state: StreamDeckState;
  /** Whether that state is live (`useStreamDeckLink`); unset counts as live. */
  link?: StreamDeckLink;
  /** Turns the connection on or off; resolves to whether the server kept it. */
  onEnable: (enabled: boolean) => Promise<boolean>;
  act: (body: DeckAction) => Promise<DeckResult>;
}

/** Shape first, hue second: ready a dot, waiting a diamond, error a square, off an empty ring. */
const DOT: Record<DeckStatus, string> = {
  off: "rounded-full border border-zinc-500",
  absent: "rounded-full border border-zinc-500",
  connecting: "rotate-45 rounded-[1px] bg-amber-400",
  pairing: "rotate-45 rounded-[1px] bg-amber-400",
  ready: "rounded-full bg-emerald-400",
  error: "rounded-2 bg-red-400",
};
const WORDS: Record<DeckStatus, string> = {
  off: "Off",
  absent: "The Stream Deck app isn't running",
  connecting: "Connecting",
  pairing: "Waiting for pairing",
  ready: "Ready",
  error: "Error",
};

/** The one line for the whole connection: the furthest state any device has reached, or that it isn't known now. */
export function overall(state: StreamDeckState, link: StreamDeckLink): string {
  if (link === "lost") return "The dashboard server isn't answering";
  if (link === "connecting") return "Connecting to the dashboard server";
  if (!state.enabled) return "Off";
  if (state.devices.length === 0) return "On · add a device to connect";
  for (const s of ["ready", "pairing", "error", "connecting"] as const) if (state.devices.some((d) => d.status === s)) return WORDS[s];
  return WORDS.absent;
}

/** The tone for `overall`'s line: green once a device is ready, grey when off or empty, amber for anything else. */
export function overallTone(state: StreamDeckState, link: StreamDeckLink): StatusTone {
  if (link === "lost") return "warn";
  if (link === "connecting" || !state.enabled) return "idle";
  return state.devices.some((d) => d.status === "ready") ? "ok" : state.devices.length === 0 ? "idle" : "warn";
}

/** A device's name, edited in place: saved on Enter or when the field is left. */
function NameField({ deck, act, onError }: { deck: Deck; act: StreamDeckBlockProps["act"]; onError: (message: string) => void }) {
  const [draft, setDraft] = useState(deck.name);
  useEffect(() => setDraft(deck.name), [deck.name]);
  const commit = async () => {
    const name = draft.trim();
    if (!name || name === deck.name) return setDraft(deck.name);
    const res = await act({ op: "rename", device: deck.id, name });
    if (!res.ok) {
      onError(res.error ?? "Couldn't rename the device");
      setDraft(deck.name);
    }
  };
  return (
    <input
      aria-label={`Name of ${deck.name}`}
      value={draft}
      maxLength={40}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => void commit()}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      className={cn(FIELD, "h-(--ui-h-control) min-w-0 flex-1")}
    />
  );
}

/**
 * The Stream Deck connection: on or off, the pairing code to confirm in the Stream Deck app, and the virtual decks the
 * dashboard holds there (one per widget). Everything but the switch goes straight to the server's act route.
 */
export function StreamDeckBlock({ state, link = "open", onEnable, act }: StreamDeckBlockProps) {
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [forgetting, setForgetting] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  // The row swaps for the question, so the focused Forget button is gone: put focus on the safe answer.
  useEffect(() => {
    if (confirming) cancelRef.current?.focus();
  }, [confirming]);
  const run = async (body: DeckAction) => {
    const res = await act(body);
    setError(res.ok ? "" : (res.error ?? "The server refused"));
    return res;
  };
  const showCode = state.enabled && state.pairingCode !== "" && !state.devices.some((d) => d.status === "ready");
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between text-caption font-semibold text-ui-1">
        Stream Deck
        <span className="text-micro font-normal text-ui-4">{overall(state, link)}</span>
      </div>
      <ToggleRow
        label="Connect to the Stream Deck app"
        hint="The dashboard server adds virtual decks to the Stream Deck app, one per Elgato Stream Deck widget"
        value={state.enabled}
        onChange={(on) => void onEnable(on).then((ok) => setError(ok ? "" : "Couldn't save the change"))}
      />
      {showCode && (
        <div className="space-y-1.5">
          <div role="group" aria-label="Pairing code" className="font-mono text-stat font-semibold tracking-[0.3em] text-ui-1">
            {state.pairingCode}
          </div>
          <button type="button" className={BUTTON} onClick={() => void run({ op: "pair" })}>
            Pair
          </button>
          <p className="text-micro leading-snug text-ui-4">Confirm the same code in the Stream Deck app. It only asks when a freshly started Stream Deck app meets a new client.</p>
        </div>
      )}
      <div role="list" aria-label="Stream Deck devices" className="space-y-1.5">
        {state.devices.map((d) => (
          <div key={d.id} role="listitem" className="space-y-1">
            <div className="flex items-center gap-2">
              <span aria-hidden="true" className={cn("h-2 w-2 shrink-0", DOT[d.status])} />
              <NameField deck={d} act={act} onError={setError} />
              <span className="shrink-0 text-micro text-ui-3">{WORDS[d.status]}</span>
              <span className="shrink-0 text-micro tabular-nums text-ui-4">
                {d.cols}×{d.rows}
              </span>
              {confirming === d.id ? null : (
                <button type="button" className={BUTTON} onClick={() => setConfirming(d.id)}>
                  Forget
                </button>
              )}
            </div>
            {d.error && state.enabled && <p className="m-0 pl-4 text-micro text-s-red">{d.error}</p>}
            {confirming === d.id && (
              <div role="alert" className="flex flex-wrap items-center gap-2 pl-4 text-caption text-ui-3">
                <span>Forget {d.name}? A widget using it will ask for another device.</span>
                <button
                  type="button"
                  className={BUTTON}
                  disabled={forgetting}
                  onClick={async () => {
                    setForgetting(true);
                    const res = await run({ op: "forget", device: d.id });
                    setForgetting(false);
                    setConfirming(null);
                    setNote(res.ok && res.data?.appDevice === "kept" ? `${d.name} is forgotten here, but the Stream Deck app may still list it. Delete it there.` : "");
                  }}
                >
                  Confirm forget
                </button>
                <button ref={cancelRef} type="button" className={BUTTON} onClick={() => setConfirming(null)}>
                  Cancel
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
      {note && (
        <p role="status" className="m-0 text-caption text-ui-3">
          {note}
        </p>
      )}
      <div className="flex gap-2">
        <button type="button" className={BUTTON} onClick={() => void run({ op: "create" })}>
          Add device
        </button>
      </div>
      {error && (
        <p role="alert" className="m-0 text-caption text-s-red">
          {error}
        </p>
      )}
    </div>
  );
}
