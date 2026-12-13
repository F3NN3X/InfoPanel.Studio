import { describe, expect, it } from "vitest";
import type { Activity, InboxItem, Proposal } from "@/qa/page/channel";
import { THREAD_SHOWN, threadOf } from "@/qa/page/thread";

const sent = (id: string, at: number): InboxItem => ({ id, text: id, context: "", at, read: false });
const did = (at: number, pending = false): Activity => ({ tool: "qa_open", args: null, ok: true, at, pending });
const proposal = (id: string, at: number) => ({ id, at, message: "", noteKey: { widget: "W", span: "1x1", noteId: "n" }, note: "x" }) as unknown as Proposal;

describe("the Agent tab's thread", () => {
  it("puts sends, the agent's activity and its proposals in time order, the newest last, and leaves out a call still running", () => {
    const t = threadOf([sent("a", 10), sent("b", 40)], [did(20), did(25, true)], [proposal("p", 30)]);
    expect(t.map((e) => `${e.kind}@${e.at}`)).toEqual(["sent@10", "activity@20", "proposal@30", "sent@40"]);
  });

  it("keeps the newest entries", () => {
    const t = threadOf(Array.from({ length: THREAD_SHOWN + 6 }, (_, i) => sent(`s${i}`, i)), [], []);
    expect(t).toHaveLength(THREAD_SHOWN);
    expect(t.at(-1)?.at).toBe(THREAD_SHOWN + 5);
  });
});
