/**
 * Which app answers at a Data API address (`GET /api`), for the views that show it or that read the app itself (the
 * Connection card, the Data API popover, the import's "Installed in InfoPanel"). One request per address per session:
 * an answer is kept, a failure is asked again on the next mount or `refresh`. Nothing that reads sensors uses this.
 */
import { useEffect, useState } from "react";
import { apiBaseSettled, getApiBase, subscribeApiBase } from "./data-api";
import { probeIdentity, type IdentityProbe } from "./data-source";

const asked = new Map<string, Promise<IdentityProbe>>();

/** What answers at `base`, from the session's cache unless `fresh`. */
export function identifyBase(base: string, { fresh = false } = {}): Promise<IdentityProbe> {
  let p = asked.get(base);
  if (!p || fresh) {
    p = probeIdentity(base).catch((): IdentityProbe => ({ ok: false, timedOut: false }));
    asked.set(base, p);
    // Only answers are kept: an address that didn't answer is asked again next time.
    void p.then((r) => !r.ok && asked.get(base) === p && asked.delete(base));
  }
  return p;
}

/** Forgets every answer (tests). */
export const forgetIdentities = (): void => asked.clear();

/** What answers at `base`: undefined while asking (or with no base). */
export function useIdentity(base: string | null, version = 0): IdentityProbe | undefined {
  const [state, setState] = useState<{ base: string | null; probe?: IdentityProbe }>({ base });
  useEffect(() => {
    if (!base) return;
    let live = true;
    void identifyBase(base, { fresh: version > 0 }).then((probe) => live && setState({ base, probe }));
    return () => {
      live = false;
    };
  }, [base, version]);
  return state.base === base ? state.probe : undefined;
}

/** What answers at the Data API address the dashboard reads from; `enabled` false asks nothing. */
export function useDataSource(enabled = true): IdentityProbe | undefined {
  const [base, setBase] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void apiBaseSettled().then(() => live && setBase(getApiBase()));
    const off = subscribeApiBase(setBase);
    return () => {
      live = false;
      off();
    };
  }, [enabled]);
  return useIdentity(enabled ? base : null);
}
