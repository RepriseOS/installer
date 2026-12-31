import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { mockIPC } from "@tauri-apps/api/mocks";
import { createMockBackend } from "../src/dev/mockBackend.ts";
import { findScenario } from "../src/dev/scenarios.ts";
import {
  categoryOf,
  checkCompatibility,
  compareVersions,
  downloadPackage,
  extensionWarnings,
  installOrder,
  parseCatalog,
  searchCatalog,
} from "../src/lib/catalog.ts";
import { mountedDevice } from "../src/lib/extensionDevice.ts";
import {
  availableUpdates,
  changeCart,
  changeHomebrew,
  checkExtensionMounts,
  configureExtensions,
  ejectAndReboot,
  entryStatus,
  getExtensionsState,
  installExtension,
  installedCompatibility,
  installedVersion,
  licenseCarts,
  loadExtensions,
  refreshCatalog,
  removeExtension,
  setStartup,
  updateAll,
} from "../src/lib/extensions.ts";
import { parseHomebrewCatalog } from "../src/lib/homebrew.ts";
import {
  homebrewItem,
  homebrewNeeded,
  itemKey,
  libraryView,
  marketplace,
} from "../src/lib/marketplace.ts";

const base = "https://example.test/catalog/catalog-v1.json";
const packages = new Map();

function entry(id, overrides = {}) {
  const data = new TextEncoder().encode(`rvx:${id}`);
  const sha256 = createHash("sha256").update(data).digest("hex");
  packages.set(`https://example.test/catalog/assets/${id}/${sha256}/${id}.rvx`, data);
  return {
    id,
    name: id[0].toUpperCase() + id.slice(1),
    description: `${id} description`,
    version: "0.1.0",
    author: "RevolaOS",
    license: "GPL-3.0-only",
    category: "effects",
    api: "1.78",
    requires: [],
    firmware_id: "660eb6ff",
    repo: "RepriseOS/repriseos-extensions",
    source_path: `extensions/${id}`,
    tag_prefix: `${id}/v`,
    details: "Details",
    release: null,
    package: { url: `assets/${id}/${sha256}/${id}.rvx`, sha256, size: data.byteLength },
    screenshots: [],
    ...overrides,
  };
}

const document = {
  schema_version: 1,
  extensions: [
    entry("balance"),
    entry("crossfeed", { requires: ["dsp"] }),
    entry("dsp", { category: "library", api: "1.74" }),
    entry("night-shift", { category: "system", api: "1.81" }),
    entry("future", { api: "1.90" }),
  ],
};
const device = {
  model: "iPod classic 7G",
  repriseos: "0.4.0",
  api: "1.82",
  firmwareId: "660eb6ff",
};

function fakeFetch(overrides = {}) {
  return async (url) => {
    if (url === base) return new Response(JSON.stringify(document));
    const data = overrides[url] ?? packages.get(url);
    return data ? new Response(data) : new Response("missing", { status: 404 });
  };
}

test("an open catalog picks up new screenshots and keeps them if the next refresh fails", async () => {
  const shot = (name) => ({ url: `assets/${name}.png`, alt: name });
  let listing = entry("night-shift", { screenshots: [shot("picker")] });
  const fetch = async () => {
    if (!listing) throw new Error("offline");
    return Response.json({ schema_version: 1, extensions: [listing] });
  };
  configureExtensions({ fetch, device: simulatedDevice(), catalogUrl: base });
  await loadExtensions();
  const device = getExtensionsState().device;
  listing = entry("night-shift", { version: "0.1.1", screenshots: [shot("on"), shot("off")] });
  const { signal } = new AbortController();
  await refreshCatalog(signal);
  const catalog = getExtensionsState().catalog;
  assert.equal(catalog.entries[0].version, "0.1.1");
  assert.deepEqual(
    catalog.entries[0].screenshots.map((s) => s.url),
    [new URL("assets/on.png", base).href, new URL("assets/off.png", base).href],
  );
  assert.equal(getExtensionsState().device, device);
  listing = null;
  await refreshCatalog(signal);
  assert.equal(getExtensionsState().catalog, catalog);
});

function simulatedDevice(copies = [], info = device) {
  const installed = new Map();
  function store(id, version, api, sdk, file = id) {
    const entry = document.extensions.find((item) => item.id === id);
    installed.set(file, {
      id,
      version,
      name: entry.name,
      requires: entry.requires,
      library: entry.category === "library",
      api: api ?? entry.api,
      firmware_id: entry.firmware_id,
      sdk: sdk ?? api ?? entry.api,
    });
  }
  store("balance", "0.1.0");
  store("night-shift", "0.0.9");
  for (const copy of copies) store(...copy);
  return {
    async read() {
      // The installer lists the files by path.
      const files = [...installed.keys()].sort().map((file) => installed.get(file));
      return {
        mounts: "first",
        snapshot: { device: { ...info, token: "first" }, installed: files },
      };
    },
    async write({ id, version }) {
      store(id, version);
    },
    async remove(id) {
      for (const [file, copy] of installed) if (copy.id === id) installed.delete(file);
    },
  };
}

