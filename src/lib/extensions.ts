import { backendAvailable, invoke } from "./backend.ts";
import {
  type CatalogEntry,
  type Compatibility,
  checkCompatibility,
  compareVersions,
  type DeviceInfo,
  downloadPackage,
  extensionFolder,
  fetchCatalog,
  installOrder,
  parseCatalog,
  catalogUrl as standardCatalog,
} from "./catalog.ts";
import { errorDetail } from "./errors.ts";
import {
  type ExtensionDevice,
  type InstalledCart,
  type InstalledExtension,
  type InstalledGame,
  mountedDevice,
} from "./extensionDevice.ts";
import type { HomebrewEntry } from "./homebrew.ts";
import { appendSessionLog } from "./sessionLog.ts";

type StepStatus = "pending" | "checking" | "passed" | "failed";
interface OperationStep {
  label: string;
  status: StepStatus;
  detail?: string;
}
export interface Operation {
  kind: "install" | "update" | "remove" | "enable" | "disable";
  status: "running" | "done" | "failed";
  steps: OperationStep[];
  error?: string;
}

export interface ExtensionsState {
  catalog: {
    status: "idle" | "loading" | "ready" | "error";
    entries: CatalogEntry[];
    error?: string;
  };
  device: {
    status: "idle" | "loading" | "ready" | "absent" | "error";
    info: DeviceInfo | null;
    installed: InstalledExtension[];
    apps?: InstalledGame[];
    games?: InstalledGame[];
    carts?: InstalledCart[];
    unrecognized?: string[];
    error?: string;
  };
  operations: Record<string, Operation>;
  restartNeeded: boolean;
  eject: { status: "idle" | "ejecting" | "ejected" } | { status: "failed"; error: string };
}

const initialState: ExtensionsState = {
  catalog: { status: "idle", entries: [] },
  device: { status: "idle", info: null, installed: [] },
  operations: {},
  restartNeeded: false,
  eject: { status: "idle" },
};

let state = initialState;
let observedMounts: string | undefined;
interface Services {
  fetch: typeof fetch;
  device: ExtensionDevice;
  catalogUrl?: string;
}
let dependencies: Services | null = null;
const listeners = new Set<() => void>();

