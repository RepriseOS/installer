import React from "react";
import type { CatalogFile } from "./catalog";

const homebrewCatalogUrl =
  (import.meta.env?.VITE_HOMEBREW_CATALOG_URL as string | undefined) ||
  "https://raw.githubusercontent.com/RepriseOS/homebrew/catalog/catalog-v1.json";

export const homebrewFolders = { app: "/Reprise/Apps/", game: "/Reprise/Games/" };

export interface HomebrewEntry {
  id: string;
  name: string;
  kind: "game" | "app";
  description?: string;
  controls?: { input: string; action: string }[];
  repo: string;
  path: string;
  distribution: "package" | "source" | "cart";
  version: string | null;
  release: string | null;
  package: CatalogFile | null;
  source_url: string;
  screenshots: string[];
  author?: string;
  eapp?: {
    version: string;
    package: CatalogFile;
    release: string;
    source_url: string;
    screenshots?: string[];
  };
  singleFile?: boolean;
  /** A PodBox Arcade game, one .pbg file. */
  cart?: { id: string; licence: string; notice: string; text: string };
}

/** The first Homebrew extension that opens .pbg files. */
export const cartHomebrew = "0.3.0";

type CartEntry = HomebrewEntry & {
  cart_id: string | null;
  license: string[];
  license_text?: string;
  notice: string;
};

function cartEntry({ cart_id, license, license_text, notice, ...entry }: CartEntry): HomebrewEntry {
  const cart = cart_id &&
    license_text && { id: cart_id, licence: license.join(", "), notice, text: license_text };
  // Without its licence a game is only linked to.
  return cart ? { ...entry, cart } : { ...entry, package: null };
}

export function parseHomebrewCatalog(document: unknown): HomebrewEntry[] {
  const catalog = document as { schema?: unknown; entries?: unknown; carts?: unknown };
  if (catalog?.schema !== 1 || !Array.isArray(catalog.entries)) {
    throw new Error(`Unsupported homebrew catalog (schema ${String(catalog?.schema)}).`);
  }
  const carts = Array.isArray(catalog.carts) ? (catalog.carts as CartEntry[]) : [];
  return [...(catalog.entries as HomebrewEntry[]), ...carts.map(cartEntry)].map((entry) => ({
    ...entry,
    screenshots: entry.screenshots ?? [],
  }));
}

type HomebrewState =
  | { status: "loading" }
  | { status: "ready"; entries: HomebrewEntry[] }
  | { status: "error"; error: string };

let cached: Promise<HomebrewEntry[]> | null = null;

function loadHomebrew(reload = false) {
  if (!cached || reload) {
    cached = fetch(homebrewCatalogUrl, { cache: "no-cache" }).then(async (response) => {
      if (!response.ok)
        throw new Error(`The apps and games catalog is unavailable (${response.status}).`);
      return parseHomebrewCatalog(await response.json());
    });
    cached.catch(() => {
      cached = null;
    });
  }
  return cached;
}

export function useHomebrewCatalog(enabled: boolean) {
  const [state, setState] = React.useState<HomebrewState>({ status: "loading" });
  const [attempt, setAttempt] = React.useState(0);
  React.useEffect(() => {
    if (!enabled) return;
    let live = true;
    setState({ status: "loading" });
    loadHomebrew(attempt > 0).then(
      (entries) => live && setState({ status: "ready", entries }),
      (error: unknown) =>
        live &&
        setState({
          status: "error",
          error: error instanceof Error ? error.message : String(error),
        }),
    );
    return () => {
      live = false;
    };
  }, [attempt, enabled]);
  return { state, reload: () => setAttempt((value) => value + 1) };
}