test("catalog assets resolve relative to the catalog and versions compare numerically", () => {
  const catalog = parseCatalog(document, base);
  assert.equal(
    catalog[0].package.url.startsWith("https://example.test/catalog/assets/balance/"),
    true,
  );
  assert.throws(() => parseCatalog({ schema_version: 2, extensions: [] }, base), /Unsupported/);
  assert.equal(compareVersions("0.10.0", "0.9.9"), 1);
  assert.equal(compareVersions("1.82", "1.82"), 0);
});

test("compatibility follows firmware, API, RepriseOS version and models", () => {
  const catalog = parseCatalog(document, base);
  const byId = Object.fromEntries(catalog.map((item) => [item.id, item]));
  assert.deepEqual(checkCompatibility(byId.balance, device), { compatible: true });
  assert.equal(checkCompatibility(byId.future, device).compatible, false);
  assert.equal(
    checkCompatibility({ ...byId.balance, firmware_id: "00000000" }, device).compatible,
    false,
  );
  assert.equal(
    checkCompatibility({ ...byId.balance, min_repriseos: "0.5.0" }, device).compatible,
    false,
  );
  assert.equal(
    checkCompatibility({ ...byId.balance, models: ["iPod classic 6G"] }, device).warning,
    "Not tested on iPod classic 7G",
  );
});

test("an extension for an older major asks for no newer RepriseOS", () => {
  const { balance } = Object.fromEntries(
    parseCatalog(document, base).map((item) => [item.id, item]),
  );
  assert.deepEqual(checkCompatibility(balance, { ...device, api: "3.0" }), {
    compatible: false,
    summary: "Older build",
    reason: `Built for an older RepriseOS (API ${balance.api})`,
  });
});

test("capabilities that change the iPod's software are named", () => {
  assert.deepEqual(extensionWarnings({ capabilities: ["raw-sites", "player", "interface"] }), [
    "Replaces the iPod's menus and screens",
    "Changes parts of the iPod software directly",
  ]);
  assert.deepEqual(extensionWarnings({ capabilities: ["player"] }), []);
  assert.deepEqual(extensionWarnings({}), []);
});

test("a known release names the RepriseOS to install instead of the API", () => {
  const future = parseCatalog(document, base).find((item) => item.id === "future");
  assert.equal(checkCompatibility(future, device).reason, "Needs a newer RepriseOS (API 1.90)");
  assert.equal(
    checkCompatibility({ ...future, min_repriseos: "0.6.0" }, device).reason,
    "Needs RepriseOS 0.6.0",
  );
  assert.equal(
    checkCompatibility({ ...future, min_repriseos: "0.4.0" }, device).reason,
    "Needs a newer RepriseOS (API 1.90)",
  );
});

test("installed copies are judged by their own API and the loader's choice", async () => {
  configureExtensions({
    fetch: fakeFetch(),
    device: simulatedDevice([
      ["night-shift", "0.2.0", "1.90", undefined, "a-newer-copy"],
      ["crossfeed", "0.2.0", "1.90"],
    ]),
    catalogUrl: base,
  });
  await loadExtensions();
  // The too-new copy is skipped, so the other one runs and can update.
  assert.equal(installedVersion("night-shift"), "0.0.9");
  assert.deepEqual(installedCompatibility("night-shift"), { compatible: true });
  assert.deepEqual(
    availableUpdates().map((item) => item.id),
    ["night-shift"],
  );
  // The only crossfeed copy is too new: newer than the catalog, but not loaded.
  assert.equal(installedVersion("crossfeed"), "0.2.0");
  assert.equal(installedCompatibility("crossfeed").reason, "Needs a newer RepriseOS (API 1.90)");
  assert.equal(installedCompatibility("dsp"), null);
  const crossfeed = getExtensionsState().catalog.entries.find((item) => item.id === "crossfeed");
  assert.equal(entryStatus(crossfeed).canReplace, true);
});

test("a copy whose required library the firmware skips does not load either", async () => {
  configureExtensions({
    fetch: fakeFetch(),
    device: simulatedDevice([
      ["dsp", "0.2.0", "1.90"],
      ["crossfeed", "0.1.0"],
    ]),
    catalogUrl: base,
  });
  await loadExtensions();
  assert.equal(installedCompatibility("crossfeed").reason, "Missing required library Dsp");
  const crossfeed = getExtensionsState().catalog.entries.find((item) => item.id === "crossfeed");
  assert.equal(entryStatus(crossfeed).canReplace, true);
  assert.ok(availableUpdates().some((entry) => entry.id === "crossfeed"));
});

test("a library copy the firmware skips is reinstalled with its dependent", async () => {
  configureExtensions({
    fetch: fakeFetch(),
    device: simulatedDevice([["dsp", "0.2.0", "1.90"]]),
    catalogUrl: base,
  });
  await loadExtensions();
  await installExtension("crossfeed");
  assert.deepEqual(
    getExtensionsState().operations.crossfeed.steps.map((step) => step.label),
    [
      "Check compatibility",
      "Download and verify Dsp 0.1.0",
      "Download and verify Crossfeed 0.1.0",
      "Copy to /Reprise/Extensions/",
    ],
  );
  assert.deepEqual(installedCompatibility("dsp"), { compatible: true });
});

