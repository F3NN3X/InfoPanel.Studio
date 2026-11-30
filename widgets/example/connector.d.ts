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
  /** Ends in `/`; append relative paths. */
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
};
