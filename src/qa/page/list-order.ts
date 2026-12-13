import { useMemo } from "react";
import type { StatusCounts } from "./filters";

/**
 * The counts the widget list is sorted by (review L2): the live ones, except while Check all runs, when they are the counts as they were
 * when it started. So the rows do not move under the pointer as results come in, and the default subject (the first listed widget, when
 * the address names none) cannot switch mid-run; the list is sorted again once the job ends.
 */
export function useListCounts(running: boolean, ids: readonly string[], counts: (id: string) => StatusCounts | undefined): (id: string) => StatusCounts | undefined {
  // taken when a job starts, and only then; one function for the job's whole run
  const frozen = useMemo(() => {
    if (!running) return undefined;
    const at = new Map(ids.map((id) => [id, counts(id)]));
    return (id: string) => at.get(id);
  }, [running]);
  return frozen ?? counts;
}
