import { useCallback, useEffect, useReducer, useRef } from "react";
import { setupRequestReducer, type SetupClient, type SetupRequest } from "./setup-request";

const POLL_MS = 1000;

/**
 * A page that asks for the setup: `start` files the request, then the hook polls until a studio takes it or it
 * expires. `start` again is the retry.
 */
export function useSetupRequest(client: SetupClient): { request: SetupRequest; start: () => void } {
  const [request, dispatch] = useReducer(setupRequestReducer, { phase: "idle" } as SetupRequest);
  // Each ask is numbered: when two are in flight the page follows the latest, whichever answers last.
  const latest = useRef(0);
  const start = useCallback(() => {
    const mine = ++latest.current;
    client.request().then(
      (ticket) => mine === latest.current && dispatch({ type: "requested", ticket }),
      (e) => mine === latest.current && dispatch({ type: "failed", error: e instanceof Error ? e.message : String(e) }),
    );
  }, [client]);
  const ticket = request.phase === "pending" ? request.ticket : null;
  useEffect(() => {
    if (!ticket) return;
    const timer = setInterval(() => {
      const now = Date.now();
      dispatch({ type: "tick", now });
      client.state(ticket.id).then(
        (state) => dispatch({ type: "state", id: ticket.id, state, now }),
        () => {},
      );
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [client, ticket]);
  return { request, start };
}