test("an update the iPod cannot load leaves the installed copy compatible", async () => {
  configureExtensions({
    fetch: fakeFetch(),
    device: simulatedDevice([["future", "0.0.1", "1.78"]]),
    catalogUrl: base,
  });
  await loadExtensions();
  assert.deepEqual(installedCompatibility("future"), { compatible: true });
  const future = getExtensionsState().catalog.entries.find((item) => item.id === "future");
  assert.equal(entryStatus(future).canReplace, false);
  assert.equal(
    availableUpdates().some((item) => item.id === "future"),
    false,
  );
});

test("a firmware with an SDK floor refuses older builds and offers rebuilt releases", async () => {
  const floor = { ...device, repriseos: "0.5.0", api: "1.86", sdkFloor: "1.86" };
  const rebuilt = {
    ...document,
    extensions: document.extensions.map((item) =>
      item.id === "night-shift" ? { ...item, version: "0.1.3", api: "1.86" } : item,
    ),
  };
  configureExtensions({
    fetch: async (url) =>
      url === base ? Response.json(rebuilt) : new Response("missing", { status: 404 }),
    device: simulatedDevice(
      [
        ["night-shift", "0.1.2", "1.84", "1.84"],
        ["crossfeed", "0.1.1", "1.84", "1.86"],
        ["dsp", "0.1.0", "1.74", "1.85"],
      ],
      floor,
    ),
    catalogUrl: base,
  });
  await loadExtensions();
  // The copy of Night Shift predates the floor; the catalog's rebuilt release loads.
  assert.equal(installedCompatibility("night-shift").reason, "Built for an older RepriseOS");
  const entries = getExtensionsState().catalog.entries;
  const nightShift = entries.find((item) => item.id === "night-shift");
  assert.deepEqual(entryStatus(nightShift).compatibility, { compatible: true });
  assert.equal(entryStatus(nightShift).canReplace, true);
  // A library packed before the floor fails its user; the catalog's build is as old.
  assert.equal(installedCompatibility("dsp").summary, "Older build");
  assert.equal(installedCompatibility("crossfeed").reason, "Missing required library Dsp");
  const dsp = entries.find((item) => item.id === "dsp");
  assert.equal(entryStatus(dsp).compatibility.summary, "Older build");
  assert.equal(entryStatus(dsp).canReplace, false);
  const repacked = { ...dsp, sdk: "1.86" };
  assert.equal(checkCompatibility(repacked, floor).compatible, true);
  assert.equal(checkCompatibility({ ...repacked, blocked: true }, floor).compatible, false);
  // Catalog builds that predate the floor are neither installable nor updates.
  assert.deepEqual(
    availableUpdates().map((item) => item.id),
    ["night-shift"],
  );
  assert.equal(
    entryStatus(entries.find((item) => item.id === "balance")).compatibility.summary,
    "Older build",
  );
  // An entry above the device's API still asks for a newer RepriseOS.
  assert.equal(
    entryStatus(entries.find((item) => item.id === "future")).compatibility.summary,
    "Needs newer RepriseOS",
  );
});

test("a firmware without an SDK floor loads every build of its major", async () => {
  configureExtensions({
    fetch: fakeFetch(),
    device: simulatedDevice([["night-shift", "0.1.2", "1.81", "1.81"]]),
    catalogUrl: base,
  });
  await loadExtensions();
  assert.deepEqual(installedCompatibility("night-shift"), { compatible: true });
});

test("development bypasses the OS release gate but respects known RVX requirements", () => {
  const balance = parseCatalog(document, base)[0];
  const dev = { ...device, repriseos: "Development", api: "1.81" };
  assert.equal(checkCompatibility({ ...balance, min_repriseos: "0.5.0" }, dev).compatible, true);
  assert.equal(checkCompatibility({ ...balance, api: "1.82" }, dev).compatible, false);
  assert.equal(checkCompatibility({ ...balance, api: "2.0" }, dev).compatible, false);
  assert.equal(
    checkCompatibility(balance, { ...dev, api: null, firmwareId: null }).compatible,
    true,
  );
  assert.equal(checkCompatibility(balance, { ...device, repriseos: "0.3.2" }).compatible, false);
  assert.equal(checkCompatibility(balance, { ...device, api: null }).compatible, false);
});

test("dependencies install first and missing or circular ones are rejected", () => {
  const catalog = parseCatalog(document, base);
  assert.deepEqual(
    installOrder("crossfeed", catalog).map((item) => item.id),
    ["dsp", "crossfeed"],
  );
  const missing = catalog.map((item) =>
    item.id === "crossfeed" ? { ...item, requires: ["nothing"] } : item,
  );
  assert.throws(() => installOrder("crossfeed", missing), /requires nothing/);
  const loop = catalog.map((item) =>
    item.id === "dsp" ? { ...item, requires: ["crossfeed"] } : item,
  );
  assert.throws(() => installOrder("crossfeed", loop), /circular/);
});

test("search hides libraries and matches name, author and repo", () => {
  const catalog = parseCatalog(document, base);
  assert.equal(
    searchCatalog(catalog).some((item) => item.id === "dsp"),
    false,
  );
  assert.deepEqual(
    searchCatalog(catalog, { query: "night" }).map((item) => item.id),
    ["night-shift"],
  );
  assert.equal(searchCatalog(catalog, { query: "revolaos" }).length, 4);
  assert.deepEqual(
    searchCatalog(catalog, { category: "system" }).map((item) => item.id),
    ["night-shift"],
  );
});

