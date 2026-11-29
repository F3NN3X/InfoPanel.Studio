/** The frame of Screens' card lists: the card grid and the empty state. */
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { ListFilter } from "@/lib/screens/list";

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

interface ScreensEmptyProps {
  query: string;
  filter: ListFilter;
  onNew: () => void;
  /** Import an .infopanel file: the import flow, with its "canvas from an .infopanel file" choice selected. */
  onImportInfoPanel: () => void;
}

/** "Your screens" with no card: nothing matches the search or the filter, or there are no screens yet (then with the ways to start one). */
export function ScreensEmpty({ query, filter, onNew, onImportInfoPanel }: ScreensEmptyProps) {
  if (query || filter !== "all") return <ListEmpty>{query ? `Nothing matches “${query}”.` : "No screens of this kind."}</ListEmpty>;
  return (
    <ListEmpty
      actions={
        <>
          <Button variant="primary" onClick={onNew}>
            New screen
          </Button>
          <Button title="Import an InfoPanel profile (.infopanel); it opens in Edit" onClick={onImportInfoPanel}>
            Import .infopanel
          </Button>
        </>
      }
    >
      No screens yet. Use New screen to start one.
    </ListEmpty>
  );
}
