import { useSyncExternalStore } from "react";
import { packageList, packagesUnread, pendingPackages, subscribePackages } from "@/widgets/scripted/packages";

/** The package list as every part of the page shares it: the packages, the ids whose copies wait for the user, and whether the last read failed (both are then those of the read before it). It asks for nothing. */
export function usePackageList() {
  const list = useSyncExternalStore(subscribePackages, packageList);
  const pending = useSyncExternalStore(subscribePackages, pendingPackages);
  const unread = useSyncExternalStore(subscribePackages, packagesUnread);
  return { list, pending, unread };
}

/** What the notice over a list of packages says when it couldn't be read. */
export const unreadText = (listed: number) =>
  `The packages on this computer can't be read right now${listed ? ", so this is the list from the last time they could." : ", so none are listed."}`;