test("codecs and display have their own category and an unknown one lists as Other", () => {
  assert.equal(categoryOf("codecs"), "codecs");
  assert.equal(categoryOf("display"), "display");
  assert.equal(categoryOf("telescopes"), "other");
  assert.equal(categoryOf("toString"), "other");
  const catalog = parseCatalog(document, base).map((item) =>
    item.id === "night-shift" ? { ...item, category: "telescopes" } : item,
  );
  assert.deepEqual(
    searchCatalog(catalog, { category: "other" }).map((item) => item.id),
    ["night-shift"],
  );
});

test("downloads must match the catalog checksum", async () => {
  const [balance] = parseCatalog(document, base);
  assert.equal((await downloadPackage(balance, fakeFetch())).byteLength, balance.package.size);
  const tampered = fakeFetch({ [balance.package.url]: new TextEncoder().encode("rvx:balanxe") });
  await assert.rejects(downloadPackage(balance, tampered), /checksum/);
});

test("install adds libraries, updates replace the copy and removal respects dependents", async () => {
  configureExtensions({
    fetch: fakeFetch(),
    device: simulatedDevice(),
    catalogUrl: base,
  });

  await loadExtensions();
  assert.equal(getExtensionsState().catalog.status, "ready");
  assert.deepEqual(
    availableUpdates().map((item) => item.id),
    ["night-shift"],
  );

  await installExtension("crossfeed");
  const install = getExtensionsState().operations.crossfeed;
  assert.equal(install.status, "done");
  assert.deepEqual(
    install.steps.map((step) => step.label),
    [
      "Check compatibility",
      "Download and verify Dsp 0.1.0",
      "Download and verify Crossfeed 0.1.0",
      "Copy to /Reprise/Extensions/",
    ],
  );
  assert.equal(installedVersion("dsp"), "0.1.0");
  assert.equal(getExtensionsState().restartNeeded, true);

  await installExtension("night-shift");
  assert.equal(getExtensionsState().operations["night-shift"].status, "done");
  assert.deepEqual(
    getExtensionsState()
      .device.installed.filter((item) => item.id === "night-shift")
      .map((item) => item.version),
    ["0.1.0"],
  );

  await removeExtension("dsp");
  const blocked = getExtensionsState().operations.dsp;
  assert.equal(blocked.status, "failed");
  assert.match(blocked.error, /Required by Crossfeed/);
  assert.equal(installedVersion("dsp"), "0.1.0");

  await installExtension("future");
  assert.match(getExtensionsState().operations.future.error, /newer RepriseOS/);
  assert.equal(installedVersion("future"), undefined);
});

test("a failed copy does not offer a retry on a different iPod", async () => {
  let token = "first";
  const mounted = {
    async read() {
      return { mounts: token, snapshot: { device: { ...device, token }, installed: [] } };
    },
    async write() {
      token = "second";
      throw new Error("The iPod changed");
    },
  };
  configureExtensions({ fetch: fakeFetch(), device: mounted, catalogUrl: base });
  await loadExtensions();
  await installExtension("balance");
  assert.equal(getExtensionsState().device.info.token, "second");
  assert.equal(getExtensionsState().operations.balance, undefined);
});

test("eject and reboot is gated by firmware, excludes writes and keeps a failed eject retryable", async () => {
  const mounted = simulatedDevice();
  const read = mounted.read;
  let supported = false;
  mounted.read = async () => {
    const snapshot = await read();
    snapshot.snapshot.device.ejectReboot = supported;
    return snapshot;
  };
  let attempts = 0;
  mounted.ejectAndReboot = async (token) => {
    assert.equal(token, "first");
    attempts++;
    if (attempts === 1) throw new Error("busy");
  };
  configureExtensions({ fetch: fakeFetch(), device: mounted, catalogUrl: base });
  await loadExtensions();
  await removeExtension("balance");
  await ejectAndReboot();
  assert.equal(attempts, 0);
  supported = true;
  await loadExtensions();
  await ejectAndReboot();
  assert.equal(getExtensionsState().eject.error, "busy");
  assert.equal(getExtensionsState().restartNeeded, true);
  const pending = ejectAndReboot();
  await installExtension("balance");
  await pending;
  assert.equal(attempts, 2);
  assert.equal(getExtensionsState().device.status, "absent");
  assert.equal(getExtensionsState().eject.status, "ejected");
  assert.equal(getExtensionsState().restartNeeded, false);
});

