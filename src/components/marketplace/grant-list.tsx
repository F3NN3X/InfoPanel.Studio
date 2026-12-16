// What a package may do, in words, as the install sheets list it: one that reaches past this computer is marked.
import { ShieldAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { grantText, isWideGrant } from "./marketplace-model";

export function GrantList({ grants }: { grants: readonly string[] }) {
  if (!grants.length) return null;
  return (
    <ul className="space-y-1 text-body text-ui-1">
      {grants.map((g) => (
        <li key={g} className={cn("flex items-start gap-2", isWideGrant(g) && "text-ui-warn")}>
          {isWideGrant(g) ? <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" /> : <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-ui-3" />}
          {grantText(g)}
        </li>
      ))}
    </ul>
  );
}
