import type { Activity, InboxItem, Proposal } from "./channel";

/** One entry of the Agent tab's thread: what the owner sent, what the agent did, or what it proposed. */
export type ThreadEntry =
  | { kind: "sent"; at: number; id: string; item: InboxItem }
  | { kind: "activity"; at: number; id: string; activity: Activity }
  | { kind: "proposal"; at: number; id: string; proposal: Proposal };

/** How many entries the thread keeps in view: the newest. */
export const THREAD_SHOWN = 14;

/** The sends, the agent's activity and its proposals in time order, oldest first (the newest last, as a conversation reads). */
export function threadOf(sent: readonly InboxItem[], activity: readonly Activity[], proposals: readonly Proposal[]): ThreadEntry[] {
  const all: ThreadEntry[] = [
    ...sent.map((item): ThreadEntry => ({ kind: "sent", at: item.at, id: `s-${item.id}`, item })),
    ...activity.filter((a) => !a.pending).map((a, i): ThreadEntry => ({ kind: "activity", at: a.at, id: `a-${a.call ?? `${a.at}-${i}`}`, activity: a })),
    ...proposals.map((proposal): ThreadEntry => ({ kind: "proposal", at: proposal.at, id: `p-${proposal.id}`, proposal })),
  ];
  return all.sort((a, b) => a.at - b.at).slice(-THREAD_SHOWN);
}