test("reconnecting after eject refreshes installed versions and clears the old device state", async () => {
  const mounted = simulatedDevice();
  const original = mounted.read;
  let attached = true;
  let inventories = 0;
  mounted.read = async (known) => {
    const mounts = attached ? "same-ipod" : "empty";
    if (known === mounts) return null;
    if (!attached) return { mounts, snapshot: null };
    inventories++;
    const { snapshot } = await original();
    snapshot.device.ejectReboot = true;
    return { mounts, snapshot };
  };
  mounted.ejectAndReboot = async () => {
    attached = false;
  };
  configureExtensions({ fetch: fakeFetch(), device: mounted, catalogUrl: base });
  await loadExtensions();
  await removeExtension("balance");
  await ejectAndReboot();
  const signal = new AbortController().signal;
  await checkExtensionMounts(signal);
  assert.equal(getExtensionsState().eject.status, "ejected");
  attached = true;
  await mounted.write({ id: "balance", version: "2.0.0" });
  await checkExtensionMounts(signal);
  assert.equal(getExtensionsState().eject.status, "idle");
  assert.equal(installedVersion("balance"), "2.0.0");
  const reads = inventories;
  const current = getExtensionsState();
  await checkExtensionMounts(signal);
  assert.equal(inventories, reads);
  assert.equal(getExtensionsState(), current);
  attached = false;
  await checkExtensionMounts(signal);
  assert.equal(installedVersion("balance"), undefined);
  assert.equal(getExtensionsState().device.status, "absent");
});

test("a pending mount probe cannot undo a newer eject", async () => {
  const mounted = simulatedDevice();
  const read = mounted.read;
  let finishProbe;
  mounted.read = async (knownMounts) => {
    const result = await read();
    result.snapshot.device.ejectReboot = true;
    if (knownMounts) {
      await new Promise((resolve) => {
        finishProbe = resolve;
      });
    }
    return result;
  };
  mounted.ejectAndReboot = async () => {};
  configureExtensions({ fetch: fakeFetch(), device: mounted, catalogUrl: base });
  await loadExtensions();
  await removeExtension("balance");
  const pending = checkExtensionMounts(new AbortController().signal);
  await ejectAndReboot();
  finishProbe();
  await pending;
  assert.equal(getExtensionsState().device.status, "absent");
  assert.equal(getExtensionsState().eject.status, "ejected");
});

test("game changes preserve the pending extension restart state", async (t) => {
  const previous = globalThis.window;
  globalThis.window = { crypto: globalThis.crypto };
  t.after(() => {
    globalThis.window = previous;
  });
  mockIPC(() => undefined);
  configureExtensions({ fetch: fakeFetch(), device: simulatedDevice(), catalogUrl: base });
  await loadExtensions();
  await changeHomebrew("game", "bounce", {
    version: "0.2",
    url: "https://example.test/bounce.zip",
    size: 10,
    sha256: "00".repeat(32),
  });
  assert.equal(getExtensionsState().operations["game/bounce"].status, "done");
  assert.equal(getExtensionsState().restartNeeded, false);
  await installExtension("night-shift");
  await changeHomebrew("game", "bounce");
  assert.equal(getExtensionsState().operations["game/bounce"].status, "done");
  assert.equal(getExtensionsState().restartNeeded, true);
});

test("mounted catalog follows device changes and protects custom installs", async (t) => {
  const previous = globalThis.window;
  const tauri = globalThis.isTauri;
  globalThis.window = { crypto: globalThis.crypto };
  globalThis.isTauri = true;
  t.after(() => {
    globalThis.window = previous;
    globalThis.isTauri = tauri;
  });
  let token = "first";
  const seen = [];
  mockIPC((command, args) => {
    if (command === "read_extension_device") {
      const installed = [{ ...document.extensions[0], version: "0.0.1", sha256: token }];
      return { mounts: token, snapshot: { token, device: { ...device }, installed } };
    }
    assert.equal(command, "extension_catalog");
    assert.equal(args.device.token, token);
    assert.deepEqual(args.installed, [{ id: "balance", sha256: token }]);
    seen.push(token);
    const balance = entry("balance", { sdk: "1.82", custom: token === "first" });
    return { schema_version: 1, extensions: [balance] };
  });
  configureExtensions({ device: mountedDevice, fetch: () => assert.fail("unexpected v1 fetch") });
  await loadExtensions();
  assert.deepEqual(availableUpdates(), []);
  token = "second";
  await checkExtensionMounts(new AbortController().signal);
  assert.deepEqual(seen, ["first", "second"]);
  assert.deepEqual(
    availableUpdates().map((entry) => entry.id),
    ["balance"],
  );
});

