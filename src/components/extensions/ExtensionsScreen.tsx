import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "framer-motion";
import React from "react";
import { useExtensionMounts } from "../../hooks/useExtensionMounts";
import { useHeadingFocus } from "../../hooks/useHeadingFocus";
import { invoke } from "../../lib/backend";
import {
  type ExtensionsState,
  licenseCarts,
  loadExtensions,
  operationRunning,
  updateAll,
} from "../../lib/extensions";
import { useHomebrewCatalog } from "../../lib/homebrew";
import { type Item, itemKey, libraryView } from "../../lib/marketplace";
import { Button } from "../ui/Button";
import { CheckStatusIndicator } from "../ui/CheckList";
import { IpodIcon } from "../ui/IpodIcon";
import { ExtensionDetails, LocalExtensionDetails } from "./ExtensionDetails";
import { ExtensionRow } from "./ExtensionRow";
import { ExtensionsToolbar, LibraryFilters, sectionNames } from "./ExtensionsToolbar";
import { HomebrewDetails, HomebrewRow } from "./Homebrew";
import { EjectError, RestartPanel } from "./RestartPanel";
import { useInfiniteList, useLibraryNavigation } from "./useLibraryNavigation";

function DetailsPane({ children }: { children: React.ReactNode }) {
  const present = useIsPresent();
  const reduced = useReducedMotion();
  return (
    <motion.div
      className="catalog-pane"
      inert={!present}
      initial={{ "--pane-progress": 0 }}
      animate={{ "--pane-progress": 1 }}
      transition={{ duration: reduced ? 0 : 0.18, ease: [0.2, 0.8, 0.2, 1] }}
      exit={{
        "--pane-progress": 0,
        transition: { duration: reduced ? 0 : 0.14, ease: [0.4, 0, 0.8, 1] },
      }}
    >
      {children}
    </motion.div>
  );
}

