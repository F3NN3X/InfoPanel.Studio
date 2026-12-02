import { useEffect, useState } from "react";
import { formatBytes } from "@/lib/assets";
import { clearHistory, historyStatus, type HistoryStatus } from "@/lib/studio-history";
import { useStore } from "../store";
import { Button } from "@/components/ui/button";
import { Card, Group, Row } from "../ui";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
/** A tier's keep as the server says it: whole days, else hours. */
const span = (ms: number) => (ms % DAY_MS === 0 ? count(ms / DAY_MS, "day") : count(Math.round(ms / HOUR_MS), "hour"));

/** What the row says of the server's sensor history: its size on disk and how long it keeps what, or why there is none. */
export function hintOf(status: HistoryStatus | null | undefined): string {
  if (status === undefined) return "Reading…";
  if (status === null) return "The server can't be reached. Check the Server page.";
  if (!status.enabled) return "Off: the server couldn't open its database. The logs say why.";
  const size = `${formatBytes(status.bytes)}, ${count(status.keys, "sensor")}.`;
  const keep = status.keep;
  if (!keep) return size;
  return `${size} What graphs and alert rules read: as recorded for ${span(keep.raw)}, per minute for ${span(keep.minute)}, then per hour.`;
}

/** About › History: the size of the sensor history the server records (studio.db) and clearing it, asked twice. */
export function HistoryGroup() {
  const { toast } = useStore();
  const [status, setStatus] = useState<HistoryStatus | null | undefined>();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    void historyStatus().then((s) => alive && setStatus(s));
    return () => {
      alive = false;
    };
  }, []);

  const clear = async () => {
    setBusy(true);
    const done = await clearHistory();
    setBusy(false);
    setConfirm(false);
    if (typeof done === "string") return toast(done, true);
    setStatus(done);
    toast("History cleared");
  };

  return (
    <Group title="History">
      <Card>
        <Row id="about-history" label="Sensor history" hint={hintOf(status)}>
          {confirm ? (
            <>
              <Button onClick={() => setConfirm(false)}>Keep</Button>
              <Button variant="danger" disabled={busy} onClick={() => void clear()}>
                Clear history
              </Button>
            </>
          ) : (
            <Button disabled={!status?.enabled} onClick={() => setConfirm(true)}>
              Clear history…
            </Button>
          )}
        </Row>
      </Card>
    </Group>
  );
}
