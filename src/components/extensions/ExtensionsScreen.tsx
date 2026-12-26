import React from "react";
import { useExtensionMounts } from "../../hooks/useExtensionMounts";
import { useHeadingFocus } from "../../hooks/useHeadingFocus";
import { invoke } from "../../lib/backend";
import {
  type ExtensionsState,
  loadExtensions,
  operationRunning,
  updateAll,
} from "../../lib/extensions";
import { useHomebrewCatalog } from "../../lib/homebrew";
import { type Filters, marketplace, type Section } from "../../lib/marketplace";
import { Button } from "../ui/Button";
import { CheckStatusIndicator } from "../ui/CheckList";
import { IpodIcon } from "../ui/IpodIcon";
import { Sheet } from "../ui/Sheet";
import { ExtensionDetails } from "./ExtensionDetails";
import { ExtensionRow } from "./ExtensionRow";
import { ExtensionsToolbar, LibraryFilters } from "./ExtensionsToolbar";
import { HomebrewDetails, HomebrewRow } from "./Homebrew";
import { EjectError, RestartPanel } from "./RestartPanel";

const pageSize = 16;
type Selection = { kind: Section; id: string; origin: DOMRect };

export function ExtensionsScreen({ onBack }: { onBack: () => void }) {
  const state = useExtensionMounts();
  const headingRef = useHeadingFocus();
  const list = React.useRef<HTMLDivElement>(null);
  const [selected, select] = React.useState<Selection | null>(null);
  const [filters, setFilters] = React.useState<Filters>({
    tab: "browse",
    section: "extension",
    query: "",
    category: "all",
    compatibleOnly: false,
  });
  const [limit, setLimit] = React.useState(pageSize);
  const { catalog, device } = state;
  const { section, tab } = filters;
  const homebrew = useHomebrewCatalog(section !== "extension");
  const packages = homebrew.state.status === "ready" ? homebrew.state.entries : [];
  const { items, updateCount } = marketplace(state, packages, filters);
  const extension =
    selected?.kind === "extension"
      ? catalog.entries.find((item) => item.id === selected.id)
      : undefined;
  const entry = packages.find((item) => item.kind === selected?.kind && item.id === selected.id);
  const selectedItem = extension ?? entry;

  const showExtensions = section === "extension";
  const loadingExtensions = catalog.status === "idle" || catalog.status === "loading";
  const loading = showExtensions ? loadingExtensions : homebrew.state.status === "loading";
  let error = showExtensions ? catalog.error : undefined;
  if (!showExtensions && homebrew.state.status === "error") error = homebrew.state.error;
  const visible = tab === "browse" ? items.slice(0, limit) : items;
  const updateIds = tab === "updates" && showExtensions ? items.map((item) => item.id) : [];

  React.useLayoutEffect(() => {
    if (state.eject.status === "failed") list.current?.scrollTo(0, 0);
  }, [state.eject.status]);

  const end = React.useRef<HTMLDivElement>(null);
  const hasMore = visible.length < items.length;
  React.useEffect(() => {
    const marker = end.current;
    if (!hasMore || !marker) return;
    if (typeof IntersectionObserver === "undefined") {
      setLimit(items.length);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        setLimit(limit + pageSize);
      },
      { root: list.current, rootMargin: "0px 0px 320px" },
    );
    observer.observe(marker);
    return () => observer.disconnect();
  }, [hasMore, limit, items.length]);

  function change(patch: Partial<Filters>) {
    setFilters({ ...filters, ...patch });
    setLimit(pageSize);
    list.current?.scrollTo(0, 0);
  }

  function openExtension(id: string) {
    if (selected && catalog.entries.some((item) => item.id === id))
      select({ ...selected, kind: "extension", id });
  }

  return (
    <section className="flex h-full flex-col text-left" aria-labelledby="extensions-title">
      <h1 className="sr-only" id="extensions-title" ref={headingRef} tabIndex={-1}>
        Apps &amp; Extensions
      </h1>
      <ExtensionsToolbar {...{ state, filters, change, updateCount, onBack }} />
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-[190px] shrink-0 flex-col overflow-y-auto border-r border-line bg-surface px-[11px] py-5">
          <LibraryFilters {...{ state, filters, change }} />
          <div className="mt-7">
            <h2 className="sidebar-heading">Device</h2>
            <div className="flex items-center">
              <IpodIcon model={device.info?.modelNumber} />
              <DeviceLine state={state} />
            </div>
            {device.status === "absent" &&
              state.eject.status !== "ejected" &&
              navigator.platform.startsWith("Mac") && <MountIpod />}
            <RestartPanel state={state} />
          </div>
          <div className="mx-2 mt-auto pt-6">
            <Button.Root
              size="compact"
              className="w-full"
              disabled={loading || operationRunning(state)}
              onClick={() => {
                void loadExtensions();
                if (!showExtensions) homebrew.reload();
              }}
            >
              Refresh
            </Button.Root>
          </div>
        </aside>

        <div ref={list} className="min-w-0 flex-1 overflow-y-auto bg-panel px-4 pb-5 text-[13px]">
          <EjectError state={state} />
          {tab === "installed" &&
            showExtensions &&
            device.unrecognized?.map((path) => (
              <p key={path} className="mt-3 text-warning">
                Unrecognized extension: {path}
              </p>
            ))}
          {error && (
            <p role="alert" className="mt-3 text-error">
              {error}
            </p>
          )}
          {loading && (
            <p role="status" className="flex items-center gap-2 py-4 text-body">
              <CheckStatusIndicator status="checking" />
              Loading catalog…
            </p>
          )}
          {updateIds.length > 0 && (
            <div className="mt-3 flex justify-end">
              <Button.Root
                size="compact"
                intent="primary"
                disabled={operationRunning(state)}
                onClick={() => void updateAll(updateIds)}
              >
                Update all extensions
              </Button.Root>
            </div>
          )}
          {!loading &&
            !error &&
            !items.length &&
            (tab === "browse" || device.status === "ready") && (
              <p className="py-12 text-center text-body">{emptyMessage(filters)}</p>
            )}
          <ul>
            {visible.map((item) => {
              const key = `${item.kind}/${item.id}`;
              const onOpen = (origin: DOMRect) => select({ kind: item.kind, id: item.id, origin });
              if (item.kind === "extension")
                return (
                  <ExtensionRow
                    key={key}
                    state={state}
                    entry={item.entry}
                    copies={item.copies}
                    mode={tab === "installed" ? "installed" : "browse"}
                    onOpen={item.entry ? onOpen : undefined}
                  />
                );
              return (
                <HomebrewRow
                  key={key}
                  state={state}
                  item={item}
                  onOpen={onOpen}
                  installedTab={tab === "installed"}
                />
              );
            })}
          </ul>
          {hasMore && <div ref={end} aria-hidden="true" className="h-px" />}
        </div>
      </div>

      {selected && selectedItem && (
        <Sheet
          large
          label={selectedItem.name}
          origin={selected.origin}
          onDismiss={() => select(null)}
        >
          {extension && (
            <ExtensionDetails
              key={extension.id}
              state={state}
              entry={extension}
              onOpen={openExtension}
            />
          )}
          {entry && <HomebrewDetails state={state} entry={entry} onOpen={openExtension} />}
        </Sheet>
      )}
    </section>
  );
}

