import { useEffect, useRef } from "react";
import type { ControlState } from "./control";
import { ackSetup, studioKind, type StudioKind } from "./setup-request";

interface Deps {
  ack: (id: string, kind: StudioKind) => Promise<boolean>;
  kind: StudioKind;
}

/**
 * The studio's side of "Run setup again": a request in the control state that is for this kind of studio and has not
 * expired is acknowledged once; `onTake` runs only when the server says this studio took it, so two open studios never
 * both open the setup.
 */
export function useSetupIntent(control: ControlState | null, onTake: () => void, deps: Deps = { ack: ackSetup, kind: studioKind() }): void {
  const seen = useRef(new Set<string>());
  const take = useRef(onTake);
  take.current = onTake;
  const intent = control?.setup;
  const { ack, kind } = deps;
  useEffect(() => {
    if (!intent || intent.kind !== kind || intent.expiresAt <= Date.now() || seen.current.has(intent.id)) return;
    seen.current.add(intent.id);
    void ack(intent.id, kind).then((taken) => {
      if (taken) take.current();
    });
  }, [intent, ack, kind]);
}