test("marketplace keeps dev installs, updates and removals in the chosen section", async (t) => {
  const previous = globalThis.window;
  const tauri = globalThis.isTauri;
  globalThis.window = { crypto: globalThis.crypto };
  globalThis.isTauri = true;
  t.after(() => {
    globalThis.window = previous;
    globalThis.isTauri = tauri;
  });
  const backend = createMockBackend(findScenario("extensions-marketplace"), async () => {});
  mockIPC((command, args) => backend.invoke(command, args));
  configureExtensions({ device: mountedDevice, fetch: fakeFetch(), catalogUrl: base });
  await loadExtensions();
  const download = {
    version: "0.2.0",
    url: "https://example.test/dice.zip",
    size: 12,
    sha256: "00".repeat(32),
  };
  const dice = { id: "dice", name: "Dice", version: download.version, package: download };
  const entries = [
    { ...dice, kind: "app" },
    { ...dice, kind: "game" },
  ];
  const view = (section, tab, query = "") =>
    marketplace(getExtensionsState(), entries, {
      section,
      tab,
      query,
      category: "all",
      compatibleOnly: false,
    });

  assert.deepEqual(
    view("extension", "installed").items.map((item) => item.id),
    ["homebrew"],
  );
  assert.equal(view("app", "updates").updateCount, 1);
  assert.equal(view("app", "updates").items[0].installed, "0.1.0");
  assert.equal(view("game", "updates").updateCount, 0);
  assert.deepEqual(view("game", "installed").items, []);
  assert.deepEqual(view("app", "browse", "missing").items, []);
  assert.equal(view("app", "browse", "DICE").items.length, 1);

  await changeHomebrew("game", "dice", download);
  await changeHomebrew("app", "dice", download);
  assert.equal(getExtensionsState().operations["game/dice"].kind, "install");
  assert.equal(getExtensionsState().operations["app/dice"].kind, "update");
  assert.equal(view("app", "updates").items.length, 0);
  assert.equal(view("app", "installed").items[0].installed, "0.2.0");
  await changeHomebrew("app", "dice");
  assert.deepEqual(view("app", "installed").items, []);
  assert.equal(view("game", "installed").items[0].installed, "0.2.0");
  assert.equal(getExtensionsState().restartNeeded, false);
});

function cartCatalog(sha256, version = "1.0") {
  const loop = {
    id: "loop",
    name: "Loop",
    kind: "game",
    repo: "someone/loop",
    path: "",
    distribution: "cart",
    author: "Someone",
    license: ["0BSD", "CC-BY-NC-SA-4.0"],
    notice: "Levels by Someone Else",
    cart_id: "00112233445566aa",
    version,
    release: "https://example.test/tag/v1",
    package: { url: "https://example.test/loop.pbg", size: 9, sha256 },
    license_text: "The licence",
    source_url: "https://example.test/loop",
    screenshots: [],
  };
  const unread = { ...loop, id: "unread", cart_id: "00112233445566bb", license_text: undefined };
  return parseHomebrewCatalog({ schema: 1, entries: [], carts: [loop, unread] });
}

test("Arcade games install, update by content and keep hand-made copies removable", async (t) => {
  const previous = globalThis.window;
  const tauri = globalThis.isTauri;
  globalThis.window = { crypto: globalThis.crypto };
  globalThis.isTauri = true;
  t.after(() => {
    globalThis.window = previous;
    globalThis.isTauri = tauri;
  });
  const calls = [];
  async function connect(scenario) {
    const backend = createMockBackend(findScenario(scenario), async () => {});
    mockIPC((command, args) => {
      if (command.endsWith("_cart")) calls.push([command, args]);
      return backend.invoke(command, args);
    });
    configureExtensions({ device: mountedDevice, fetch: fakeFetch(), catalogUrl: base });
    await loadExtensions();
  }
  const view = (entries, tab) =>
    marketplace(getExtensionsState(), entries, {
      section: "game",
      tab,
      query: "",
      category: "all",
      compatibleOnly: false,
    });

  // Installers before Arcade games and catalogs without them both keep working.
  assert.deepEqual(parseHomebrewCatalog({ schema: 1, entries: [] }), []);

  await connect("extensions-marketplace");
  const first = cartCatalog("11".repeat(32));
  assert.equal(homebrewNeeded(getExtensionsState(), first[0]), "Homebrew 0.3.0");
  assert.equal(homebrewNeeded(getExtensionsState()), undefined);

  await connect("extensions-arcade");
  assert.equal(homebrewNeeded(getExtensionsState(), first[0]), undefined);
  assert.equal(first[1].package, null);

  // Not in the catalog.
  const [unknown] = view([], "installed").items;
  assert.equal(unknown.id, "00112233445566aa");
  assert.equal(unknown.cart.name, "My Game");

  // The same file as in the catalog: installed, and only the licence is added.
  assert.equal(view(first, "installed").items[0].id, "loop");
  assert.equal(view(first, "updates").updateCount, 0);
  await licenseCarts(first);
  await licenseCarts(first);
  assert.deepEqual(calls.splice(0), [
    [
      "license_cart",
      {
        token: "mock",
        licence: {
          cartId: "00112233445566aa",
          licence: "0BSD, CC-BY-NC-SA-4.0",
          repository: "https://github.com/someone/loop",
          notice: "Levels by Someone Else",
          text: "The licence",
        },
      },
    ],
  ]);

  // Another file with the same version is an update.
  const second = cartCatalog("22".repeat(32));
  await licenseCarts(second);
  assert.equal(calls.length, 0);
  assert.equal(view(second, "updates").updateCount, 1);
  // A copy newer than the catalog is none.
  for (const [version, count] of [
    ["0.9", 0],
    ["v0.9", 0],
    ["v1.1", 1],
    ["beta", 1],
  ])
    assert.equal(view(cartCatalog("22".repeat(32), version), "updates").updateCount, count);
  const { cart, ...entry } = second[0];
  await changeCart("game", "loop", cart.id, { ...entry, cart });
  assert.equal(getExtensionsState().operations["game/loop"].kind, "update");
  assert.equal(calls.pop()[1].cart.sha256, "22".repeat(32));
  assert.equal(view(second, "updates").updateCount, 0);

  // A folder with the name of the game is another item.
  const state = getExtensionsState();
  const games = [{ id: "loop", version: "3.0" }];
  const { items } = marketplace({ ...state, device: { ...state.device, games } }, second, {
    section: "game",
    tab: "installed",
    query: "",
    category: "all",
    compatibleOnly: false,
  });
  assert.deepEqual(
    items.map((item) => [item.id, item.installed, !!item.cart, !!item.entry]),
    [
      ["loop", "3.0", false, false],
      ["loop", "1.0", true, true],
    ],
  );

  await changeCart("game", "loop", cart.id);
  assert.deepEqual(view(second, "installed").items, []);
  assert.equal(view(second, "browse").items.length, 2);
});

