// The API an InfoPanel Studio connector sees (the app's server runs it in QuickJS: crates/ips-server/src/connector.rs and its
// prelude). Web shapes where the web has one; `connector` for the rest. No files, processes, modules or network but this.

interface ConnectorResponse {
  readonly status: number;
  readonly ok: boolean;
  readonly headers: { get(name: string): string | null };
  text(): Promise<string>;
  json(): Promise<any>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/**
 * A relative path (or a URL on the connection's origin) goes to the placement's connection `connection` (index; 0 by default),
 * signed by the app with the saved credential, which the script never sees. Any other URL must be on one of the manifest's
 * `connector.hosts`. No redirects; 8 MiB answers; 15 s, or `timeout` (ms) up to 120 s; at most 8 in flight.
 */
declare function fetch(url: string, init?: { method?: string; headers?: Record<string, string>; body?: string | object; connection?: number; timeout?: number }): Promise<ConnectorResponse>;

/** The same rule for where it may go (`ws://`, `wss://` or a path on the connection); at most 8 open. */
declare class WebSocket {
  constructor(url: string, options?: { connection?: number });
  readonly readyState: number;
  onopen: ((e: { type: "open" }) => void) | null;
  onmessage: ((e: { type: "message"; data: string | ArrayBuffer }) => void) | null;
  onclose: ((e: { type: "close"; code: number }) => void) | null;
  onerror: ((e: { type: "error"; message?: string }) => void) | null;
  send(data: string | ArrayBuffer | ArrayBufferView): void;
  close(): void;
  static readonly CONNECTING: 0;
  static readonly OPEN: 1;
  static readonly CLOSING: 2;
  static readonly CLOSED: 3;
}

declare function setTimeout(fn: (...a: any[]) => void, ms?: number, ...args: any[]): number;
declare function setInterval(fn: (...a: any[]) => void, ms?: number, ...args: any[]): number;
declare function clearTimeout(id: number): void;
declare function clearInterval(id: number): void;
declare function queueMicrotask(fn: () => void): void;
declare const console: { log(...a: unknown[]): void; info(...a: unknown[]): void; warn(...a: unknown[]): void; error(...a: unknown[]): void; debug(...a: unknown[]): void };

interface ConnectorConnection {
  readonly name: string;
  /** Ends in `/`; append relative paths. An SNMP agent's is `host:port`. */
  readonly address: string;
  /** The connection's `sources.types` id, when the manifest has types. */
  readonly type: string | null;
}

declare const connector: {
  /** The placement's chosen connection (null for a connector that needs none), and every one it holds, that one first. */
  readonly connection: ConnectorConnection | null;
  readonly connections: readonly ConnectorConnection[];
  /** Answers one of the manifest's `commands` (the view's `widget.command` / `widget.act`): its return value is the answer. */
  onCommand(name: string, handler: (args: Record<string, unknown>) => unknown | Promise<unknown>): void;
  /** What the view gets as `ctx.sources.connector.json`; at most 1 MiB. */
  emit(data: unknown): void;
  /** JSON kept across runs and restarts, at most the manifest's `connector.storage` bytes (64 KiB by default). */
  readonly storage: { get(key: string): any; set(key: string, value: unknown): void };
  /** SNMP reads on the placement's SNMP connections (`sources.protocol: "snmp"`), whose `address` is `host:port`. */
  readonly snmp: ConnectorSnmp;
};

type SnmpType = "integer" | "string" | "null" | "oid" | "ipaddress" | "counter32" | "gauge32" | "timeticks" | "opaque" | "counter64" | "noSuchObject" | "noSuchInstance" | "endOfMibView";

interface SnmpValue {
  /** Dotted OID, such as "1.3.6.1.2.1.1.5.0". */
  oid: string;
  type: SnmpType;
  /** A number; a string for `string`, `oid`, `ipaddress` and `counter64` (decimal: it can pass 2^53); null for a string that isn't UTF-8 (read `hex`), `opaque`, `null` and the exceptions. */
  value: number | string | null;
  /** The bytes of a `string` or `opaque`, as lowercase hex. */
  hex?: string;
}

interface SnmpOptions {
  /** Which of `connector.connections` to read (default 0). It must be an SNMP connection. */
  connection?: number;
  /** Milliseconds to wait for each try, 1000–10000 (default 2000). */
  timeout?: number;
  /** Tries after the first, 0–2 (default 1). */
  retries?: number;
}

/**
 * SNMP reads, for a widget whose `sources.protocol` is `snmp`, with the `snmp` permission. Every OID must lie inside the
 * manifest's `snmp.oids` (by whole arcs); the app adds the community or the SNMPv3 keys, and a value that repeats one is masked
 * with `*`. Reads only: there is no set. 4 reads run at a time and 64 wait; past that a call rejects with "SNMP is busy".
 */
interface ConnectorSnmp {
  /** GetRequest for 1–64 OIDs. */
  get(oids: string | string[], options?: SnmpOptions): Promise<SnmpValue[]>;
  /** GetNextRequest: the value after each of 1–64 OIDs. A step past `snmp.oids` comes back as `endOfMibView` under the OID asked for. */
  next(oids: string | string[], options?: SnmpOptions): Promise<SnmpValue[]>;
  /** GetBulkRequest: `maxRepetitions` 1–50 (default 10). Values past `snmp.oids` are dropped. */
  bulk(oids: string | string[], options?: SnmpOptions & { nonRepeaters?: number; maxRepetitions?: number }): Promise<SnmpValue[]>;
  /** Every value under one OID, in order: up to `limit` (500 by default, 2000 at most), or what came in 20 s. */
  walk(oid: string, options?: SnmpOptions & { limit?: number }): Promise<SnmpValue[]>;
}
