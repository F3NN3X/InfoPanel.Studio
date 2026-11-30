// WaveLink's catalog entry, apart from its component so the registry can list it without loading the widget.
import type { WidgetMeta } from "../core/types";
import { MIXER_VIEWS } from "../core/mixer-look";

export const meta: WidgetMeta = {
  id: "WaveLink",
  name: "Wave Link",
  category: "Audio",
  icon: "mic",
  prefixes: [],
  sensorless: true,
  defaultSize: [2, 2],
  minSize: [1, 1],
  blurb: "Elgato Wave Link channels and gain",
  tags: "elgato microphone",
  description: "The Elgato Wave Link mixer: software channels with live L/R meters, fader, mute and mix routes, output devices and the app's mixes.",
  // The audiocn views (core/mixer-views.tsx) and the rows they fall back to where the channels don't fit.
  views: MIXER_VIEWS,
};
