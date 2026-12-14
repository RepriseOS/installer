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
  distribution: "package" | "source";
  version: string | null;
  release: string | null;
  package: CatalogFile | null;
  source_url: string;
  screenshots: string[];
}

function parseHomebrewCatalog(document: unknown): HomebrewEntry[] {
  const catalog = document as { schema?: unknown; entries?: unknown };
  if (catalog?.schema !== 1 || !Array.isArray(catalog.entries)) {
    throw new Error(`Unsupported homebrew catalog (schema ${String(catalog?.schema)}).`);
  }
  return (catalog.entries as HomebrewEntry[]).map((entry) => ({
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
