import { useState } from "react";
import { DEFAULT_API_BASE, normalizeApiBase } from "@/lib/data-api";
import { joinAddress, presetOf, presetUrl, splitAddress, type IdentityProbe, type Preset } from "@/lib/data-source";
import { identifyBase, useIdentity } from "@/lib/use-data-source";

export type ApiProbe = "idle" | "testing" | "ok" | "fail";

/**
 * The Data API address as a draft: `commit` saves a valid one through `onChange` (which writes `config.dataApiUrl`,
 * one undo step), `test` tries it and says what answered. The Connection card and the Data API popover share it, so
 * they read and write alike. The draft is edited whole (`edit`), as host and port (`editHost`, `editPort`), or by a
 * preset, which sets its app's default address and saves it at once.
 */
export function useApiAddress(value: string | undefined, onChange: (url: string) => void) {
  const saved = value ?? DEFAULT_API_BASE;
  const [draft, setDraft] = useState(saved);
  const [parts, setParts] = useState(() => partsOf(saved));
  const [probe, setProbe] = useState<ApiProbe>("idle");
  // What answers at the address last saved; a test asks the draft again.
  const [committed, setCommitted] = useState(() => normalizeApiBase(saved));
  const [tested, setTested] = useState<{ base: string; answer: IdentityProbe } | null>(null);
  const committedAnswer = useIdentity(committed);
  const base = normalizeApiBase(draft);

  const save = (next: string) => {
    setDraft(next);
    setCommitted(next);
    setParts(partsOf(next));
    if (next !== saved) onChange(next);
  };

  const commit = () => {
    if (base === null) return;
    save(base);
  };

  const test = async () => {
    if (base === null) return;
    setProbe("testing");
    const answer = await identifyBase(base, { fresh: true });
    setTested({ base, answer });
    setProbe(answer.ok ? "ok" : "fail");
  };

  const edit = (next: string) => {
    setDraft(next);
    const split = splitAddress(next);
    if (split) setParts(split);
    setProbe("idle");
  };

  /** The host and port fields: the draft follows them, invalid ("") while either is. */
  const editParts = (host: string, port: string) => {
    setParts((p) => ({ ...p, host, port }));
    setDraft(joinAddress(host, port, parts.scheme, parts.path) ?? "");
    setProbe("idle");
  };

  // Custom picked on a default address stays Custom (the address is kept, to be edited) until a preset is picked.
  const [customPicked, setCustomPicked] = useState(false);
  const preset: Preset = customPicked ? "custom" : presetOf(draft);
  const choosePreset = (next: Preset) => {
    const url = presetUrl(next);
    setCustomPicked(url === null);
    setProbe("idle");
    if (url) save(url);
  };

  const answer = tested && tested.base === base ? tested.answer : base === committed ? committedAnswer : undefined;
  return {
    draft,
    edit,
    host: parts.host,
    port: parts.port,
    editHost: (host: string) => editParts(host, parts.port),
    editPort: (port: string) => editParts(parts.host, port),
    preset,
    choosePreset,
    probe,
    base,
    valid: base !== null,
    commit,
    test,
    /** What answered at the address (the saved one, or the draft once tested); undefined while not known. */
    identity: answer?.ok ? answer.identity : answer ? null : undefined,
  };
}

function partsOf(address: string): { scheme: "http" | "https"; host: string; port: string; path: string } {
  return splitAddress(address) ?? { scheme: "http", host: "", port: "", path: "" };
}
