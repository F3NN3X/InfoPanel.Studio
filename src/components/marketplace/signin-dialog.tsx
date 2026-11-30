// Signing in to Themely, for paid packages (RFC 8628's device sign-in, marketplace.rs): the app shows a code, the user enters it at
// themely.dev in their browser, and the server asks Themely, no faster than it allows, whether it was entered. The token stays on
// the server; the studio only ever sees "signed in".
import { useCallback, useEffect, useRef, useState } from "react";
import { Copy, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DialogParts } from "@/components/ui/dialog";
import { account, MarketplaceError, pollSignIn, signOut, startSignIn, type Account } from "./marketplace-api";

/** The sign-in's state, and its actions. `open` shows the dialog. */
export function useThemelyAccount() {
  const [state, setState] = useState<Account | null>(null);
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState(false);

  const read = useCallback(() => {
    void account().then(setState, () => setState(null));
  }, []);
  useEffect(read, [read]);

  const begin = async () => {
    setError(undefined);
    setOpen(true);
    try {
      setState(await startSignIn());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  // While a code waits, ask the server every interval; it asks Themely and keeps to Themely's pace.
  const pending = state?.pending;
  const interval = pending ? Math.max(1, pending.interval) * 1000 : 0;
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => {
      void pollSignIn().then(
        (next) => live.current && setState(next),
        (e: unknown) => {
          if (!live.current) return;
          setError(e instanceof MarketplaceError ? e.message : String(e));
          read();
        },
      );
    }, interval);
    return () => clearInterval(timer);
  }, [pending, interval, read]);

  const end = async () => {
    setError(undefined);
    try {
      setState(await signOut());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return { state, error, open, setOpen, begin, signOut: end, refresh: read };
}

type AccountApi = ReturnType<typeof useThemelyAccount>;

export function SignInDialog({ api }: { api: AccountApi }) {
  const { state, error, open, setOpen } = api;
  const pending = state?.pending;
  const done = state?.signedIn;
  const [copied, setCopied] = useState(false);
  const link = pending?.verificationUriComplete ?? pending?.verificationUri;
  return (
    <DialogParts.Root open={open} onOpenChange={setOpen}>
      <DialogParts.Content>
        <DialogParts.Title>{done ? "Signed in to Themely" : "Sign in to Themely"}</DialogParts.Title>
        {done ? (
          <DialogParts.Description>This app can now download the packages you bought. You can sign out here, or revoke it on Themely in Account settings › Security › Connected apps.</DialogParts.Description>
        ) : pending ? (
          <>
            <DialogParts.Description>Open Themely in your browser and enter this code. This window updates by itself once you approve.</DialogParts.Description>
            <div className="flex items-center justify-between gap-3 rounded-ui-md border border-ui-strong bg-ui-chrome px-4 py-3">
              <span className="font-ui-mono text-title tracking-widest text-ui-1" data-testid="device-code">
                {pending.userCode}
              </span>
              <Button
                small
                variant="ghost"
                icon={<Copy />}
                onClick={() =>
                  void navigator.clipboard?.writeText(pending.userCode).then(
                    () => setCopied(true),
                    () => {},
                  )
                }
              >
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
            {link && (
              <a
                href={link}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-ui-md bg-ui-inverse px-3 text-body font-medium text-ui-inverse-fg hover:bg-white"
              >
                <ExternalLink className="h-4 w-4" />
                Open {new URL(link).host}
              </a>
            )}
            <p className="text-caption text-ui-3">The code expires at {new Date(pending.expiresAt).toLocaleTimeString()}.</p>
          </>
        ) : (
          <DialogParts.Description>{error ? "The sign-in didn't finish." : "Asking Themely for a code…"}</DialogParts.Description>
        )}
        {error && (
          <p role="alert" className="text-caption text-ui-danger">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          {!done && error && (
            <Button small onClick={() => void api.begin()}>
              Try again
            </Button>
          )}
          {done && (
            <Button small variant="danger" onClick={() => void api.signOut()}>
              Sign out
            </Button>
          )}
          <Button small variant={done ? "primary" : "ghost"} onClick={() => setOpen(false)}>
            {done ? "Done" : "Cancel"}
          </Button>
        </div>
      </DialogParts.Content>
    </DialogParts.Root>
  );
}
