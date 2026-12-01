import { useCallback, useEffect, useState } from "react";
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

/** The imported packs the server lists, each checked again without its style sheet (cheap), and whether packs are off on this server. The code loads with the first call. */
export function useImportedPacks(): { packs: ImportedPack[]; refused: RefusedPack[]; off: boolean; refresh: () => Promise<void> } {
  const [packs, setPacks] = useState<ImportedPack[]>([]);
  const [refused, setRefused] = useState<RefusedPack[]>([]);
  const [off, setOff] = useState(false);
  const refresh = useCallback(async () => {
    try {
      const [store, imp, themes] = await Promise.all([import("@/looks/user-packs"), import("@/looks/user-pack-import"), import("@/looks/package-themes")]);
      await Promise.all([store.registerUserPacks(), themes.reloadPackageThemes().catch(() => [])]);
      const list = await store.listUserPacks();
      setOff(await store.userPacksOff());
      const packed: ImportedPack[] = themes.packageThemes().map((t) => ({
        id: t.id,
        name: t.title,
        size: 0,
        warnings: t.warnings.map(imp.describeIssue),
        trust: packageTrust(t.trust),
        package: t.origin === "unpacked" ? "folder" : t.trust.state === "verified" || t.trust.state === "checked" ? "themely" : "file",
      }));
      setRefused(themes.refusedPackageThemes().map((r) => ({ id: r.id, name: r.title, reasons: [...r.problems, ...r.issues.map(imp.describeIssue)] })));
      setPacks([
        ...(await Promise.all(
          list.map(async (p) => {
            try {
              return { ...p, warnings: store.userPackIssues(await store.readUserPack(p.id), "route").filter((i) => i.severity === "warn").map(imp.describeIssue) };
            } catch {
              return { ...p, warnings: [] };
            }
          })
        )),
        ...packed,
      ]);
    } catch {
      setPacks([]);
    }
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  return { packs, refused, off, refresh };
}
