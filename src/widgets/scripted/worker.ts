// The scripted widgets' worker: one per page, holding one guest per widget kind (guest.ts). It loads the QuickJS module once,
// answers each batch with the placements' trees and the console lines the code wrote, and drops a kind whose guest faulted (its
// placements then show the fault).
import { loadQuickJS } from "@/looks/pack-script/guest";
import { createWidgetGuest, type WidgetGuest } from "./guest";
import type { FromWorker, ToWorker } from "./protocol";

const guests = new Map<string, WidgetGuest>();
const post = (m: FromWorker) => (self as unknown as Worker).postMessage(m);

self.onmessage = async (event: MessageEvent<ToWorker>) => {
  const m = event.data;
  if (m.type === "load") {
    const quickjs = await loadQuickJS();
    guests.get(m.kind)?.dispose();
    const g = createWidgetGuest(quickjs, m.source);
    if ("fault" in g) {
      guests.delete(m.kind);
      post({ type: "loaded", kind: m.kind, fault: `${g.fault}${g.message ? `: ${g.message}` : ""}` });
    } else {
      guests.set(m.kind, g);
      post({ type: "loaded", kind: m.kind, log: g.loadLog });
    }
    return;
  }
  const g = guests.get(m.kind);
  if (!g) {
    post({ type: "answers", kind: m.kind, seq: m.seq, answers: {}, ms: 0, fault: "not loaded" });
    return;
  }
  const out = g.step(m.ops);
  if (out.fault) {
    g.dispose();
    guests.delete(m.kind);
  }
  post({ type: "answers", kind: m.kind, seq: m.seq, answers: out.answers, ms: out.ms, log: out.log, ...(out.fault ? { fault: out.reason ? `${out.fault}: ${out.reason}` : out.fault } : null) });
};