const publish = (next: ExtensionsState) => {
  state = next;
  for (const listener of listeners) listener();
};
export const getExtensionsState = () => state;
export function subscribeToExtensions(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Replaces the network and device for tests and previews. */
export function configureExtensions(next: Services) {
  dependencies = next;
  observedMounts = undefined;
  state = initialState;
}
function services() {
  dependencies ??= { fetch: (...args) => fetch(...args), device: mountedDevice };
  return dependencies;
}

export function operationRunning(current = state) {
  return (
    current.eject.status === "ejecting" ||
    Object.values(current.operations).some((operation) => operation.status === "running")
  );
}

export async function loadExtensions() {
  if (operationRunning() || state.catalog.status === "loading" || state.device.status === "loading")
    return;
  publish({
    ...state,
    operations: Object.fromEntries(
      Object.entries(state.operations).filter(([, op]) => op.status !== "done"),
    ),
    catalog: { ...state.catalog, status: "loading", error: undefined },
    device: { ...state.device, status: "loading", error: undefined },
  });
  await refreshDevice();
  await refreshCatalog();
}

export async function refreshCatalog(signal?: AbortSignal, cached = false) {
  const before = state.catalog;
  if (signal && (signal.aborted || before.status !== "ready" || operationRunning())) return;
  const { fetch: fetchImpl, catalogUrl } = services();
  const native = services().device === mountedDevice && backendAvailable();
  const snapshot = state.device;
  const stale = () =>
    signal?.aborted || state.catalog !== before || (native && state.device !== snapshot);
  try {
    const info = snapshot.info;
    const document = native
      ? await invoke<unknown>("extension_catalog", {
          cached,
          device: info?.api && info.firmwareId ? info : null,
          installed: snapshot.installed.map(({ id, sha256 }) => ({ id, sha256: sha256 ?? "" })),
        })
      : null;
    const entries = document
      ? parseCatalog(document, standardCatalog)
      : await fetchCatalog(fetchImpl, catalogUrl, signal);
    if (stale()) return;
    if (!signal) appendSessionLog(`Extension catalog loaded: ${entries.length} entries.`);
    publish({ ...state, catalog: { status: "ready", entries } });
  } catch (error) {
    if (stale()) return;
    const detail = errorDetail(error);
    appendSessionLog(`Extension catalog failed: ${detail}`);
    if (!signal) publish({ ...state, catalog: { ...before, status: "error", error: detail } });
  }
}

function loads(copy: InstalledExtension, current = state) {
  const info = current.device.info;
  return !info || checkCompatibility(copy, info).compatible;
}

/** The loader uses the first valid copy in path order, with /Reprise first. */
function activeCopy(id: string, current = state) {
  const copies = current.device.installed
    .filter((item) => item.id === id)
    .sort((a, b) => Number(b.folder === extensionFolder) - Number(a.folder === extensionFolder));
  return copies.find((item) => loads(item, current)) ?? copies[0];
}

/** Whether the firmware on the iPod loads the copy of `id` it picks and its required libraries. */
export function installedCompatibility(
  id: string,
  current = state,
  seen = new Set<string>(),
): Compatibility | null {
  const copy = activeCopy(id, current);
  const info = current.device.info;
  if (!copy || !info) return null;
  const result = checkCompatibility(copy, info);
  seen.add(id);
  for (const library of result.compatible ? copy.requires : []) {
    if (seen.has(library)) continue;
    const loaded =
      activeCopy(library, current)?.library &&
      installedCompatibility(library, current, seen)?.compatible;
    if (loaded) continue;
    const name = activeCopy(library, current)?.name ?? library;
    return {
      compatible: false,
      summary: "Missing library",
      reason: `Missing required library ${name}`,
    };
  }
  return result;
}

export function installedVersion(id: string, current = state) {
  return activeCopy(id, current)?.version;
}

/** The extension that lists the others on the iPod. It has no startup switch. */
const MANAGER_ID = "extension-management";

/** The catalog entry that replaces deprecated extension `id`. */
export function replacement(id: string, current = state) {
  const entry = current.catalog.entries.find((item) => item.id === id);
  if (!entry?.deprecated || !entry.replacement) return;
  const next = current.catalog.entries.find(
    (item) => item.id === entry.replacement && !item.deprecated,
  );
  if (
    !next ||
    next.blocked ||
    (current.device.info && !checkCompatibility(next, current.device.info).compatible)
  )
    return;
  return next;
}

export async function setStartup(id: string, enabled: boolean) {
  if (
    operationRunning() ||
    state.device.status !== "ready" ||
    !state.device.info ||
    activeCopy(id)?.enabled === undefined
  )
    return;
  const { device } = services();
  const token = state.device.info.token;
  await runSteps(id, enabled ? "enable" : "disable", [
    {
      label: "Save startup preference",
      run: async () => {
        await device.setStartup(id, enabled, token);
        publish({ ...state, restartNeeded: true });
      },
    },
  ]);
}

interface EntryStatus {
  installed?: string;
  /** The catalog entry an installed deprecated extension updates to. */
  replacement?: CatalogEntry;
  updateAvailable: boolean;
  /** The catalog version on this iPod. */
  compatibility: Compatibility | null;
  /** The installed copy, judged by its own package. */
  installedCompatibility: Compatibility | null;
  /** The catalog version can replace an installed copy the firmware does not load. */
  canReplace: boolean;
}
export function entryStatus(entry: CatalogEntry, current = state): EntryStatus {
  const installed = installedVersion(entry.id, current);
  const info = current.device.info;
  const next = replacement(entry.id, current);
  // A deprecated entry is judged by its replacement, which its update installs.
  const compatibility = info ? checkCompatibility(next ?? entry, info) : null;
  const copy = installed ? installedCompatibility(entry.id, current) : null;
  return {
    installed,
    replacement: next,
    updateAvailable:
      !!installed &&
      (!!next || !!entry.replaceInstalled || compareVersions(entry.version, installed) > 0),
    compatibility,
    installedCompatibility: copy,
    canReplace: copy?.compatible === false && compatibility?.compatible !== false,
  };
}

export function availableUpdates(current = state) {
  return current.catalog.entries.filter((entry) => {
    if (entry.custom) return false;
    const status = entryStatus(entry, current);
    const rebuild =
      status.canReplace &&
      status.installed &&
      compareVersions(entry.version, status.installed) === 0;
    return (status.updateAvailable || rebuild) && status.compatibility?.compatible;
  });
}

function setOperation(id: string, operation: Operation) {
  publish({ ...state, operations: { ...state.operations, [id]: operation } });
}

export function dismissOperation(id: string) {
  if (state.operations[id]?.status === "running") return;
  const { [id]: _, ...operations } = state.operations;
  publish({ ...state, operations });
}

async function refreshAfterOperation() {
  await refreshDevice();
  if (services().device === mountedDevice && state.catalog.entries.some((entry) => entry.sdk)) {
    await refreshCatalog(undefined, true);
  }
}

async function runSteps(
  id: string,
  kind: Operation["kind"],
  steps: { label: string; detail?: string; run: () => Promise<void> }[],
) {
  const view: OperationStep[] = steps.map(({ label, detail }) => ({
    label,
    detail,
    status: "pending",
  }));
  const update = (status: Operation["status"], error?: string) =>
    setOperation(id, { kind, status, steps: view.map((step) => ({ ...step })), error });
  update("running");
  for (const [index, step] of steps.entries()) {
    view[index].status = "checking";
    update("running");
    try {
      await step.run();
      view[index].status = "passed";
    } catch (error) {
      view[index].status = "failed";
      const detail = errorDetail(error);
      appendSessionLog(`Extension ${kind} failed for ${id}: ${detail}`);
      await refreshAfterOperation();
      if (state.operations[id]) update("failed", detail);
      return false;
    }
  }
  await refreshAfterOperation();
  if (state.operations[id]) update("done");
  return true;
}

/** Installs or updates an extension and any missing or outdated libraries it requires.
 * An installed deprecated extension updates to its replacement under its own operation.
 * Installing a replacement removes the copies of every extension it replaces, and keeps
 * it off at startup when one of them was off. */
export async function installExtension(requested: string) {
  if (
    operationRunning() ||
    state.catalog.status !== "ready" ||
    state.device.status !== "ready" ||
    !state.device.info
  )
    return;
  const { fetch: fetchImpl, device } = services();
  const next = installedVersion(requested) ? replacement(requested) : undefined;
  const id = next?.id ?? requested;
  const replaced = state.device.installed.filter((copy) => replacement(copy.id)?.id === id);
  const kind = installedVersion(id) || replaced.length ? "update" : "install";
  const catalog = state.catalog.entries;
  const info = state.device.info;
  const target = catalog.find((entry) => entry.id === id);
  const keepOff =
    target?.category !== "library" &&
    id !== MANAGER_ID &&
    replaced.some((copy) => copy.enabled === false);
  let order: CatalogEntry[];
  try {
    order = installOrder(id, catalog).filter(
      (entry) =>
        entry.id === id ||
        entry.replaceInstalled ||
        !installedVersion(entry.id) ||
        activeCopy(entry.id)?.library === false ||
        installedCompatibility(entry.id)?.compatible === false ||
        compareVersions(entry.version, installedVersion(entry.id) ?? "0") > 0,
    );
  } catch (error) {
    setOperation(requested, { kind, status: "failed", steps: [], error: errorDetail(error) });
    return;
  }

  const packages = new Map<string, ArrayBuffer>();
  const libraries = order.filter((entry) => entry.id !== id);
  appendSessionLog(
    `Extension ${kind} started: ${id}${libraries.length ? ` with ${libraries.map((e) => e.id).join(", ")}` : ""}.`,
  );
  const succeeded = await runSteps(requested, kind, [
    {
      label: "Check compatibility",
      detail: `RepriseOS ${info.repriseos}`,
      run: async () => {
        for (const entry of order) {
          if (entry.id !== id && entry.custom)
            throw new Error(`Review the custom ${entry.name} library before replacing it.`);
          const result = checkCompatibility(entry, info);
          if (!result.compatible) throw new Error(`${entry.name}: ${result.reason}.`);
        }
      },
    },
    ...order.map((entry) => ({
      label: `Download and verify ${entry.name} ${entry.version}`,
      detail: entry.id === id ? undefined : "Required",
      run: async () => {
        const bytes =
          entry.sdk && device === mountedDevice
            ? await invoke<ArrayBuffer>("extension_asset", {
                token: info.token,
                id: entry.id,
                sha256: entry.package.sha256,
              })
            : await downloadPackage(entry, fetchImpl);
        packages.set(entry.id, bytes);
      },
    })),
    {
      label: `Copy to ${extensionFolder}`,
      run: async () => {
        for (const entry of order) {
          const data = packages.get(entry.id) as ArrayBuffer;
          await device.write(
            { id: entry.id, version: entry.version },
            data,
            entry.package.sha256,
            info.token,
          );
          publish({ ...state, restartNeeded: true });
        }
      },
    },
    ...order
      .filter((entry) =>
        state.device.installed.some(
          (installed) => installed.id === entry.id && installed.folder === "/Revola/Extensions/",
        ),
      )
      .map((entry) => ({
        label: `Remove the old ${entry.name} from /Revola/Extensions/`,
        run: () => device.remove(entry.id, "/Revola/Extensions/", info.token),
      })),
    ...replaced.map((copy) => ({
      label: `Remove ${copy.name} from ${copy.folder}`,
      run: () => device.remove(copy.id, copy.folder, info.token),
    })),
    ...(keepOff && target
      ? [
          {
            label: `Keep ${target.name} off at startup`,
            run: () => device.setStartup(id, false, info.token),
          },
        ]
      : []),
  ]);
  if (succeeded) {
    appendSessionLog(`Extension ${kind} finished: ${id} ${order[order.length - 1]?.version}.`);
  }
}

export async function removeExtension(id: string) {
  if (operationRunning() || state.device.status !== "ready" || !state.device.info) return;
  const { device } = services();
  const token = state.device.info.token;
  const copies = state.device.installed.filter((entry) => entry.id === id);
  const succeeded = await runSteps(id, "remove", [
    {
      label: "Check other extensions",
      run: async () => {
        const dependent = state.device.installed.find((item) => item.requires.includes(id));
        if (dependent) throw new Error(`Required by ${dependent.name}.`);
      },
    },
    ...copies.map((copy) => ({
      label: `Remove from ${copy.folder}`,
      run: async () => {
        await device.remove(copy.id, copy.folder, token);
        publish({ ...state, restartNeeded: true });
      },
    })),
  ]);
  if (succeeded) {
    appendSessionLog(`Extension removed: ${id}.`);
  }
}

export async function changeHomebrew(
  type: "app" | "game",
  id: string,
  download?: { version: string; url: string; size: number; sha256: string; eapp?: boolean },
) {
  const token = state.device.info?.token;
  if (!token || operationRunning()) return;
  const copies = type === "app" ? state.device.apps : state.device.games;
  const installed = copies?.find((item) => item.id === id);
  const kind = download ? (installed ? "update" : "install") : "remove";
  await runSteps(`${type}/${id}`, kind, [
    {
      label: download ? `Download, verify and install ${type}` : `Remove ${type}`,
      run: async () => {
        if (download)
          await invoke("install_game", { token, kind: type, game: { ...download, id } });
        else await invoke("remove_game", { token, kind: type, id, eapp: installed?.eapp ?? false });
      },
    },
  ]);
}

/** The games whose licence is on the iPod since the installer started. */
const licensed = new Set<string>();

type CartEntry = HomebrewEntry & { cart: NonNullable<HomebrewEntry["cart"]> };

const cartLicence = ({ repo, cart }: CartEntry) => ({
  cartId: cart.id,
  licence: cart.licence,
  repository: `https://github.com/${repo}`,
  notice: cart.notice,
  text: cart.text,
});

/** Installs, updates or, without an entry, removes a PodBox Arcade game. */
export async function changeCart(
  type: "app" | "game",
  id: string,
  cartId: string,
  entry?: CartEntry & { package: NonNullable<HomebrewEntry["package"]> },
) {
  const token = state.device.info?.token;
  if (!token || operationRunning()) return;
  const installed = state.device.carts?.some(
    (copy) => copy.kind === type && copy.cartId === cartId,
  );
  const kind = entry ? (installed ? "update" : "install") : "remove";
  await runSteps(`${type}/${id}`, kind, [
    {
      label: entry ? `Download, verify and install ${type}` : `Remove ${type}`,
      run: async () => {
        if (!entry) {
          await invoke("remove_cart", { token, kind: type, cartId });
          licensed.clear();
          return;
        }
        const { url, size, sha256 } = entry.package;
        await invoke("install_cart", {
          token,
          kind: type,
          cart: { id, url, size, sha256 },
          licence: cartLicence(entry),
        });
      },
    },
  ]);
}

/** Adds the licences of catalog games that were copied to the iPod by hand, and
 * replaces those that changed in the catalog. */
export async function licenseCarts(entries: HomebrewEntry[]) {
  const token = state.device.info?.token;
  if (!token || operationRunning()) return;
  for (const copy of state.device.carts ?? []) {
    const entry = entries.find((item): item is CartEntry => item.cart?.id === copy.cartId);
    const key = `${token}/${copy.kind}/${copy.cartId}/${copy.sha256}`;
    if (entry?.package?.sha256 !== copy.sha256 || licensed.has(key)) continue;
    if (operationRunning()) return;
    licensed.add(key);
    try {
      await invoke("license_cart", { token, licence: cartLicence(entry) });
    } catch (error) {
      licensed.delete(key);
      appendSessionLog(`Could not add the licence of ${copy.name}: ${errorDetail(error)}`);
    }
  }
}

export async function updateAll(ids?: string[]) {
  const token = state.device.info?.token;
  for (const entry of availableUpdates()) {
    if (ids && !ids.includes(entry.id)) continue;
    if (state.device.info?.token !== token) break;
    // A replacement earlier in the list can already have installed this one.
    if (!availableUpdates().some((item) => item.id === entry.id)) continue;
    await installExtension(entry.id);
    if (state.operations[entry.id]?.status === "failed") return;
  }
}

export async function ejectAndReboot() {
  const info = state.device.info;
  if (
    operationRunning() ||
    state.device.status !== "ready" ||
    !state.restartNeeded ||
    !info?.ejectReboot ||
    !info.token
  )
    return;
  publish({ ...state, eject: { status: "ejecting" } });
  try {
    await services().device.ejectAndReboot(info.token);
    observedMounts = undefined;
    publish({
      ...state,
      device: { status: "absent", info: null, installed: [] },
      operations: {},
      restartNeeded: false,
      eject: { status: "ejected" },
    });
  } catch (error) {
    await refreshDevice();
    if (!state.device.info || state.device.info.token === info.token) {
      publish({ ...state, eject: { status: "failed", error: errorDetail(error) } });
    }
  }
}

export async function checkExtensionMounts(signal: AbortSignal) {
  if (
    signal.aborted ||
    operationRunning() ||
    state.device.status === "loading" ||
    state.catalog.status === "loading"
  )
    return;
  const previous = state.device;
  await refreshDevice(signal);
  if (!signal.aborted && state.device !== previous && services().device === mountedDevice) {
    publish({ ...state, catalog: { status: "loading", entries: [] } });
    await refreshCatalog();
  }
}

async function refreshDevice(signal?: AbortSignal) {
  const before = state;
  // A mount probe can finish after a manual refresh, write, eject, or navigation.
  const stale = () => signal && (signal.aborted || state !== before);
  try {
    const result = await services().device.read(signal ? observedMounts : undefined);
    if (!result || stale()) return;
    const { mounts, snapshot } = result;
    const changed =
      snapshot?.device.token !== state.device.info?.token ||
      (snapshot !== null && observedMounts !== undefined && mounts !== observedMounts);
    observedMounts = mounts;
    publish({
      ...state,
      ...(changed && { operations: {}, restartNeeded: false, eject: { status: "idle" as const } }),
      device: snapshot
        ? {
            status: "ready",
            info: snapshot.device,
            installed: snapshot.installed,
            games: snapshot.games,
            apps: snapshot.apps,
            carts: snapshot.carts,
            unrecognized: snapshot.unrecognized,
          }
        : { status: "absent", info: null, installed: [] },
    });
  } catch (error) {
    if (stale()) return;
    observedMounts = undefined;
    if (state.device.status === "error" && state.device.error === errorDetail(error)) return;
    publish({
      ...state,
      device: { info: null, installed: [], status: "error", error: errorDetail(error) },
    });
  }
}
