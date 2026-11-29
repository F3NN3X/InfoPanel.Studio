/** The frame of Screens' card lists: the card grid and the empty state. */
import type { ReactNode } from "react";

/** The cards' grid. */
export const CARD_GRID = "grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-3";

/** What the page shows when no card is left: nothing matches the search, or nothing exists yet (then with the ways to start one). */
export function ListEmpty({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-ui-lg border border-dashed border-ui-default px-4 py-8 text-center">
      <p className="m-0 text-body text-ui-4">{children}</p>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}
