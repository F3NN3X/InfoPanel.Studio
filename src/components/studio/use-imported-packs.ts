import { useCallback, useEffect, useRef, useState } from "react";
import type { PackTrust } from "@/looks/pack-trust";

/** A pack the user imported, with the warnings the validator gives it each time it loads (Q44: nothing is stored), and the server's word on its signatures. */
export interface ImportedPack {
  id: string;
  name: string;
  size: number;
  warnings: string[];
  trust?: PackTrust;
  /** A theme package (`theme.<publisher>.<name>`, the package store), not a pack in `/api/packs`: where it came from, for its card. */
  package?: "themely" | "file" | "folder";
  /** The server can't read it right now: it is still installed, and worn as it was read last. */
  unreadable?: boolean;
}

/** A theme package the store holds that the app does not wear, and why in words (`refusedPackageThemes`). */
export interface RefusedPack {
  id: string;
  name: string;
  reasons: string[];
}

/** A theme package's trust in the pack badges' words: Themely's automated check is a signature nobody reviewed. */
export function packageTrust(t: { state: string; signer: string | null; reason: string | null }): PackTrust {
  switch (t.state) {
    case "verified":
      return { state: "verified" };
    case "checked":
      return { state: "signed", publisher: "Themely (checked automatically)" };
    case "signed":
      return { state: "signed", ...(t.signer ? { publisher: t.signer } : null) };
    case "modified":
    case "revoked":
      return { state: t.state, ...(t.reason ? { reason: t.reason } : null) };
    default:
      return { state: "unverified" };
  }
}

export interface ImportedPacks {
  packs: ImportedPack[];
  refused: RefusedPack[];
  /** The packs and theme packages whose copies wait for the user: a change to them was cut short, and none is in use. */
  pending: string[];
  /** Packs are off on this server. */
  off: boolean;
  /** The last read failed: `packs` are those of the read before it, none when there was none. */
  unread: boolean;
  refresh: () => Promise<void>;
}

/** The imported packs the server lists, each checked again without its style sheet (cheap), and the theme packages. The code loads with the first call. */
export function useImportedPacks(): ImportedPacks {
  const [now, setNow] = useState<Omit<ImportedPacks, "refresh">>({ packs: [], refused: [], pending: [], off: false, unread: false });
  // the packs of the last list that was read: a failed read keeps them
  const read = useRef<ImportedPack[]>([]);
  const latest = useRef(0);
  const refresh = useCallback(async () => {
    const turn = ++latest.current;
    // a read asked for since has the newer answer, and nothing on screen asks any more once this is gone: either way this one changes nothing
    const stale = () => turn !== latest.current;
    try {
      const [store, imp, themes, scripted] = await Promise.all([import("@/looks/user-packs"), import("@/looks/user-pack-import"), import("@/looks/package-themes"), import("@/widgets/scripted/packages")]);
      const [list] = await Promise.all([store.readUserPackList(), scripted.refreshPackages()]);
      if (stale()) return;
      const readable = list.packs.filter((p) => !p.unreadable);
      await Promise.all([store.registerUserPacks(readable.map((p) => p.id)), themes.registerPackageThemes()]);
      if (stale()) return;
      const had = (id: string) => read.current.find((p) => p.id === id);
      const own = await Promise.all(
        list.packs.map(async (p): Promise<ImportedPack> => {
          // an entry that can't be read is listed by its id: what was known of it stays
          if (p.unreadable) return { ...(had(p.id) ?? { ...p, warnings: [] }), unreadable: true };
          if (list.unread) return had(p.id) ?? { ...p, warnings: [] };
          try {
            return { ...p, warnings: store.userPackIssues(await store.readUserPack(p.id), "route").filter((i) => i.severity === "warn").map(imp.describeIssue) };
          } catch {
            return { ...p, warnings: [] };
          }
        })
      );
      if (stale()) return;
      read.current = own;
      const unreadable = new Set(scripted.packageList().flatMap((p) => (p.unreadable ? [p.id] : [])));
      const packed: ImportedPack[] = themes.packageThemes().map((t) => ({
        id: t.id,
        name: t.title,
        size: 0,
        warnings: t.warnings.map(imp.describeIssue),
        trust: packageTrust(t.trust),
        package: t.origin === "unpacked" ? "folder" : t.trust.state === "verified" || t.trust.state === "checked" ? "themely" : "file",
        ...(unreadable.has(t.id) ? { unreadable: true } : null),
      }));
      setNow({
        packs: [...own, ...packed],
        refused: themes.refusedPackageThemes().map((r) => ({ id: r.id, name: r.title, reasons: [...r.problems, ...r.issues.map(imp.describeIssue)] })),
        pending: [...list.pending, ...scripted.pendingPackages().filter(themes.isPackageThemeId)],
        off: list.off,
        unread: list.unread || scripted.packagesUnread(),
      });
    } catch {
      if (!stale()) setNow((was) => ({ ...was, unread: true }));
    }
  }, []);
  useEffect(() => {
    void refresh();
    return () => void latest.current++;
  }, [refresh]);
  return { ...now, refresh };
}
