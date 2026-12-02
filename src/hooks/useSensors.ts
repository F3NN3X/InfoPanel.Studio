import { useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import { FrozenSensorsContext } from "@/hooks/use-preview-data";
import type { PreviewSnapshot } from "@/lib/preview-data";
import { sensorStore } from "@/lib/sensor-store";
import { namesOldKey, withStandIns } from "@/lib/stand-ins";
import { useDataSource } from "@/lib/use-data-source";
import { touches } from "@/lib/sensor-stream";
import type { SensorMap } from "@/modules/types";

export interface SensorValue {
  value?: number;
  text?: string;
  unit: string;
  min?: number;
  max?: number;
  avg?: number;
  /** Human-readable display name (e.g. "CPU Package Temp") */
  name?: string;
  source?: string;
}

interface View {
  subscribe(onChange: () => void): () => void;
  getSnapshot(): SensorMap;
}

/** The live store: retains the namespaces while subscribed and re-renders on a change under `list`. */
function liveView(list: string[] | null, quiet?: string): View {
  let snapshot = sensorStore.getValues();
  return {
    subscribe(onChange) {
      const release = list && list.length === 0 ? () => {} : sensorStore.retain(list);
      const unsubscribe = sensorStore.subscribe((changed) => {
        if (!touches(changed, list, quiet)) return;
        snapshot = sensorStore.getValues();
        onChange();
      });
      // Catch up on anything that arrived before this subscription.
      snapshot = sensorStore.getValues();
      return () => {
        unsubscribe();
        release();
      };
    },
    getSnapshot: () => snapshot,
  };
}

/** The frozen Design canvas: the snapshot's values, no stream; a key the snapshot lacks is read once. */
function frozenView(frozen: PreviewSnapshot, list: string[] | null): View {
  return {
    subscribe(onChange) {
      if (list) frozen.ensure(list);
      return frozen.subscribe(onChange);
    },
    getSnapshot: () => frozen.getState().values,
  };
}

/** Whether the Data API's app is Rust Panel; asks only when `enabled` (a list that names a key an old plugin has a stand-in for). */
function useRustPanel(enabled: boolean): boolean {
  const probe = useDataSource(enabled);
  return probe?.ok === true && probe.identity.backend === "rust-panel";
}

/**
 * The live sensor map, re-rendering only when a key under one of
 * `prefixes` changes (`null` = any key, and every stream; a message whose changed keys all sit under `quiet` is skipped). Mounting it keeps
 * those namespaces' streams open. The map holds every streamed key, so
 * callers read it exactly as before. On a frozen Design canvas (`PreviewDataProvider`) it is the snapshot instead,
 * and opens nothing.
 */
export function useSensors(prefixes: readonly string[] | null, quiet?: string): SensorMap {
  const signature = prefixes === null ? "*" : prefixes.join("\n");
  const frozen = useContext(FrozenSensorsContext);
  // Only a list that names a key of an old plugin with a Rust Panel stand-in (RTSS, PresentMon, audio-level-meter) asks which app answers: on Rust Panel the new plugin's stream opens too.
  const rustPanel = useRustPanel(!frozen && namesOldKey(signature.split(String.fromCharCode(10))));
  const view = useMemo(() => {
    const list = prefixes === null ? null : signature === "" ? [] : signature.split("\n");
    return frozen ? frozenView(frozen, list) : liveView(list && withStandIns(list, rustPanel), quiet);
    // `signature` captures `prefixes` by value.
  }, [signature, frozen, quiet, rustPanel]);
  // The server snapshot is the same map (a static render, e.g. a test, reads the current values).
  return useSyncExternalStore(view.subscribe, view.getSnapshot, view.getSnapshot);
}

/** Timestamp of the last sensor message (0 before the first). */
export function useSensorsTimestamp(): number {
  return useSyncExternalStore(sensorStore.subscribeTick, sensorStore.getTimestamp);
}

/** Whether every open sensor stream is connected. */
export function useSensorsConnected(): boolean {
  return useSyncExternalStore(sensorStore.subscribeStatus, sensorStore.isConnected);
}

/**
 * Keeps a fast (100 ms) stream open for `prefix` while mounted (`null` = none): the audio widgets'
 * levels and spectrum. The values reach `useSensors` readers through the same map. None on a frozen Design canvas.
 * An old plugin's prefix (audio-level-meter) also keeps its Rust Panel stand-in's stream open, on Rust Panel only.
 */
export function useFastSensors(prefix: string | null): void {
  const frozen = useContext(FrozenSensorsContext) !== null;
  const rustPanel = useRustPanel(!frozen && prefix !== null && namesOldKey([prefix]));
  // The prefix itself is held for as long as the widget is mounted, whatever the probe answers; Rust Panel's stand-in
  // stream joins it once the probe says so, so nothing closes and reopens when the answer arrives.
  useEffect(() => (prefix && !frozen ? sensorStore.retainFast(prefix) : undefined), [prefix, frozen]);
  const extra = prefix && rustPanel ? withStandIns([prefix], true).filter((p) => p !== prefix).join(",") : "";
  useEffect(() => {
    if (!extra || frozen) return;
    const releases = extra.split(",").map((p) => sensorStore.retainFast(p));
    return () => releases.forEach((release) => release());
  }, [extra, frozen]);
}