test("older extension scenarios retain library and compatibility information in Installed", async () => {
  for (const id of ["extensions-older-builds", "extensions-installed"]) {
    const backend = createMockBackend(findScenario(id), async () => {});
    const { snapshot } = await backend.invoke("read_extension_device");
    const state = {
      catalog: { entries: document.extensions },
      device: { ...snapshot, info: snapshot.device },
    };
    const { items } = marketplace(state, [], {
      section: "extension",
      tab: "installed",
      query: "",
      category: "all",
      compatibleOnly: false,
    });
    assert.deepEqual(
      items.map((item) => item.id),
      ["night-shift", "dsp", "crossfeed"],
    );
    assert.equal(items[1].copies[0].library, true);
    assert.equal(
      installedCompatibility("crossfeed", state).compatible,
      id === "extensions-installed",
    );
  }
});

test("the classic artwork follows iOpenPod's generation and finish mapping", async () => {
  const { classicFinish } = await import("../src/lib/ipodArtwork.ts");
  for (const code of ["MB029", "MB145", "MB562", "MC293", "PC293LL/A"])
    assert.equal(classicFinish(code), "silver");
  for (const code of ["MB147", "MB150"]) assert.equal(classicFinish(code), "black");
  for (const code of ["MB565", "MC297", "XC297LL/A"]) assert.equal(classicFinish(code), "charcoal");
  assert.equal(classicFinish("iPod classic"), null);
  assert.equal(classicFinish(null), null);
});

test("startup changes use the mounted device and request a restart", async () => {
  const mock = simulatedDevice();
  const copy = (await mock.read()).snapshot.installed[0];
  copy.enabled = true;
  mock.setStartup = async (id, on, token) => {
    assert.equal(token, "first");
    assert.equal(id, copy.id);
    copy.enabled = on;
  };
  configureExtensions({ fetch: fakeFetch(), device: mock, catalogUrl: base });
  await loadExtensions();
  await setStartup(copy.id, false);
  assert.equal(getExtensionsState().device.installed[0].enabled, false);
  assert.equal(getExtensionsState().restartNeeded, true);
});

test("a deprecated extension updates to its replacement and leaves browsing", async () => {
  const successor = entry("manager", { version: "0.3.0" });
  const old = { ...entry("old-manager"), deprecated: "Renamed.", replacement: "manager" };
  let installed = [{ ...old, library: false, sdk: old.api }];
  let failWrite = true;
  const mock = {
    async read() {
      return { mounts: "first", snapshot: { device: { ...device, token: "first" }, installed } };
    },
    async write({ id, version }) {
      if (failWrite) throw new Error("disk full");
      installed = [
        ...installed,
        {
          ...successor,
          version,
          sdk: successor.api,
          library: false,
        },
      ];
      assert.equal(id, successor.id);
    },
    async remove(id) {
      installed = installed.filter((copy) => copy.id !== id);
    },
  };
  const fetch = async (url) =>
    url === base
      ? Response.json({ schema_version: 1, extensions: [successor, old] })
      : fakeFetch()(url);
  configureExtensions({ fetch, device: mock, catalogUrl: base });
  await loadExtensions();
  const browse = () =>
    marketplace(getExtensionsState(), [], {
      section: "extension",
      tab: "browse",
      query: "",
      category: "all",
      compatibleOnly: false,
    }).items.map((item) => item.id);

  assert.deepEqual(browse(), ["manager", "old-manager"]);
  assert.deepEqual(
    availableUpdates().map((item) => item.id),
    [old.id],
  );
  const status = entryStatus(getExtensionsState().catalog.entries[1]);
  assert.equal(status.replacement.id, successor.id);
  await updateAll();
  assert.equal(getExtensionsState().operations[old.id].status, "failed");
  assert.equal(getExtensionsState().operations[successor.id], undefined);
  assert.deepEqual(
    installed.map((copy) => copy.id),
    [old.id],
  );
  failWrite = false;
  await installExtension(old.id);
  assert.deepEqual(
    installed.map((copy) => copy.id),
    [successor.id],
  );
  assert.equal(getExtensionsState().operations[old.id].kind, "update");
  assert.equal(getExtensionsState().operations[old.id].status, "done");
  assert.equal(availableUpdates().length, 0);
  assert.deepEqual(browse(), ["manager"]);
});

