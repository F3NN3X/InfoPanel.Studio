import { Copy, Maximize, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PopoverParts } from "@/components/ui/popover";
import { useToast } from "@/components/ui/toast";
import { kioskAddress, serverOrigin } from "./kiosk-address";
import { copyKioskAddress } from "./palette-actions";

/** "Add display": a button that opens a popover with the kiosk address, a Copy button, the other-device hint and Open kiosk view. */
export function AddDisplay({ onOpenKioskView }: { onOpenKioskView: () => void }) {
  const toast = useToast();
  const address = kioskAddress(serverOrigin());
  return (
    <PopoverParts.Root>
      <PopoverParts.Trigger render={<Button small variant="ghost" icon={<Plus strokeWidth={1.75} />} />}>Add display</PopoverParts.Trigger>
      <PopoverParts.Content align="end" className="flex w-80 max-w-[calc(100vw-1rem)] flex-col gap-2 p-3 text-body">
        <PopoverParts.Title className="m-0 text-body font-medium text-ui-1">Add a display</PopoverParts.Title>
        <p className="m-0 text-caption text-ui-3">Open this address in a browser on the display.</p>
        <div className="flex items-center gap-2 rounded-ui-md border border-ui-control bg-ui-chrome py-1 pl-2 pr-1">
          <span className="min-w-0 flex-1 truncate font-ui-mono text-caption text-ui-2" title={address}>
            {address.replace(/^https?:\/\//, "")}
          </span>
          <Button small icon={<Copy strokeWidth={1.5} />} onClick={() => copyKioskAddress(toast)}>
            Copy
          </Button>
        </div>
        {address.includes("127.0.0.1") && <p className="m-0 text-caption text-ui-3">From another device, use this PC's address in place of 127.0.0.1.</p>}
        <Button small variant="ghost" className="self-start" icon={<Maximize strokeWidth={1.5} />} title="Show the kiosk in this window" onClick={onOpenKioskView}>
          Open kiosk view
        </Button>
      </PopoverParts.Content>
    </PopoverParts.Root>
  );
}
