import { useState } from "react";
import { FIELD, StackRow } from "@/components/studio/setting-rows";
import type { IntegrationsPatch, PublicIntegrations } from "@/lib/integrations";
import { STEAM_KEY_PAGE, type SteamAccount, type SteamResult, type SteamStatus } from "@/lib/steam";
import { cn } from "@/lib/utils";
import { BUTTON } from "./obs-block";
import { ConnectionStatus, type StatusTone } from "./connection-status";

/** The Save button while the form holds a change: the page's one primary action. */
const BUTTON_ACCENT = "flex h-(--ui-h-control) items-center gap-1.5 rounded-ui-sm border border-transparent bg-s-accent px-2.5 text-caption font-semibold text-s-win hover:brightness-110 disabled:opacity-50";

const PRIVATE: Record<string, string> = { games: "game details", friends: "friends list" };

export interface SteamBlockProps {
  /** The saved connection (`steam` of the integrations): the account and whether a key is saved. */
  stored: PublicIntegrations["steam"];
  /** The server's state (`useSteamStatus`); null before it answers. */
  live: SteamStatus | null;
  /** The Steam client's accounts on this PC (`fetchSteamAccounts`), the one to suggest first. */
  accounts: SteamAccount[];
  onSave: (patch: IntegrationsPatch) => Promise<boolean>;
  /** A pasted account as a SteamID64 (`resolveSteamAccount`). */
  onResolve: (input: string, key?: string) => Promise<SteamResult<{ steamId: string }>>;
  /** Starts "Sign in through Steam" (`steamSignin`). */
  onSignin: () => Promise<SteamResult<{ authUrl: string }>>;
  /** Opens a web address in the browser (the desktop app has its own way). */
  onOpen: (url: string) => void;
}

/** The Steam connection in words and tone, from what is saved and what the server says. */
export function steamStatus(stored: SteamBlockProps["stored"], live: SteamStatus | null): { tone: StatusTone; text: string } {
  if (!stored?.hasKey && !stored?.steamId) return { tone: "idle", text: "Not set up" };
  if (!stored.hasKey) return { tone: "warn", text: "Needs a Web API key" };
  if (!stored.steamId) return { tone: "warn", text: "Needs an account" };
  switch (live?.status) {
    case "ok":
      return { tone: "ok", text: live.player ? `Connected as ${live.player}` : "Connected" };
    case "limited":
      return { tone: "warn", text: "Steam asked to slow down" };
    case "error":
      return { tone: "warn", text: "Steam refused" };
    default:
      return { tone: "warn", text: live?.polling === false ? "Saved · no Steam widget placed" : "Connecting" };
  }
}

/**
 * The Steam connection: the user's Web API key (sent once, sealed on the server, never shown again) and the account, taken from
 * the Steam client on this PC, from "Sign in through Steam" or from a pasted profile address. Saves with its own button.
 */
export function SteamBlock({ stored, live, accounts, onSave, onResolve, onSignin, onOpen }: SteamBlockProps) {
  const [key, setKey] = useState("");
  const [account, setAccount] = useState(stored?.steamId ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // the account follows one the server changes (a sign-in through Steam), set while rendering
  const [shown, setShown] = useState(stored?.steamId ?? "");
  if ((stored?.steamId ?? "") !== shown) {
    setShown(stored?.steamId ?? "");
    setAccount(stored?.steamId ?? "");
  }
  const { tone, text: status } = steamStatus(stored, live);
  const draft = account.trim();
  const dirty = key.trim() !== "" || draft !== (stored?.steamId ?? "");
  const save = async () => {
    setBusy(true);
    setError("");
    let steamId = draft;
    if (draft && draft !== stored?.steamId) {
      const found = await onResolve(draft, key.trim() || undefined);
      if (!found.ok) {
        setError(found.error);
        setBusy(false);
        return;
      }
      steamId = found.steamId;
    }
    const patch: IntegrationsPatch = { steam: { ...(key.trim() ? { key: key.trim() } : {}), ...(steamId !== (stored?.steamId ?? "") ? { steamId } : {}) } };
    if (await onSave(patch)) setKey("");
    setBusy(false);
  };
  const shownError = error || live?.error || "";
  const hidden = live?.private.length ? `Steam keeps your ${live.private.map((p) => PRIVATE[p] ?? p).join(" and ")} private, so those readings stay empty: set them to Public in Steam's privacy settings.` : "";
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-caption font-semibold text-ui-1">
        Steam
        <ConnectionStatus tone={tone}>{status}</ConnectionStatus>
      </div>
      <p className="text-micro leading-snug text-ui-4">The Steam widgets read your profile, games, friends, achievements and news from Steam itself; the InfoPanel SteamAPI plugin is no longer needed.</p>
      <StackRow label="Web API key" hint="Saved on the dashboard server only, sealed for this Windows account; leave blank to keep the saved one.">
        <input aria-label="Steam Web API key" type="password" autoComplete="off" value={key} placeholder={stored?.hasKey ? "Saved" : "Not set"} onChange={(e) => setKey(e.target.value)} className={cn(FIELD, "h-7.5 w-full")} />
      </StackRow>
      <p className="text-micro leading-snug text-ui-4">
        Get yours at{" "}
        <a
          href={STEAM_KEY_PAGE}
          target="_blank"
          rel="noreferrer noopener"
          className="text-ui-2 underline"
          onClick={(e) => {
            e.preventDefault();
            onOpen(STEAM_KEY_PAGE);
          }}
        >
          steamcommunity.com/dev/apikey
        </a>
        : sign in, enter any domain name (localhost will do) and copy the key.
      </p>
      <StackRow label="Account" hint="Your SteamID64, profile address or custom URL name.">
        <input aria-label="Steam account" value={account} placeholder="https://steamcommunity.com/id/…" onChange={(e) => setAccount(e.target.value)} className={cn(FIELD, "h-7.5 w-full")} />
      </StackRow>
      <div className="flex flex-wrap gap-2">
        {accounts
          .filter((a) => a.steamId !== draft)
          .map((a) => (
            <button key={a.steamId} type="button" className={BUTTON} onClick={() => setAccount(a.steamId)}>
              Use {a.personaName || a.steamId}
              {a.active ? " (signed in now)" : ""}
            </button>
          ))}
        <button
          type="button"
          className={BUTTON}
          disabled={busy}
          onClick={async () => {
            setError("");
            const res = await onSignin();
            if (res.ok) onOpen(res.authUrl);
            else setError(res.error);
          }}
        >
          Sign in through Steam
        </button>
      </div>
      <div className="flex gap-2">
        <button type="button" className={dirty ? BUTTON_ACCENT : BUTTON} disabled={!dirty || busy} onClick={() => void save()}>
          Save Steam
        </button>
        {stored?.hasKey && (
          <button type="button" className={BUTTON} onClick={() => void onSave({ steam: { key: "" } })}>
            Remove key
          </button>
        )}
      </div>
      {hidden && <p className="text-micro leading-snug text-ui-4">{hidden}</p>}
      {shownError && <p className="text-micro text-ui-danger">{shownError}</p>}
    </div>
  );
}
