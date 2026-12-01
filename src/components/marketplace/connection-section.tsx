// The Connection section of a package widget's Content tab (Phase 5): for a widget whose manifest declares `sources` (it reads the
// user's own server: Proxmox, a NAS, a media server…), pick a saved connection or make one: its address, a username and an API key,
// in the texts the package's `setup` gives. The key is write-only: once saved it shows as saved, and Replace or Remove are all there
// is; it is never sent back to the page. The server keeps it sealed (vault.rs) and adds it to the widget's requests itself.
// An SNMP widget's connection (`sources.protocol: "snmp"`) is an agent at `host[:port]`: a v2c community, or an SNMPv3 user
// (username, security level, authentication and privacy protocols, and the two passphrases, each write-only like the key).
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { CircleCheck, CircleX, ExternalLink, Plug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, SelectField } from "@/components/ui/field";
import { Toggle } from "@/components/ui/toggle";
import { packages, widgetManifest, type PackageSources, type SourceSetup } from "@/widgets/scripted/packages";

/** A saved connection as the server lists it (no secret). */
export interface Connection {
  id: string;
  package: string;
  type: string | null;
  name: string;
  address: string;
  username: string | null;
  ownCertificate: boolean;
  hasCredential: boolean;
  /** An SNMPv3 connection's security level and protocols (never a passphrase). */
  snmp?: SnmpSecurity | null;
  /** An SNMPv3 connection has its privacy passphrase saved. */
  hasPrivacy?: boolean;
}

export interface SnmpSecurity {
  level: SnmpLevel;
  auth?: string | null;
  priv?: string | null;
}
export type SnmpLevel = "noAuthNoPriv" | "authNoPriv" | "authPriv";
export const SNMP_LEVELS: { value: SnmpLevel; label: string }[] = [
  { value: "authPriv", label: "Authentication and privacy (authPriv)" },
  { value: "authNoPriv", label: "Authentication only (authNoPriv)" },
  { value: "noAuthNoPriv", label: "Neither (noAuthNoPriv)" },
];
export const SNMP_AUTH = ["SHA-256", "SHA-512", "SHA-384", "SHA-224", "SHA-1", "MD5"];
export const SNMP_PRIV = ["AES-128", "AES-256", "AES-192", "DES"];

