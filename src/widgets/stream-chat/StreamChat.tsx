import { useRef, useState, type SubmitEvent } from "react";
import { chatRefusal, chatSend, useChat, type ChatBadge, type ChatPlatform } from "@/lib/chat";
import type { ModuleSettings } from "@/modules/types";
import { Widget, shell, fmt, Icon, Chip, Dot, Empty, hue, STATUS_INK, type ShellProps } from "../kit";
import { canSend, mentions, mergeChat, nameHue, platformsOf, sendTarget, type ChatSource } from "./merge";
import { useWholeRows } from "./whole-rows";
import { useExtras } from "../time-hooks";
import { meta } from "./meta";

export { meta };

export interface StreamChatProps extends ShellProps {
  look?: ModuleSettings;
  /** Which chats to show (default Twitch). */
  source?: ChatSource;
  /** Where a typed message goes when the source is both (default Twitch). */
  sendTo?: ChatPlatform;
  /** Messages naming `@name` are tinted; default the signed-in Twitch login. */
  highlight?: string;
  /** The send box (default on); it shows only while sending can work. */
  showInput?: boolean;
  textSize?: "sm" | "md" | "lg";
  /** How many of the latest messages (default 60). */
  maxMessages?: number;
  /** Name colours: the platform's own (default) or ones turned from the accent. */
  nameColors?: "platform" | "accent";
}

/**
 * A chatter's own colour as a name that reads on the card: its hue and chroma, its lightness held to what reads on the card's tone
 * (`color-scheme`, which the contract sets on the card): at most 0.48 on a light card, at least 0.72 on a dark one (Twitch allows any colour).
 */
export const readableName = (c: string): string => `light-dark(oklch(from ${c} min(l, 0.48) c h), oklch(from ${c} max(l, 0.72) c h))`;

const BADGE_COLOR: Record<Exclude<ChatBadge, "">, string> = { mod: STATUS_INK.ok, vip: STATUS_INK.warn, broadcaster: STATUS_INK.crit, sub: "var(--w-accent)" };
const TAG: Record<ChatPlatform, string> = { twitch: "TW", youtube: "YT" };
const TITLE: Record<ChatSource, string> = { twitch: "Twitch chat", youtube: "YouTube chat", both: "Stream chat" };

export default function StreamChat(p: StreamChatProps) {
  const chat = useChat();
  const { twitch, youtube } = useExtras();
  const readOnly = chatRefusal.use();
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const source = p.source ?? "twitch";
  const msgs = mergeChat(chat.messages, source, p.maxMessages ?? 60);
  useWholeRows(list, 3, msgs.length > 0);
  const from = platformsOf(source);
  const viewers = (from.includes("twitch") && twitch?.signedIn ? twitch.viewers : 0) + (from.includes("youtube") && youtube?.signedIn ? youtube.viewers : 0);
  const live = (from.includes("twitch") && twitch?.live === true) || (from.includes("youtube") && youtube?.live === true);
  const target = sendTarget(source, p.sendTo);
  const sending = canSend({ enabled: p.showInput !== false, refused: readOnly, target, twitch, youtube, chat });
  const highlight = p.highlight?.trim() || (source === "youtube" ? youtube?.channel : twitch?.login) || "";
  const signedIn = (from.includes("twitch") && twitch?.signedIn === true) || (from.includes("youtube") && youtube?.signedIn === true);
  const title = p.title ?? TITLE[source];
  const last = msgs[msgs.length - 1];
  // counts edits of the draft: a send clears it only when nothing was typed since it left (typing the same text again is an edit)
  const edits = useRef(0);
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  const send = async (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (inFlight.current) return;
    const text = draft.trim();
    if (!text) return;
    const sent = edits.current;
    inFlight.current = true;
    setPending(true);
    setError("");
    try {
      const res = await chatSend(target, text);
      if (res.ok) {
        if (edits.current === sent) {
          edits.current += 1;
          setDraft("");
        }
      } else setError(res.message);
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  };
  return (
    <Widget
      {...shell(p)}
      title={title}
      icon="forum"
      right={
        <Chip>
          <Dot ok={live} />
          {fmt(viewers)} watching
        </Chip>
      }
      compact={{ label: title, value: viewers, sub: last ? `${last.user}: ${last.text}` : "No messages", icon: "forum", kind: "value" }}
    >
      {({ size }) => {
        const fs = p.textSize === "lg" ? 15.5 : p.textSize === "sm" ? 12 : size === "lg" ? 14.5 : 13;
        return (
          <div data-part="body" className="flex h-full min-h-0 flex-col gap-2">
            {!msgs.length ? (
              <div className="min-h-0 flex-1">
                <Empty icon="forum" label={signedIn ? "No messages yet" : `Sign in to ${source === "youtube" ? "YouTube" : "Twitch"} in Settings › Connections`} />
              </div>
            ) : (
              // Newest at the bottom; only whole messages show, and the top one fades out.
              <div ref={list} className="flex min-h-0 flex-1 flex-col justify-end gap-0.75 overflow-hidden" style={{ maskImage: "linear-gradient(to bottom, transparent 0, #000 18px)", WebkitMaskImage: "linear-gradient(to bottom, transparent 0, #000 18px)" }}>
                {msgs.map((m) => (
                  <div
                    key={m.id}
                    className="shrink-0 break-words rounded-md px-1.5 py-px leading-snug"
                    data-mention={mentions(m.text, highlight) || undefined}
                    style={{ fontSize: fs, background: mentions(m.text, highlight) ? "color-mix(in oklab, var(--w-accent) 14%, transparent)" : undefined }}
                  >
                    {m.badge && <span role="img" aria-label={m.badge} title={m.badge} className="mr-1.5 inline-block h-[0.8em] w-[0.8em] rounded-3 align-[-0.05em]" style={{ background: BADGE_COLOR[m.badge] }} />}
                    {source === "both" && <span className="mr-1.5 rounded bg-w-wash-2 px-1 align-[0.1em] text-[0.68em] font-semibold text-w-muted">{TAG[m.platform]}</span>}
                    <span className="font-semibold" data-theme-data={p.nameColors !== "accent" && m.color ? "the chatter's own colour" : undefined} style={{ color: p.nameColors !== "accent" && m.color ? readableName(m.color) : hue(nameHue(m.user)) }}>
                      {m.user}
                    </span>
                    <span className="text-w-fg"> {m.text}</span>
                  </div>
                ))}
              </div>
            )}
            {sending && error && (
              <div role="alert" className="shrink-0 truncate px-1 text-caption" style={{ color: STATUS_INK.crit }}>
                {error}
              </div>
            )}
            {sending && (
              <form onSubmit={(e) => void send(e)} aria-busy={pending} className="flex h-11 shrink-0 items-center gap-2 rounded-lg bg-w-wash pl-3 pr-1">
                <input
                  value={draft}
                  maxLength={target === "youtube" ? 200 : 500}
                  aria-label="Chat message"
                  onChange={(e) => {
                    edits.current += 1;
                    setError("");
                    setDraft(e.target.value);
                  }}
                  placeholder={source === "both" ? `Send to ${target === "youtube" ? "YouTube" : "Twitch"}` : "Send a message"}
                  className="min-w-0 flex-1 bg-transparent text-body text-w-fg outline-none placeholder:text-w-faint"
                />
                <button type="submit" aria-label="Send" disabled={!draft.trim() || pending} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md disabled:opacity-40" style={{ color: "var(--w-accent)" }}>
                  <Icon name="send" className="text-display" />
                </button>
              </form>
            )}
          </div>
        );
      }}
    </Widget>
  );
}
