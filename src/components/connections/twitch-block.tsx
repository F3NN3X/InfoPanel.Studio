import { useEffect, useState } from "react";
import type { TwitchState } from "@/lib/extras";
import { safeActivateUrl, type PendingSignin, type SigninResult } from "@/lib/twitch";
import { cn } from "@/lib/utils";
import { FIELD, StackRow } from "@/components/studio/setting-rows";
import { ConnectionStatus, type StatusTone } from "./connection-status";

const BUTTON = "flex h-(--ui-h-control) items-center gap-1.5 rounded-ui-sm border border-ui-default px-2.5 text-caption text-ui-2 hover:bg-ui-hover hover:text-ui-1 disabled:opacity-50";

export interface TwitchBlockProps {
  /** The server's Twitch status (`useExtras().twitch`). */
  state: TwitchState;
  /** The code to approve while a sign-in is pending (`useTwitchPending`; the extras do not carry it). */
  pending: PendingSignin | null;
  /** The chat channel saved ("" = the user's own). */
  channel: string;
  onSignin: () => Promise<SigninResult>;
  /** Cancels a sign-in under way. */
  onCancel: () => void;
  onSignout: () => void;
  /** Saves the chat channel; resolves to whether it was kept. */
  onSaveChannel: (channel: string) => Promise<boolean>;
  /** Opens a web address in the browser (the desktop app has its own way). */
  onOpen: (url: string) => void;
  /** The time now in ms; tests hold it still. */
  now?: () => number;
}

/** "m:ss" left until `at`; "0:00" once it has passed. */
export function countdown(at: number, now: number): string {
  const s = Math.max(0, Math.ceil((at - now) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** The Twitch sign-in in words and tone; `waiting` is a code shown or a sign-in the server is still polling. */
export function twitchStatus(state: TwitchState, waiting: boolean): { tone: StatusTone; text: string } {
  if (state.signedIn) return state.connected ? { tone: "ok", text: "Chat connected" } : { tone: "warn", text: "Connecting chat" };
  return waiting ? { tone: "warn", text: "Waiting for approval" } : { tone: "idle", text: "Signed out" };
}

/** The Twitch sign-in: signed out, a code to approve, or signed in with the chat channel. Knows nothing of where it is shown. */
export function TwitchBlock({ state, pending, channel, onSignin, onCancel, onSignout, onSaveChannel, onOpen, now = Date.now }: TwitchBlockProps) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState(channel);
  const [tick, setTick] = useState(now());
  useEffect(() => {
    if (!pending) return;
    setTick(now());
    const t = setInterval(() => setTick(now()), 1000);
    return () => clearInterval(t);
  }, [pending, now]);
  // the draft follows a channel the server changes, set while rendering: an effect also ran on mount, after the field was drawn, so
  // what was typed before it ran was put back to the stored channel and Save stayed disabled
  const [shownChannel, setShownChannel] = useState(channel);
  if (channel !== shownChannel) {
    setShownChannel(channel);
    setDraft(channel);
  }
  const { tone, text: status } = twitchStatus(state, pending !== null || state.pending);
  const shown = error || state.error;
  const url = safeActivateUrl(pending?.verificationUri ?? "");
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-caption font-semibold text-ui-1">
        Twitch
        <ConnectionStatus tone={tone}>{status}</ConnectionStatus>
      </div>
      {pending ? (
        <div className="space-y-1.5">
          <p className="text-micro leading-snug text-ui-4">
            Open{" "}
            <a
              href={url}
              target="_blank"
              rel="noreferrer noopener"
              className="text-ui-2 underline"
              onClick={(e) => {
                e.preventDefault();
                onOpen(url);
              }}
            >
              {url}
            </a>{" "}
            and enter this code:
          </p>
          <div role="group" aria-label="Twitch code" className="select-all text-center text-[26px] font-semibold tracking-[0.18em] text-ui-1">
            {pending.userCode}
          </div>
          <div className="flex items-center justify-between text-micro text-ui-4">
            <span>Expires in {countdown(pending.expiresAt, tick)}</span>
            <button type="button" className={BUTTON} onClick={onCancel}>
              Cancel
            </button>
          </div>
        </div>
      ) : state.signedIn ? (
        <>
          <div className="text-caption text-ui-2">
            Signed in as <span className="font-semibold">{state.login}</span>
          </div>
          <StackRow label="Chat channel" hint="Whose chat Stream Chat reads. Leave blank for your own.">
            <div className="flex gap-2">
              <input aria-label="Twitch chat channel" value={draft} placeholder={state.login} onChange={(e) => setDraft(e.target.value)} className={cn(FIELD, "h-7.5 min-w-0 flex-1")} />
              <button type="button" className={BUTTON} disabled={draft.trim() === channel} onClick={() => void onSaveChannel(draft.trim())}>
                Save
              </button>
            </div>
          </StackRow>
          <button type="button" className={BUTTON} onClick={onSignout}>
            Sign out
          </button>
        </>
      ) : (
        <button
          type="button"
          className={BUTTON}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError("");
            const res = await onSignin();
            if (!res.ok) setError(res.error);
            setBusy(false);
          }}
        >
          Sign in with Twitch
        </button>
      )}
      {shown && <p className="text-micro text-ui-danger">{shown}</p>}
    </div>
  );
}
