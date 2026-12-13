/**
 * Who may call the dev server's Widget QA middlewares (`/__qa/notes`, `/__qa/images`, `/__qa/shot`): a peer on this machine. Vite admits
 * any IP-literal `Host`, and `vite --host` serves the LAN, so each handler checks the socket's address, not only the headers. Node only,
 * with the handlers.
 */

export interface Peered {
  socket?: { remoteAddress?: string };
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

/** Why a request is not from this machine (an unknown peer is not); from it: `undefined`. */
export function peerRefused(req: Peered, name: string): [number, string] | undefined {
  const at = req.socket?.remoteAddress;
  return at && LOOPBACK.has(at) ? undefined : [403, `${name}: served to this machine only`];
}