/** One of the SNMP auths, which go with `sources.protocol: "snmp"`. */
export const snmpAuth = (auth: unknown): "community" | "usm" | undefined => (auth === "snmp-community" ? "community" : auth === "snmp-usm" ? "usm" : undefined);
/** An address's host for a list: a URL's host, or an SNMP agent's `host:port` as it is. */
export function hostOf(address: string): string {
  if (!/^[a-z]+:\/\//i.test(address)) return address;
  try {
    return new URL(address).host;
  } catch {
    return address;
  }
}

const WRITE = { "Content-Type": "application/json", "X-Dashboard-Package": "1" };

async function answer<T>(res: Response): Promise<T> {
  if (res.ok) return (await res.json()) as T;
  const text = await res.text().catch(() => "");
  let message = text || `HTTP ${res.status}`;
  try {
    message = (JSON.parse(text) as { error?: string }).error ?? message;
  } catch {
    // plain text
  }
  throw new Error(message);
}

export const listConnections = (pkg: string) => fetch(`/api/connections?package=${encodeURIComponent(pkg)}`, { cache: "no-store" }).then((r) => answer<Connection[]>(r));
export const saveConnection = (body: Record<string, unknown>) => fetch("/api/connections", { method: "POST", headers: WRITE, body: JSON.stringify(body) }).then((r) => answer<Connection>(r));
/** A Test's answer: each route's result, and for an SNMP agent its system group (`name`, `descr`, …). */
export interface Tested {
  ok: boolean;
  results: { path: string; ok: boolean; status?: number | null; error?: string | null }[];
  system?: { name?: string | null; descr?: string | null };
}
export const testConnection = (id: string) => fetch(`/api/connections/${encodeURIComponent(id)}/test`, { method: "POST", headers: WRITE }).then((r) => answer<Tested>(r));
/** " to <sysName>" when the Test reached an SNMP agent that says its name. */
const reached = (t: Tested): string => (typeof t.system?.name === "string" && t.system.name ? ` to ${t.system.name}` : "");
export const deleteConnection = (id: string) =>
  fetch(`/api/connections/${encodeURIComponent(id)}`, { method: "DELETE", headers: WRITE }).then((r) => (r.ok ? undefined : answer<never>(r)));

/** Whether the auth form needs a username (basic, a header shaped with `{user}`, or a sign-in whose fields name it). */
export function needsUser(auth: unknown): boolean {
  if (auth === "basic" || auth === "snmp-usm") return true;
  if (auth && typeof auth === "object") {
    const a = auth as { format?: unknown; login?: { fields?: Record<string, unknown> }; headers?: Record<string, unknown> };
    if (a.login) return Object.values(a.login.fields ?? {}).some((v) => typeof v === "string" && v.includes("{user}"));
    if (a.headers) return Object.values(a.headers).some((v) => typeof v === "string" && v.includes("{user}"));
    return typeof a.format === "string" && a.format.includes("{user}");
  }
  return false;
}

/** The key field's name: a password for a sign-in, else an API key. */
export const keyLabel = (auth: unknown): string =>
  auth === "snmp-community" ? "Community" : auth === "snmp-usm" ? "Authentication passphrase" : auth && typeof auth === "object" && "login" in auth ? "Password" : "API key";
/** Whether it needs a key at all. */
export const needsKey = (auth: unknown): boolean => auth !== undefined && auth !== "none" && !fileAuth(auth);

/** A `file` auth: the sign-in another app keeps in a file of the user's, sent to one origin only (no key to type). */
export function fileAuth(auth: unknown): { path: string; origin: string } | undefined {
  const f = auth && typeof auth === "object" ? (auth as { file?: { path?: unknown; origin?: unknown } }).file : undefined;
  return f && typeof f.path === "string" && typeof f.origin === "string" ? { path: f.path, origin: f.origin } : undefined;
}

interface ConnectionSectionProps {
  /** The package id (the placement's module). */
  pkg: string;
  /** The placement's `connection` setting. */
  value: string | undefined;
  onChange: (id: string | undefined) => void;
}

interface Draft {
  id?: string;
  type?: string;
  name: string;
  address: string;
  username: string;
  credential: string;
  ownCertificate: boolean;
  /** The saved one has a key, and this draft keeps it unless `credential` is typed or Remove key was pressed. */
  hasCredential: boolean;
  removeKey: boolean;
  /** A new connection added after the main one (More connections), not in its place. */
  addAsMore?: boolean;
  /** An SNMPv3 user's level, protocols and privacy passphrase (kept like the key: typed to replace, or removed). */
  snmp: SnmpSecurity;
  privacy: string;
  hasPrivacy: boolean;
  removePrivacy: boolean;
}

const SNMP_DEFAULT: SnmpSecurity = { level: "authPriv", auth: "SHA-256", priv: "AES-128" };
const fresh = (type?: string): Draft => ({
  type,
  name: "",
  address: "",
  username: "",
  credential: "",
  ownCertificate: false,
  hasCredential: false,
  removeKey: false,
  snmp: SNMP_DEFAULT,
  privacy: "",
  hasPrivacy: false,
  removePrivacy: false,
});

/** What the list says is saved for a connection. */
function savedText(a: unknown, c: Connection): string {
  if (snmpAuth(a) === "community") return c.hasCredential ? "Community saved" : "No community saved";
  if (snmpAuth(a) === "usm") return `SNMPv3 user ${c.username ?? ""}${c.snmp?.level === "noAuthNoPriv" ? "" : c.hasCredential ? ", passphrases saved" : ", no passphrase saved"}`;
  return needsKey(a) ? (c.hasCredential ? "Key saved" : "No key saved") : "No key needed";
}

export default function ConnectionSection({ pkg, value, onChange }: ConnectionSectionProps) {
  const [sources, setSources] = useState<PackageSources | null>(null);
  const [list, setList] = useState<Connection[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    const info = (await packages()).find((p) => p.id === pkg);
    const m = info && !info.problems ? widgetManifest(info) : undefined;
    setSources(m?.sources ?? null);
    if (m?.sources) setList(await listConnections(pkg).catch(() => []));
  }, [pkg]);
  useEffect(() => {
    void reload();
  }, [reload]);

  if (!sources) return null;
  // several connections (a widget whose `sources.max` allows them) are kept comma-separated, in order: the first is the main one
  const max = Math.max(1, Math.min(20, Number(sources.max ?? 1) || 1));
  const ids = (value ?? "").split(",").filter(Boolean).slice(0, max);
  const current = list.find((c) => c.id === ids[0]);
  const setIds = (next: (string | undefined)[]) => {
    const kept = [...new Set(next.filter((x): x is string => !!x))].slice(0, max);
    onChange(kept.length ? kept.join(",") : undefined);
  };
  const setMain = (id: string | undefined) => setIds([id, ...ids.slice(1)]);
  const types = sources.types ?? [];
  const typeOf = (id?: string) => types.find((t) => t.id === id);
  const auth = (d: Draft | Connection | null) => typeOf(d?.type ?? undefined)?.auth ?? sources.auth;
  const setup: SourceSetup = { ...(sources.setup ?? {}), ...(typeOf(draft?.type)?.setup ?? {}) };

  const edit = (c?: Connection) =>
    setDraft(
      c
        ? {
            ...fresh(c.type ?? undefined),
            id: c.id,
            name: c.name,
            address: c.address,
            username: c.username ?? "",
            ownCertificate: c.ownCertificate,
            hasCredential: c.hasCredential,
            snmp: { ...SNMP_DEFAULT, ...(c.snmp ?? {}) },
            hasPrivacy: !!c.hasPrivacy,
          }
        : fresh(types[0]?.id),
    );
  const save = async () => {
    if (!draft) return;
    setBusy(true);
    setStatus(null);
    try {
      // a file sign-in's address is its one origin
      const address = fileAuth(auth(draft))?.origin ?? draft.address;
      const body: Record<string, unknown> = { id: draft.id, package: pkg, type: draft.type, name: draft.name, address, username: draft.username, ownCertificate: draft.ownCertificate };
      if (draft.credential) body.credential = draft.credential;
      else if (draft.removeKey) body.credential = null;
      if (snmpAuth(auth(draft)) === "usm") {
        body.snmp = draft.snmp;
        if (draft.privacy) body.privacy = draft.privacy;
        else if (draft.removePrivacy) body.privacy = null;
      }
      const saved = await saveConnection(body);
      setDraft(null);
      await reload();
      // a new connection becomes the main one (or the next one, when the main one is set and more are allowed)
      setIds(draft.id ? ids : ids.length && ids.length < max && draft.addAsMore ? [...ids, saved.id] : [saved.id, ...ids.slice(1)]);
      const tested = await testConnection(saved.id).catch((e: Error) => ({ ok: false, results: [{ path: "", ok: false, error: e.message }] }));
      setStatus(tested.ok ? { ok: true, text: `Saved and connected${reached(tested)}` } : { ok: false, text: `Saved, but the test failed: ${tested.results.find((r) => !r.ok)?.error ?? "no answer"}` });
    } catch (e) {
      setStatus({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };
  const test = async () => {
    if (!current) return;
    setBusy(true);
    try {
      const t = await testConnection(current.id);
      setStatus(t.ok ? { ok: true, text: `Connected${reached(t)}` } : { ok: false, text: `Not connected: ${t.results.find((r) => !r.ok)?.error ?? "no test route"}` });
    } catch (e) {
      setStatus({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!current) return;
    await deleteConnection(current.id).catch(() => undefined);
    setIds(ids.filter((x) => x !== current.id));
    setStatus(null);
    await reload();
  };

  const field = (label: string, f: { label?: string; placeholder?: string; hint?: string } | undefined, input: ReactNode) => (
    <label className="flex flex-col gap-1">
      <span className="text-caption text-ui-2">{f?.label ?? label}</span>
      {input}
      {f?.hint && <span className="text-micro text-ui-3">{f.hint}</span>}
    </label>
  );

  return (
    <section aria-label="Connection" data-testid="connection-section" className="space-y-2 border-b border-ui-subtle px-4 py-3">
      <h3 className="flex items-center gap-1.5 text-caption font-medium uppercase tracking-wide text-ui-3">
        <Plug className="h-3.5 w-3.5" /> Connection
      </h3>
      {!draft && (
        <>
          <SelectField
            aria-label="Connection"
            value={current?.id ?? ""}
            onChange={(e) => (e.target.value === "+new" ? edit() : setMain(e.target.value || undefined))}
            options={[{ value: "", label: list.length ? "None" : "None saved yet" }, ...list.map((c) => ({ value: c.id, label: c.name ? `${c.name} · ${hostOf(c.address)}` : hostOf(c.address) })), { value: "+new", label: "New connection…" }]}
            className="w-full"
          />
          {current && (
            <div className="flex flex-wrap items-center gap-2 text-caption text-ui-3">
              <span>{savedText(auth(current), current)}</span>
              <span className="flex-1" />
              <Button small variant="ghost" disabled={busy} onClick={() => void test()}>
                Test
              </Button>
              <Button small variant="ghost" onClick={() => edit(current)}>
                Edit
              </Button>
              <Button small variant="danger" onClick={() => void remove()}>
                Delete
              </Button>
            </div>
          )}
          {max > 1 && current && (
            <div className="space-y-1.5" data-testid="more-connections">
              <p className="text-caption text-ui-3">More connections (this widget can show up to {max}):</p>
              {ids.slice(1).map((id, k) => (
                <div key={id} className="flex items-center gap-2">
                  <SelectField
                    aria-label={`Connection ${k + 2}`}
                    value={id}
                    onChange={(e) => setIds(ids.map((x, i) => (i === k + 1 ? e.target.value : x)))}
                    options={list.map((c) => ({ value: c.id, label: c.name ? `${c.name} · ${hostOf(c.address)}` : hostOf(c.address) }))}
                    className="min-w-0 flex-1"
                  />
                  <Button small variant="ghost" onClick={() => setIds(ids.filter((_, i) => i !== k + 1))}>
                    Remove
                  </Button>
                </div>
              ))}
              {ids.length < max && (
                <div className="flex flex-wrap gap-2">
                  {list.some((c) => !ids.includes(c.id)) && (
                    <Button small variant="ghost" onClick={() => setIds([...ids, list.find((c) => !ids.includes(c.id))?.id])}>
                      Add another connection
                    </Button>
                  )}
                  <Button small variant="ghost" onClick={() => setDraft({ ...fresh(types[0]?.id), addAsMore: true })}>
                    New connection…
                  </Button>
                </div>
              )}
            </div>
          )}
          {!current && !list.length && <p className="text-caption text-ui-3">This widget reads a server of yours. Add its address{needsKey(sources.auth) ? " and key" : ""} to show its data.</p>}
        </>
      )}
      {draft && (
        <div className="space-y-2">
          {setup.intro && <p className="text-caption text-ui-2">{setup.intro}</p>}
          {!!setup.steps?.length && (
            <ol className="list-decimal space-y-0.5 pl-5 text-caption text-ui-3">
              {setup.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          )}
          {setup.link && /^https:\/\//.test(setup.link.url) && (
            <a href={setup.link.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-caption text-ui-accent-text hover:underline">
              <ExternalLink className="h-3 w-3" /> {setup.link.label}
            </a>
          )}
          {types.length > 0 &&
            field("Kind", undefined, <SelectField aria-label="Kind" value={draft.type ?? ""} onChange={(e) => setDraft({ ...draft, type: e.target.value })} options={types.map((t) => ({ value: t.id, label: t.label }))} />)}
          {field("Name", setup.name, <Field aria-label="Connection name" value={draft.name} placeholder={setup.name?.placeholder ?? "Home lab"} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />)}
          {fileAuth(auth(draft)) ? (
            <p className="text-caption text-ui-2" data-testid="file-auth">
              Reads the sign-in in <code className="font-ui-mono">{fileAuth(auth(draft))!.path}</code> on this computer and sends it to{" "}
              <code className="font-ui-mono">{fileAuth(auth(draft))!.origin}</code> only. Nothing to type: sign in with that app.
            </p>
          ) : (
            field(
              "Address",
              setup.address,
              <Field
                aria-label="Address"
                mono
                value={draft.address}
                placeholder={setup.address?.placeholder ?? (sources.protocol === "snmp" ? "192.168.1.20 or nas.local:161" : "https://192.168.1.10:8006")}
                onChange={(e) => setDraft({ ...draft, address: e.target.value })}
              />,
            )
          )}
          {(needsUser(auth(draft)) || setup.username) &&
            field("Username", setup.username, <Field aria-label="Username" mono value={draft.username} placeholder={setup.username?.placeholder} onChange={(e) => setDraft({ ...draft, username: e.target.value })} />)}
          {snmpAuth(auth(draft)) === "usm" && (
            <>
              {field("Security level", undefined, <SelectField aria-label="Security level" value={draft.snmp.level} onChange={(e) => setDraft({ ...draft, snmp: { ...draft.snmp, level: e.target.value as SnmpLevel } })} options={SNMP_LEVELS} />)}
              {draft.snmp.level !== "noAuthNoPriv" &&
                field(
                  "Authentication protocol",
                  undefined,
                  <SelectField aria-label="Authentication protocol" value={draft.snmp.auth ?? "SHA-256"} onChange={(e) => setDraft({ ...draft, snmp: { ...draft.snmp, auth: e.target.value } })} options={SNMP_AUTH.map((v) => ({ value: v, label: v }))} />,
                )}
            </>
          )}
          {needsKey(auth(draft)) &&
            !(snmpAuth(auth(draft)) === "usm" && draft.snmp.level === "noAuthNoPriv") &&
            field(
              keyLabel(auth(draft)),
              setup.credential,
              <div className="flex gap-2">
                <Field
                  aria-label={keyLabel(auth(draft))}
                  type="password"
                  autoComplete="off"
                  mono
                  value={draft.credential}
                  placeholder={draft.hasCredential && !draft.removeKey ? "Saved · type to replace" : (setup.credential?.placeholder ?? "")}
                  onChange={(e) => setDraft({ ...draft, credential: e.target.value, removeKey: false })}
                  className="min-w-0 flex-1"
                />
                {draft.hasCredential && !draft.removeKey && (
                  <Button small variant="ghost" onClick={() => setDraft({ ...draft, credential: "", removeKey: true })}>
                    Remove key
                  </Button>
                )}
              </div>,
            )}
          {snmpAuth(auth(draft)) === "usm" && draft.snmp.level === "authPriv" && (
            <>
              {field(
                "Privacy protocol",
                undefined,
                <SelectField aria-label="Privacy protocol" value={draft.snmp.priv ?? "AES-128"} onChange={(e) => setDraft({ ...draft, snmp: { ...draft.snmp, priv: e.target.value } })} options={SNMP_PRIV.map((v) => ({ value: v, label: v }))} />,
              )}
              {field(
                "Privacy passphrase",
                setup.privacy,
                <div className="flex gap-2">
                  <Field
                    aria-label="Privacy passphrase"
                    type="password"
                    autoComplete="off"
                    mono
                    value={draft.privacy}
                    placeholder={draft.hasPrivacy && !draft.removePrivacy ? "Saved · type to replace" : (setup.privacy?.placeholder ?? "")}
                    onChange={(e) => setDraft({ ...draft, privacy: e.target.value, removePrivacy: false })}
                    className="min-w-0 flex-1"
                  />
                  {draft.hasPrivacy && !draft.removePrivacy && (
                    <Button small variant="ghost" onClick={() => setDraft({ ...draft, privacy: "", removePrivacy: true })}>
                      Remove
                    </Button>
                  )}
                </div>,
              )}
            </>
          )}
          {sources.protocol !== "snmp" && draft.address.startsWith("https:") && (
            <label className="flex items-center gap-2 text-caption text-ui-2">
              <Toggle checked={draft.ownCertificate} onChange={(on) => setDraft({ ...draft, ownCertificate: on })} label="Accept this server's own certificate" />
              Accept this server's own certificate (self-signed, as Proxmox and NAS boxes often are)
            </label>
          )}
          <p className="text-micro text-ui-3">
            {sources.protocol === "snmp" ? "The community and passphrases stay" : "The key stays"} in the app's server, encrypted for your Windows account. The widget never sees{" "}
            {sources.protocol === "snmp" ? "them" : "it"}.
          </p>
          <div className="flex justify-end gap-2">
            <Button small variant="ghost" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button small variant="primary" disabled={busy || (!fileAuth(auth(draft)) && !draft.address.trim())} onClick={() => void save()}>
              {busy ? "Saving…" : "Save and test"}
            </Button>
          </div>
        </div>
      )}
      {status && (
        <p role="status" className={`flex items-center gap-1.5 text-caption ${status.ok ? "text-ui-ok" : "text-ui-danger"}`}>
          {status.ok ? <CircleCheck className="h-3.5 w-3.5" /> : <CircleX className="h-3.5 w-3.5" />}
          {status.text}
        </p>
      )}
    </section>
  );
}