export function ExtensionsScreen({ onBack }: { onBack: () => void }) {
  const state = useExtensionMounts();
  const headingRef = useHeadingFocus();
  const { list, filters, change, limit, selection, select, setLimit } = useLibraryNavigation();
  const { catalog, device } = state;
  const { section, tab } = filters;
  const browse = tab === "browse";
  const homebrew = useHomebrewCatalog();
  const packages = homebrew.state.status === "ready" ? homebrew.state.entries : null;
  const { items, updateCount } = React.useMemo(
    () => libraryView(state, packages ?? [], filters),
    [state, packages, filters],
  );
  const visible = browse ? items.slice(0, limit) : items;
  const end = useInfiniteList(list, limit, setLimit, visible.length < items.length);
  const updateIds =
    tab === "updates"
      ? items.filter((item) => item.kind === "extension").map((item) => item.id)
      : [];
  const showExtensions = !browse || section === "extension";
  const showHomebrew = !browse || section !== "extension";
  const loading =
    (showExtensions && (catalog.status === "idle" || catalog.status === "loading")) ||
    (showHomebrew && homebrew.state.status === "loading");
  const errors = [
    showExtensions && catalog.error,
    showHomebrew && homebrew.state.status === "error" && homebrew.state.error,
  ].filter(Boolean);
  const busy = operationRunning(state);
  const title = browse ? sectionNames[section] : tab === "updates" ? "Updates" : "Installed";

  React.useEffect(() => {
    if (showHomebrew && !busy && device.carts?.length && packages) void licenseCarts(packages);
  }, [showHomebrew, busy, device.carts, packages]);

  React.useLayoutEffect(() => {
    if (state.eject.status === "failed") {
      select(null);
      list.current?.scrollTo(0, 0);
    }
  }, [state.eject.status, list, select]);

  const selected = selection && items.find((item) => itemKey(item) === selection.key);
  const hasSelection = !!selected;
  const links = selection?.links ?? [];
  const dependency = catalog.entries.find((entry) => entry.id === links[links.length - 1]);
  const backButton = React.useRef<HTMLButtonElement>(null);
  const opener = React.useRef<HTMLButtonElement | null>(null);
  const detailKey = dependency ? `dependency/${dependency.id}` : selection?.key;

  React.useLayoutEffect(() => {
    if (!selection) return;
    if (!hasSelection) {
      select(null);
      return;
    }
    if (selection.links.length || !matchMedia("(min-width: 1100px)").matches) {
      backButton.current?.focus({ preventScroll: true });
    } else {
      opener.current?.focus({ preventScroll: true });
    }
  }, [selection, hasSelection, select]);

  function back() {
    if (!selection) return;
    if (links.length) {
      select({ ...selection, links: links.slice(0, -1) });
    } else {
      select(null);
      requestAnimationFrame(() => opener.current?.focus({ preventScroll: true }));
    }
  }

  function openExtension(id: string) {
    if (selection && catalog.entries.some((item) => item.id === id)) {
      select({ ...selection, links: [...links, id] });
    }
  }

  function details(item: Item) {
    if (dependency)
      return <ExtensionDetails state={state} entry={dependency} onOpen={openExtension} />;
    if (item.kind !== "extension")
      return <HomebrewDetails state={state} item={item} onOpen={openExtension} />;
    if (item.entry)
      return <ExtensionDetails state={state} entry={item.entry} onOpen={openExtension} />;
    if (item.copies?.length) return <LocalExtensionDetails state={state} copies={item.copies} />;
  }

  return (
    <section
      className="flex h-full flex-col text-left"
      aria-labelledby="extensions-title"
      onKeyDown={(event) => {
        if (
          event.key === "Escape" &&
          selected &&
          !(
            event.target instanceof HTMLInputElement &&
            event.target.type === "search" &&
            filters.query
          )
        ) {
          event.preventDefault();
          back();
        }
      }}
    >
      <h1 className="sr-only" id="extensions-title" ref={headingRef} tabIndex={-1}>
        Apps &amp; Extensions
      </h1>
      <ExtensionsToolbar {...{ state, filters, change, updateCount, onBack }} />
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-[210px] shrink-0 flex-col border-r border-line bg-surface">
          <div className="min-h-0 flex-1 overflow-y-auto px-[11px] py-4">
            <LibraryFilters {...{ state, filters, change }} />
          </div>
          <div className="max-h-[55%] overflow-y-auto border-t border-line px-[11px] py-3">
            <h2 className="sidebar-heading">Device</h2>
            <div className="flex items-center">
              <IpodIcon model={device.info?.modelNumber} />
              <DeviceLine state={state} />
            </div>
            {device.status === "absent" &&
              state.eject.status !== "ejected" &&
              navigator.platform.startsWith("Mac") && <MountIpod />}
            <RestartPanel state={state} />
            <div className="mx-2 mt-3">
              <Button.Root
                size="compact"
                className="w-full"
                disabled={loading || busy}
                onClick={() => {
                  void loadExtensions();
                  homebrew.reload();
                }}
              >
                Refresh
              </Button.Root>
            </div>
          </div>
        </aside>

        <div className="catalog-workspace" data-open={!!selected}>
          <div className="catalog-list">
            <div className="catalog-bar">
              <h2 className="text-sm font-semibold">{title}</h2>
              <span className="text-xs text-muted">{items.length}</span>
              {updateIds.length > 0 && (
                <Button.Root
                  size="compact"
                  intent="primary"
                  className="ml-auto"
                  disabled={busy}
                  onClick={() => void updateAll(updateIds)}
                >
                  Update all extensions
                </Button.Root>
              )}
            </div>
            <div
              ref={list}
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2 text-[13px]"
            >
              <EjectError state={state} />
              {tab === "installed" &&
                device.unrecognized?.map((path) => (
                  <p key={path} className="mx-2 my-3 break-all text-warning">
                    Unrecognized extension: {path}
                  </p>
                ))}
              {errors.map((error) => (
                <p role="alert" key={String(error)} className="mx-2 my-3 text-error">
                  {error}
                </p>
              ))}
              {loading && (
                <p role="status" className="flex items-center gap-2 px-2 py-4 text-body">
                  <CheckStatusIndicator status="checking" /> Loading catalog…
                </p>
              )}
              {!loading && !errors.length && !items.length && (
                <p className="px-3 py-12 text-center text-body">
                  {!browse && device.status !== "ready"
                    ? "Connect your iPod to see this list."
                    : filters.query.trim()
                      ? "No results found."
                      : tab === "updates"
                        ? "No updates available."
                        : tab === "installed"
                          ? "No items installed."
                          : "No items match these filters."}
                </p>
              )}
              <ul aria-label={title}>
                {visible.map((item, index) => {
                  const key = itemKey(item);
                  const row = {
                    state,
                    selected: selection?.key === key,
                    tabIndex: (selection ? selection.key === key : index === 0) ? 0 : -1,
                    onOpen: (button: HTMLButtonElement) => {
                      opener.current = button;
                      select({ key, links: [] });
                    },
                  };
                  return (
                    <li key={key}>
                      {!browse && visible[index - 1]?.kind !== item.kind && (
                        <h3 className="sidebar-heading pt-2">{sectionNames[item.kind]}</h3>
                      )}
                      {item.kind === "extension" ? (
                        <ExtensionRow {...row} item={item} />
                      ) : (
                        <HomebrewRow {...row} item={item} />
                      )}
                    </li>
                  );
                })}
              </ul>
              {visible.length < items.length && (
                <div ref={end} aria-hidden="true" className="h-px" />
              )}
            </div>
          </div>
          <AnimatePresence>
            {selected && (
              <DetailsPane key="details">
                <div className="catalog-detail">
                  <div className="catalog-bar">
                    <button
                      type="button"
                      ref={backButton}
                      onClick={back}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded text-[13px] font-medium text-focus hover:underline focus-visible:outline-focus"
                    >
                      <svg width="8" height="13" viewBox="0 0 10 16" fill="none" aria-hidden="true">
                        <path
                          d="M8 2 2 8l6 6"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                      {links.length ? (
                        "Back"
                      ) : (
                        <>
                          <span className="min-[1100px]:hidden">Back to {title}</span>
                          <span className="max-[1100px]:hidden">Hide details</span>
                        </>
                      )}
                    </button>
                  </div>
                  <React.Fragment key={detailKey}>{details(selected)}</React.Fragment>
                </div>
              </DetailsPane>
            )}
          </AnimatePresence>
        </div>
      </div>
    </section>
  );
}

const DeviceLine: React.FC<{ state: ExtensionsState }> = ({ state }) => {
  const { device } = state;
  const version = device.info?.repriseos;
  const channel =
    version === "Development"
      ? "Development"
      : version?.split("+")[0].includes("-")
        ? "Beta"
        : "Stable";
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5 text-[12px] leading-4 break-words text-body">
      {device.status === "ready" && device.info ? (
        <>
          <span className="min-w-0">
            <strong className="text-[13px] font-medium text-ink">{device.info.model}</strong>
            <br />
            RepriseOS
            {device.info.repriseos !== "Development" && ` ${device.info.repriseos}`}
          </span>
          <span title={device.info.revision ?? undefined} className="extension-chip">
            {channel}
          </span>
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