function emptyMessage({ tab, query, section }: Filters) {
  if (query.trim()) return "No results found.";
  if (tab === "updates") return "No updates available.";
  if (tab === "installed")
    return {
      extension: "No extensions installed.",
      app: "No apps installed.",
      game: "No games installed.",
    }[section];
  return "No items match these filters.";
}

const DeviceLine: React.FC<{ state: ExtensionsState }> = ({ state }) => {
  const { device } = state;
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5 text-[12px] leading-4 break-words text-body">
      {device.status === "ready" && device.info ? (
        <>
          <span>
            <strong className="text-[13px] font-medium text-ink">{device.info.model}</strong>
            <br />
            RepriseOS
            {device.info.repriseos !== "Development" && ` ${device.info.repriseos}`}
          </span>
          {device.info.repriseos === "Development" && (
            <span title={device.info.revision ?? undefined} className="extension-chip">
              Development
            </span>
          )}
          {device.info.api && <span>RVX API {device.info.api}</span>}
        </>
      ) : device.status === "loading" || device.status === "idle" ? (
        <>
          <CheckStatusIndicator status="checking" /> Looking for your iPod…
        </>
      ) : device.status === "absent" && state.eject.status === "ejected" ? (
        "iPod ejected"
      ) : device.status === "absent" ? (
        "Mount your RepriseOS iPod to install items."
      ) : (
        <span className="text-error">{device.error}</span>
      )}
    </p>
  );
};

function MountIpod() {
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState("");
  async function mount() {
    setPending(true);
    setError("");
    try {
      await invoke("mount_ipod");
    } catch (e) {
      setError(String(e));
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="mt-2">
      <Button.Root size="compact" disabled={pending} onClick={mount}>
        {pending ? "Mounting…" : "Mount FAT32 iPod"}
      </Button.Root>
      {error && (
        <p role="alert" className="text-[12px] break-words text-error">
          {error}
        </p>
      )}
    </div>
  );
}
