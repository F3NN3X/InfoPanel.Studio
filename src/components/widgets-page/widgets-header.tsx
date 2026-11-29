/**
 * The Widgets page's header, shared by both tabs: the title, a Widgets / Gauges tab pair with counts, a ⋯ menu with the two imports
 * (they are different things: a widget package is a .zip the page reads, a gauge goes through the Import door) and the primary that
 * fits the tab. Both editors draw their own bar instead, so the pair is only there while browsing.
 */
import { Download, MoreHorizontal, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Menu } from "@/components/ui/menu";
import { Tabs } from "@/components/ui/tabs";
import { BarFill, BarTitle, PageBar } from "@/components/studio/page-bar";
import type { WidgetsTab } from "@/components/studio/widgets-tab";

export interface WidgetsHeaderProps {
  tab: WidgetsTab;
  onTab: (tab: WidgetsTab) => void;
  /** Widgets: built-ins, yours and imported. Gauges: presets and the library's gauges. */
  counts: Record<WidgetsTab, number>;
  onImportWidget: () => void;
  onImportGauge: () => void;
  onNew: () => void;
}

const Count = ({ n }: { n: number }) => <span className="font-normal text-ui-3">{n}</span>;

export function WidgetsHeader({ tab, onTab, counts, onImportWidget, onImportGauge, onNew }: WidgetsHeaderProps) {
  return (
    <PageBar>
      <BarTitle title="Widgets" />
      <Tabs
        variant="pill"
        label="Widgets or gauges"
        value={tab}
        onChange={onTab}
        className="h-8 shrink-0 items-center"
        tabClassName="h-7 px-3"
        tabs={[
          { value: "widgets", label: <>Widgets <Count n={counts.widgets} /></> },
          { value: "gauges", label: <>Gauges <Count n={counts.gauges} /></> },
        ]}
      />
      <BarFill />
      <Menu.Root>
        <Menu.Trigger
          aria-label="More: import"
          title="Import"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-ui-md text-ui-3 transition-colors hover:bg-ui-hover hover:text-ui-1 data-popup-open:bg-ui-hover data-popup-open:text-ui-1"
        >
          <MoreHorizontal className="h-4 w-4" />
        </Menu.Trigger>
        <Menu.Content className="min-w-52" align="end">
          <Menu.Item className="justify-start gap-2" onClick={onImportWidget}>
            <Download className="h-3.5 w-3.5" /> Import a widget package…
          </Menu.Item>
          <Menu.Item className="justify-start gap-2" onClick={onImportGauge}>
            <Download className="h-3.5 w-3.5" /> Import a gauge…
          </Menu.Item>
        </Menu.Content>
      </Menu.Root>
      <Button variant="primary" icon={<Plus strokeWidth={1.5} />} onClick={onNew}>
        {tab === "gauges" ? "New gauge" : "New widget"}
      </Button>
    </PageBar>
  );
}
