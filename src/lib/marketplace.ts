import { type CatalogEntry, type Category, compareVersions, searchCatalog } from "./catalog.ts";
import type { InstalledCart, InstalledExtension } from "./extensionDevice.ts";
import {
  availableUpdates,
  type ExtensionsState,
  entryStatus,
  installedCompatibility,
  installedVersion,
} from "./extensions.ts";
import { cartHomebrew, type HomebrewEntry } from "./homebrew.ts";

type Tab = "browse" | "installed" | "updates";
export type Section = "extension" | "app" | "game";
export interface Filters {
  tab: Tab;
  section: Section;
  query: string;
  category: Category | "all";
  compatibleOnly: boolean;
}

export type HomebrewItem = {
  kind: HomebrewEntry["kind"];
  id: string;
  entry?: HomebrewEntry;
  installed?: string;
  update: boolean;
  cart?: InstalledCart;
};

/** The Homebrew version an item needs beyond the installed one, if any. */
export function homebrewNeeded(state: ExtensionsState, entry?: HomebrewEntry) {
  if (!installedCompatibility("homebrew", state)?.compatible) return "Homebrew";
  const outdated =
    entry?.cart && compareVersions(installedVersion("homebrew", state) ?? "0", cartHomebrew) < 0;
  return outdated ? `Homebrew ${cartHomebrew}` : undefined;
}

/** Whether version `a` of a game is above `b`. Authors write any text there; one
 * that is no number is never above. */
function isNewer(a: string, b: string) {
  const [left, right] = [a, b].map((text) => text.trim().replace(/^v/i, ""));
  const numeric = [left, right].every((text) => /^\d+(\.\d+)*$/.test(text));
  return numeric && compareVersions(left, right) > 0;
}

export function homebrewItem(
  state: ExtensionsState,
  kind: HomebrewEntry["kind"],
  id: string,
  entry?: HomebrewEntry,
): HomebrewItem {
  const cart = state.device.carts?.find(
    (copy) => copy.kind === kind && copy.cartId === (entry ? entry.cart?.id : id),
  );
  if (cart || entry?.distribution === "cart") {
    // The author can release a game unchanged under a new version, and a copy
    // by hand can be newer than the catalog.
    const update = !!(
      cart &&
      entry?.package &&
      entry.package.sha256 !== cart.sha256 &&
      !isNewer(cart.version, entry.version ?? "")
    );
    return { id, kind, installed: cart?.version, entry, update, cart };
  }
  const copies = kind === "app" ? state.device.apps : state.device.games;
  const installed = copies?.find((copy) => copy.id === id)?.version;
  const update = !!(
    installed &&
    entry?.package &&
    entry.version &&
    compareVersions(entry.version, installed) > 0
  );
  return { id, kind, installed, entry, update };
}

type Item =
  | HomebrewItem
  | { kind: "extension"; id: string; entry?: CatalogEntry; copies?: InstalledExtension[] };

export function marketplace(state: ExtensionsState, catalog: HomebrewEntry[], filters: Filters) {
  const { tab, section, query, compatibleOnly } = filters;
  const { device } = state;
  const items: Item[] = [];
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  function matches(...parts: (string | undefined)[]) {
    const text = parts.join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  }

  if (section === "extension") {
    const updates = availableUpdates(state);
    const entries = state.catalog.entries;
    if (tab === "installed") {
      for (const id of new Set(device.installed.map((copy) => copy.id))) {
        const copies = device.installed.filter((copy) => copy.id === id);
        const entry = entries.find((item) => item.id === id);
        if (matches(id, copies[0].name, entry?.name, entry?.author, entry?.repo))
          items.push({ kind: "extension", id, entry, copies });
      }
    } else {
      const results =
        tab === "updates"
          ? updates.filter((entry) => matches(entry.name, entry.author, entry.repo))
          : searchCatalog(entries, {
              query,
              category: filters.category,
            });
      for (const entry of results) {
        if (tab === "browse" && entry.deprecated && !installedVersion(entry.id, state)) continue;
        if (
          tab === "browse" &&
          compatibleOnly &&
          entryStatus(entry, state).compatibility?.compatible === false
        )
          continue;
        items.push({ kind: "extension", id: entry.id, entry });
      }
    }
    return { items, updateCount: updates.length };
  }

  const copies = (section === "app" ? device.apps : device.games) ?? [];
  const entries = new Map(
    catalog.filter((entry) => entry.kind === section).map((entry) => [entry.id, entry]),
  );
  const inCatalog = [...entries.values()];
  const installed = [
    ...copies.map(({ id }) => {
      const entry = entries.get(id);
      // A folder can have the name of a game that is a single file.
      return { id, entry: entry?.distribution === "cart" ? undefined : entry };
    }),
    ...(device.carts ?? [])
      .filter((copy) => copy.kind === section)
      .map(({ cartId }) => {
        const entry = inCatalog.find((item) => item.cart?.id === cartId);
        return { id: entry?.id ?? cartId, entry };
      }),
  ];
  let updateCount = 0;
  for (const { id, entry } of tab === "installed"
    ? installed
    : inCatalog.map((entry) => ({ id: entry.id, entry }))) {
    const item = homebrewItem(state, section, id, entry);
    const compatible = !homebrewNeeded(state, entry);
    const canUpdate = item.update && compatible;
    if (canUpdate) updateCount++;
    if (tab === "updates" && !canUpdate) continue;
    if (tab === "browse" && compatibleOnly && (!entry?.package || (device.info && !compatible)))
      continue;
    if (matches(id, entry?.name ?? item.cart?.name, entry?.author, entry?.repo, entry?.description))
      items.push(item);
  }
  return { items, updateCount };
}
