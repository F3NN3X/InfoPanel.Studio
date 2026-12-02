/** Types for tools/mock-data-api.mjs (tests/lib/data-source.server.test.ts starts it). */
export function indexFor(app: string, version?: string): Record<string, unknown>;
export function startMockDataApi(options?: { app?: string; version?: string; host?: string; port?: number }): Promise<{ base: string; close: () => Promise<void> }>;
