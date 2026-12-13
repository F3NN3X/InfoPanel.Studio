import type { SensorMap } from "@/modules/types";
import type { QaData } from "@/qa/engine/url";
import { fixtureSensors } from "@/widgets/__fixtures__";
import { stressSensors } from "./stress";

let fixtures: SensorMap | undefined;
let stressed: SensorMap | undefined;

/** The sensors a frame draws from on fixture data: the snapshot, or under `stress` the same pushed to its extremes; live data has none here. */
export function sensorsOf(data: QaData): SensorMap {
  fixtures ??= fixtureSensors();
  if (data === "stress") return (stressed ??= stressSensors(fixtures));
  return fixtures;
}
