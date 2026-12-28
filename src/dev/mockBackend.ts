import type { Backend, EventChannel } from "../lib/backend.ts";
import { catalogUrl } from "../lib/catalog.ts";
import type { InstalledCart, InstalledGame } from "../lib/extensionDevice.ts";
import { simulateChecks, type Wait } from "./checks.ts";
import { mockDevice, mockFirmware, mockPackage } from "./fixtures.ts";
import { simulateInstallation, simulateUninstall, simulateUpdate } from "./progress.ts";
import type { InstalledCopy, Scenario } from "./scenarios.ts";

function channel<T>(args: Record<string, unknown>, name = "onEvent"): EventChannel<T> {
  const value = args[name] as EventChannel<T> | undefined;
  if (typeof value?.onmessage !== "function") throw new Error(`Missing mock channel: ${name}`);
  return value;
}

export function createMockBackend(
  scenario: Scenario,
  wait: Wait = () => new Promise((resolve) => setTimeout(resolve, 250)),
  saveDebug?: (sessionLog: string) => Promise<string | null>,
): Backend {
  let cancelled = false;
  let checkId = 0;
  let overrideAvailable = false;
  let usbReady = !scenario.usbSetup;
  let usbAttempts = 0;
  // Discovery polls that still miss the iPod while it is put back in DFU.
  let awayPolls = 0;
  const copies = new Map((scenario.extensions?.installed ?? []).map((copy) => [copy.id, copy]));
  const packages = {
    app: new Map((scenario.extensions?.apps ?? []).map((item) => [item.id, item])),
    game: new Map((scenario.extensions?.games ?? []).map((item) => [item.id, item])),
  };
  const carts = new Map(
    (scenario.extensions?.carts ?? []).map((cart) => [`${cart.kind}/${cart.cartId}`, cart]),
  );
  let ejected = false;
  const apiText = (bytes: number[], at: number) =>
    `${bytes[at + 2] | (bytes[at + 3] << 8)}.${bytes[at] | (bytes[at + 1] << 8)}`;
  const away = <T>(operation: Promise<T>) =>
    operation.catch((error: unknown) => {
      awayPolls = 4;
      throw error;
    });

  async function handle(command: string, args: Record<string, unknown>) {
    switch (command) {
      case "usb_permissions_ready":
        if (scenario.usbSetup === "checking") return new Promise<never>(() => {});
        if (scenario.usbSetup === "check-error" && !usbReady)
          throw new Error("Could not check USB access setup.");
        return usbReady;
      case "enable_usb_access":
        usbAttempts += 1;
        if (scenario.usbSetup === "waiting") return new Promise<never>(() => {});
        await wait();
        if (scenario.usbSetup === "unavailable") {
          throw new Error(
            "Administrator authentication is unavailable or was denied. Make sure polkit and a desktop authentication agent are installed and running, then try again.",
          );
        }
        if (scenario.usbSetup === "denied" && usbAttempts === 1)
          throw new Error(
            "Administrator authentication was cancelled. Try again to enable iPod access.",
          );
        usbReady = true;
        return;
      case "mac_dfu_guard_begin":
        return null;
      case "mac_dfu_guard_end":
        return;
      case "discover_devices":
        if (scenario.discovery === "denied")
          throw new Error("USB discovery failed: access denied.");
        if (scenario.discovery === "absent") return [];
        if (awayPolls > 0) {
          awayPolls -= 1;
          return [];
        }
        if (scenario.discovery === "normal") return [{ ...mockDevice, dfu_candidate: false }];
        if (scenario.discovery === "multiple")
          return [mockDevice, { ...mockDevice, selector: { bus: 1, address: 2 } }];
        return [mockDevice];
      case "check_device": {
        const approved = args.allowUnknownHardware !== undefined;
        const eligible = overrideAvailable && args.allowUnknownHardware === checkId;
        overrideAvailable = false;
        checkId += 1;
        if (approved && !eligible)
          throw new Error("Device or package changed. Run device checks again.");
        const report = await simulateChecks(
          approved ? { ...scenario, checkFailure: undefined, issue: undefined } : scenario,
          channel(args),
          wait,
        );
        if (approved && report.identity) {
          report.identity.model = scenario.checkFailure?.model ?? report.identity.model;
          const model = report.checks.find((check) => check.id === "model");
          if (model) model.detail = "Experimental hardware override accepted";
        }
        overrideAvailable =
          report.issue?.kind === "unknown_hardware" && report.cleanup.state === "idle";
        return { ...report, check_id: checkId, hardware_override: approved };
      }
      case "cached_firmware":
        return null;
      case "choose_firmware":
        channel<string>(args, "onSelected").onmessage(mockFirmware.filename);
        await wait();
        if (scenario.firmwareError) throw new Error(scenario.firmwareError);
        return mockFirmware;
      case "choose_local_package":
      case "prepare_package":
        overrideAvailable = false;
        await wait();
        if (scenario.packageError) throw new Error(scenario.packageError);
        return {
          ...mockPackage,
          version:
            (args.source as { channel?: string } | undefined)?.channel === "beta"
              ? "0.1.2-beta.1"
              : mockPackage.version,
          filename: command === "choose_local_package" ? "repriseos.zip" : null,
        };
      case "install":
        if (scenario.screen === "success") {
          return {
            operation: scenario.checkExtensions ? "update" : "install",
            outcome: scenario.checkExtensions ? "files_updated" : "installer_sent",
            backup_path: "",
            check_extensions: !!scenario.checkExtensions,
          };
        }
        cancelled = false;
        return away(simulateInstallation(scenario, channel(args), wait, () => cancelled));
      case "uninstall":
        cancelled = false;
        return away(
          simulateUninstall(scenario, channel(args), wait, () => cancelled, !!args.keepFiles),
        );
      case "cancel_install":
        cancelled = true;
        return;
      case "save_debug_zip":
        if (scenario.debugExport === "cancel") return null;
        if (scenario.debugExport === "error") throw new Error("Destination is not writable.");
        if (saveDebug) return saveDebug(String(args.sessionLog ?? ""));
        throw new Error("Native debug export is unavailable in this preview.");
      case "check_installer_update":
        await wait();
        if (scenario.update === "check-error")
          throw new Error(
            "Could not check for updates. Check your internet connection and try again.",
          );
        return {
          current_version: "0.1.1",
          version: scenario.update && scenario.update !== "current" ? "0.1.2" : null,
          mode: scenario.update === "manual" ? "manual" : "automatic",
        };
      case "install_installer_update":
        return simulateUpdate(scenario, channel(args), wait);
      case "about":
        return {
          version: "0.1.1",
          license: "GNU GENERAL PUBLIC LICENSE\nVersion 3, 29 June 2007",
          third_party: "Third-party software in the RepriseOS Installer desktop app.",
        };
      case "extension_catalog": {
        if (!scenario.catalog) return null;
        const document = await (await fetch(catalogUrl)).json();
        return { ...document, extensions: scenario.catalog(document.extensions) };
      }
      case "read_extension_device": {
        // The mount key only changes when the iPod comes or goes, as on the real backend.
        const mounted = scenario.extensions && !ejected;
        const key = mounted ? "mock" : "none";
        if (args.knownMounts === key) return null;
        if (!mounted) return { mounts: key, snapshot: null };
        const { api, sdkFloor = null } = scenario.extensions as NonNullable<Scenario["extensions"]>;
        return {
          mounts: key,
          snapshot: {
            token: "mock",
            device: {
              model: "iPod classic 7G",
              modelNumber: scenario.extensions?.modelNumber ?? "MC293",
              repriseos: "0.5.0",
              api,
              firmwareId: "660eb6ff",
              sdkFloor,
              ejectReboot: true,
            },
            apps: [...packages.app.values()],
            games: [...packages.game.values()],
            carts: [...carts.values()],
            installed: [...copies.values()].map((copy: InstalledCopy) => ({
              folder: "/Reprise/Extensions/",
              firmware_id: "660eb6ff",
              ...copy,
              requires: copy.requires ?? [],
              library: copy.library ?? false,
            })),
          },
        };
      }
      case "write_extension": {
        // The header's SDK word sits at byte 8, the manifest's minimum API at byte 36.
        const { id, version, data } = args.package as {
          id: string;
          version: string;
          data: number[];
        };
        const known = copies.get(id);
        copies.set(id, {
          id,
          name: known?.name ?? id,
          version,
          api: apiText(data, 36),
          sdk: apiText(data, 8),
          requires: known?.requires ?? [],
          library: known?.library ?? false,
        });
        return;
      }
      case "install_game":
      case "remove_game": {
        if (ejected || !scenario.extensions || args.token !== "mock")
          throw new Error("iPod disconnected");
        if (args.kind !== "app" && args.kind !== "game") throw new Error("Unknown package type");
        const inventory = packages[args.kind];
        if (command === "remove_game") inventory.delete(String(args.id));
        else {
          const { id, version, eapp } = args.game as InstalledGame;
          inventory.set(id, { id, version, ...(eapp && { eapp }) });
        }
        return;
      }
      case "install_cart": {
        const { cart, licence, kind } = args as {
          cart: { id: string; sha256: string };
          licence: { cartId: string };
          kind: InstalledCart["kind"];
        };
        const key = `${kind}/${licence.cartId}`;
        const known = carts.get(key);
        carts.set(key, {
          cartId: licence.cartId,
          kind,
          file: known?.file ?? `${cart.id}.pbg`,
          name: known?.name ?? cart.id,
          version: "1.0",
          sha256: cart.sha256,
        });
        return;
      }
      case "remove_cart":
        carts.delete(`${args.kind}/${args.cartId}`);
        return;
      case "license_cart":
        return;
      case "remove_extension":
        copies.delete(String(args.id));
        return;
      case "set_extension_startup": {
        const copy = copies.get(String(args.id));
        if (copy?.enabled === undefined) throw new Error("No startup switch");
        copies.set(copy.id, { ...copy, enabled: !!args.enabled });
        return;
      }
      case "eject_and_reboot":
        ejected = true;
        return;
      case "plugin:opener|open_url":
      case "open_installer_download":
        return;
      default:
        throw new Error(`Unimplemented simulated command: ${command}`);
    }
  }

  return {
    invoke: async <T>(command: string, args: Record<string, unknown> = {}) =>
      (await handle(command, args)) as T,
    createChannel: <T>() => ({ onmessage: (_message: T) => undefined }),
  };
}