test("installing a replacement removes what it replaces and keeps it off", async () => {
  const successor = entry("manager", { version: "0.3.0" });
  const old = { ...entry("old-manager"), deprecated: "Renamed.", replacement: "manager" };
  let installed = [{ ...old, library: false, sdk: old.api, enabled: false }];
  const off = [];
  const mock = {
    async read() {
      return { mounts: "first", snapshot: { device: { ...device, token: "first" }, installed } };
    },
    async write({ id, version }) {
      installed = [
        ...installed,
        {
          ...successor,
          version,
          sdk: successor.api,
          library: false,
        },
      ];
      assert.equal(id, successor.id);
    },
    async setStartup(id, on) {
      if (!on) off.push(id);
    },
    async remove(id) {
      installed = installed.filter((copy) => copy.id !== id);
    },
  };
  const fetch = async (url) =>
    url === base
      ? Response.json({ schema_version: 1, extensions: [successor, old] })
      : fakeFetch()(url);
  configureExtensions({ fetch, device: mock, catalogUrl: base });
  await loadExtensions();
  await installExtension(successor.id);
  assert.equal(getExtensionsState().operations[successor.id].kind, "update");
  assert.equal(getExtensionsState().operations[successor.id].status, "done");
  assert.deepEqual(
    installed.map((copy) => copy.id),
    [successor.id],
  );
  assert.deepEqual(off, [successor.id]);
});

test("the marketplace can restore a signed stable version while skipping custom copies", () => {
  const listing = entry("balance", { replaceInstalled: true });
  const state = {
    catalog: { entries: [listing] },
    device: { info: device, installed: [entry("balance", { version: "0.2.0" })] },
  };
  assert.deepEqual(availableUpdates(state), [listing]);
  listing.custom = true;
  assert.deepEqual(availableUpdates(state), []);
  listing.custom = false;
  listing.blocked = true;
  assert.deepEqual(availableUpdates(state), []);
});

test("apps and games use the newest format supported by both Homebrew and RVX", () => {
  const homebrew = entry("homebrew", { version: "0.4.1", api: "2.12" });
  const info = { ...device, api: "2.65", repriseos: "0.6.0-beta.1" };
  const state = { device: { info, installed: [homebrew], games: [] } };
  const game = {
    id: "2048",
    kind: "game",
    version: "1.0",
    package: { url: "2048.zip" },
    eapp: { version: "1.1", package: { url: "2048.eapp" } },
  };
  const item = () => homebrewItem(state, "game", "2048", game);
  assert.equal(item().entry.package.url, "2048.eapp");
  game.version = "1.2";
  assert.equal(item().entry.package.url, "2048.zip");
  game.version = "1.0";
  homebrew.version = "0.3.0";
  assert.equal(item().entry.package.url, "2048.zip");
  homebrew.version = "0.4.1";
  info.api = "2.21";
  info.repriseos = "0.5.5";
  state.device.games.push({ id: "2048", version: "1.1", eapp: true });
  assert.equal(item().installFolder, true);
  assert.equal(item().update, true);
  game.package = null;
  assert.equal(item().unsupportedFile, true);
  assert.equal(item().installFolder, false);
  assert.match(homebrewNeeded(state, item().entry), /2.62/);
});

test("Browse stays scoped while Installed, Updates and the badge span the library", () => {
  const balance = entry("balance", { version: "1.1.0" });
  const state = {
    catalog: { entries: [balance] },
    device: {
      info: device,
      installed: [entry("balance"), entry("homebrew")],
      apps: [{ id: "dice", version: "1.0" }],
      games: [{ id: "dice", version: "1.0" }],
    },
  };
  const packages = ["app", "game"].map((kind) => ({
    id: "dice",
    kind,
    name: kind === "game" ? "Dice game" : "Dice roller",
    version: "1.1",
    package: { url: "dice.zip" },
  }));
  function view(tab, query = "") {
    return libraryView(state, packages, {
      tab,
      section: "extension",
      category: "all",
      query,
      compatibleOnly: false,
    });
  }
  assert.deepEqual(view("browse").items.map(itemKey), ["extension/balance"]);
  assert.deepEqual(view("installed").items.map(itemKey), [
    "extension/balance",
    "extension/homebrew",
    "app/dice",
    "game/dice",
  ]);
  assert.deepEqual(view("updates").items.map(itemKey), [
    "extension/balance",
    "app/dice",
    "game/dice",
  ]);
  for (const tab of ["browse", "installed", "updates"]) {
    assert.equal(view(tab, "roller").updateCount, 3);
  }
  assert.deepEqual(view("updates", "roller").items.map(itemKey), ["app/dice"]);
  state.device.apps[0].version = "1.1";
  assert.equal(view("browse").updateCount, 2);
});

test("folder and cartridge with the same ID keep separate selection and removal targets", () => {
  const state = {
    catalog: { entries: [] },
    device: {
      info: device,
      installed: [],
      games: [{ id: "loop", version: "1.0" }],
      carts: [{ kind: "game", cartId: "loop", file: "loop.pbg", version: "2.0", name: "Loop" }],
    },
  };
  const { items } = libraryView(state, [], {
    tab: "installed",
    section: "extension",
    category: "all",
    query: "",
    compatibleOnly: false,
  });
  assert.deepEqual(items.map(itemKey), ["game/loop", "game/loop/cart/loop"]);
  assert.equal(items[0].cart, undefined);
  assert.equal(items[1].cart.file, "loop.pbg");
});
