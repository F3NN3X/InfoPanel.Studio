import { useEffect, useState, type ReactNode } from "react";
import { ConnectionStatus, type StatusTone } from "@/components/connections/connection-status";
import { CalendarBlock } from "@/components/connections/calendar-block";
import { ObsBlock, obsStatus } from "@/components/connections/obs-block";
import { PeripheralsBlock } from "@/components/connections/peripherals-block";
import { overall, overallTone, StreamDeckBlock } from "@/components/connections/streamdeck-block";
import { TwitchBlock, twitchStatus } from "@/components/connections/twitch-block";
import { YoutubeBlock, youtubeStatus } from "@/components/connections/youtube-block";
import { pageEnv } from "@/help/env";
import { EMPTY_TWITCH, EMPTY_YOUTUBE } from "@/lib/extras";
import { fetchIntegrations, saveIntegrations, type IntegrationsPatch, type PublicIntegrations } from "@/lib/integrations";
import { twitchSignin, twitchSignout, useTwitchPending } from "@/lib/twitch";
import { deckAct, useStreamDeck, useStreamDeckLink } from "@/lib/streamdeck";
import { youtubeSignin, youtubeSignout, useYoutubePending } from "@/lib/youtube";
import { useExtras } from "@/widgets/time-hooks";
import { PageState } from "../page-state";
import { Fold } from "../ui";

/** A connection: a closed fold whose summary says how it is doing; `id` is the row search jumps to, and it opens the fold. */
function ConnectionFold({ id, title, tone, text, children }: { id: string; title: string; tone: StatusTone; text: string; children: ReactNode }) {
  return (
    <Fold id={id} title={title} rows={[]} status={<ConnectionStatus tone={tone}>{text}</ConnectionStatus>}>
      <div className="px-4.5 py-4">{children}</div>
    </Fold>
  );
}

/**
 * Settings › Connections: the accounts and apps the dashboard server talks to. They are not part of the dashboard
 * config: the server keeps them in their own file, secrets are sent once and never shown again, and each block saves
 * with its own button (no auto-save). The page is served by the Studio's server, so it reaches `/api/integrations`
 * and the Twitch routes directly.
 */
export function ConnectionsSection() {
  const [stored, setStored] = useState<PublicIntegrations | null>(null);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const extras = useExtras();
  const twitch = extras.twitch ?? EMPTY_TWITCH;
  const pending = useTwitchPending(twitch.pending);
  const youtube = extras.youtube ?? EMPTY_YOUTUBE;
  const youtubePending = useYoutubePending(youtube.pending);
  const streamDeck = useStreamDeck();
  const streamDeckLink = useStreamDeckLink();
  useEffect(() => {
    let alive = true;
    setLoadError(null);
    fetchIntegrations()
      .then((s) => alive && setStored(s))
      .catch((e: Error) => alive && setLoadError(e.message));
    return () => {
      alive = false;
    };
  }, [tries]);
  const save = async (patch: IntegrationsPatch) => {
    try {
      setStored(await saveIntegrations(patch));
      setError("");
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  };
  if (!stored) return <PageState what="your connections" error={loadError} onRetry={() => setTries((n) => n + 1)} />;
  const obs = obsStatus(extras.obs);
  const tw = twitchStatus(twitch, pending !== null || twitch.pending);
  const yt = youtubeStatus(youtube, stored.streaming?.youtube?.clientConfigured ?? false, youtubePending !== null || youtube.pending);
  const calendarLinks = stored.calendar.links.length;
  return (
    <>
      <ConnectionFold id="obs" title="OBS" {...obs}>
        <ObsBlock stored={stored.obs} streaming={stored.streaming?.obs} onSave={save} />
      </ConnectionFold>
      <ConnectionFold id="twitch" title="Twitch" tone={tw.tone} text={tw.tone === "ok" && twitch.login ? `Connected as ${twitch.login}` : tw.text}>
        <TwitchBlock
          state={twitch}
          pending={pending}
          channel={stored.streaming?.twitch?.channel ?? ""}
          onSignin={twitchSignin}
          onCancel={() => void twitchSignout()}
          onSignout={() => void twitchSignout()}
          onSaveChannel={(channel) => save({ streaming: { twitch: { channel } } })}
          onOpen={pageEnv().openExternal}
        />
      </ConnectionFold>
      <ConnectionFold id="youtube" title="YouTube" {...yt}>
        <YoutubeBlock
          state={youtube}
          clientConfigured={stored.streaming?.youtube?.clientConfigured ?? false}
          chatInterval={stored.streaming?.youtube?.chatInterval ?? 10}
          pending={youtubePending}
          onSaveClient={(clientId, clientSecret) => save({ streaming: { youtube: { ...(clientId ? { client_id: clientId } : {}), ...(clientSecret ? { client_secret: clientSecret } : {}) } } })}
          onSaveInterval={(seconds) => save({ streaming: { youtube: { chat_interval: seconds } } })}
          onSignin={youtubeSignin}
          onCancel={() => void youtubeSignout()}
          onSignout={() => void youtubeSignout()}
          onOpen={pageEnv().openExternal}
        />
      </ConnectionFold>
      <ConnectionFold id="streamdeck" title="Stream Deck" tone={overallTone(streamDeck, streamDeckLink)} text={overall(streamDeck, streamDeckLink)}>
        <StreamDeckBlock state={streamDeck} link={streamDeckLink} act={deckAct} onEnable={(enabled) => save({ streaming: { streamdeck: { enabled } } })} />
      </ConnectionFold>
      <ConnectionFold id="calendar" title="Calendar" tone={calendarLinks ? "ok" : "idle"} text={calendarLinks ? `${calendarLinks} ${calendarLinks === 1 ? "link" : "links"}` : "Not set up"}>
        <CalendarBlock stored={stored.calendar.links} onSave={(links) => save({ calendar: { links } })} />
      </ConnectionFold>
      <ConnectionFold id="peripherals" title="Peripherals" tone={stored.peripherals.enabled ? "ok" : "idle"} text={stored.peripherals.enabled ? "On" : "Off"}>
        <PeripheralsBlock stored={stored.peripherals} onSave={save} />
      </ConnectionFold>
      {error && <p role="alert" className="m-0 text-caption text-s-red">{error}</p>}
    </>
  );
}
