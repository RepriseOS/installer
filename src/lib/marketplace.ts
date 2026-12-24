import { type CatalogEntry, type Category, compareVersions, searchCatalog } from "./catalog.ts";
import type { InstalledExtension } from "./extensionDevice.ts";
import {
  availableUpdates,
  type ExtensionsState,
  entryStatus,
  installedCompatibility,
  installedVersion,
} from "./extensions.ts";
import type { HomebrewEntry } from "./homebrew.ts";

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
};

export function homebrewItem(
  state: ExtensionsState,
  kind: HomebrewEntry["kind"],
  id: string,
  entry?: HomebrewEntry,
): HomebrewItem {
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

  const compatible = installedCompatibility("homebrew", state)?.compatible;
  const copies = (section === "app" ? device.apps : device.games) ?? [];
  const entries = new Map(
    catalog.filter((entry) => entry.kind === section).map((entry) => [entry.id, entry]),
  );
  const ids = tab === "installed" ? copies.map((copy) => copy.id) : entries.keys();
  let updateCount = 0;
  for (const id of ids) {
    const entry = entries.get(id);
    const item = homebrewItem(state, section, id, entry);
    const canUpdate = item.update && compatible;
    if (canUpdate) updateCount++;
    if (tab === "updates" && !canUpdate) continue;
    if (tab === "browse" && compatibleOnly && (!entry?.package || (device.info && !compatible)))
      continue;
    if (matches(id, entry?.name, entry?.repo, entry?.description)) items.push(item);
  }
  return { items, updateCount };
}
