import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import React from "react";
import { AboutScreen } from "./components/AboutScreen";
import { DeviceChecksScreen } from "./components/DeviceChecksScreen";
import { DfuScreen } from "./components/DfuScreen";
import { DisclaimerScreen } from "./components/DisclaimerScreen";
import { FirmwareScreen } from "./components/FirmwareScreen";
import { InstallationScreen } from "./components/InstallationScreen";
import { InstallerUpdate } from "./components/InstallerUpdate";
import { MainScreen } from "./components/MainScreen";
import { SuccessScreen } from "./components/SuccessScreen";
import { UninstallScreen } from "./components/UninstallScreen";
import { UsbPermissionsScreen } from "./components/UsbPermissionsScreen";
import { DebugLog } from "./components/ui/DebugLog";
import { Sheet } from "./components/ui/Sheet";
import { SupportLink } from "./components/ui/SupportLink";
import { cn } from "./lib/cn";
import { setMacDfuGuardWanted, startDeviceChecks } from "./lib/deviceChecks";
import { errorDetail } from "./lib/errors";
import type { FirmwareInfo } from "./lib/firmware";
import { startInstallation, startUninstall } from "./lib/installation";
import type { PackageInfo, PackageSource } from "./lib/package";
import { appendSessionLog } from "./lib/sessionLog";
import { getUpdateState, subscribeToUpdates, updateIsBusy } from "./lib/updates";
import "./App.css";

export type Screen =
  | "main"
  | "disclaimer"
  | "firmware"
  | "uninstall"
  | "permissions"
  | "dfu"
  | "checks"
  | "installation"
  | "success"
  | "extensions";

type Mode = "install" | "uninstall";

interface AppProps {
  initial?: {
    screen: Screen;
    mode?: Mode;
    keepFiles?: boolean;
    firmware: FirmwareInfo | null;
    preparedPackage: PackageInfo;
    localPackage?: PackageInfo;
  };
}

const ExtensionsScreen = React.lazy(async () => {
  const { ExtensionsScreen } = await import("./components/extensions/ExtensionsScreen");
  return { default: ExtensionsScreen };
});

const disclaimerKey = "disclaimerAcknowledged";

const App: React.FC<AppProps> = ({ initial }) => {
  const updater = React.useSyncExternalStore(subscribeToUpdates, getUpdateState);
  const updating = updateIsBusy(updater.status);
  const [screen, setScreen] = React.useState<Screen>(initial?.screen ?? "main");
  const [disclaimerAcknowledged, setDisclaimerAcknowledged] = React.useState(() => {
    if (initial) return false;
    try {
      return localStorage.getItem(disclaimerKey) === "true";
    } catch {
      return false;
    }
  });
  const [firmware, setFirmware] = React.useState<FirmwareInfo | null>(initial?.firmware ?? null);
  const [source, setSource] = React.useState<PackageSource>(
    initial?.localPackage
      ? { channel: "local", file: initial.localPackage }
      : { channel: "stable" },
  );
  const [preparedPackage, setPreparedPackage] = React.useState(initial?.preparedPackage ?? null);
  const [mode, setMode] = React.useState<Mode>(initial?.mode ?? "install");
  const [keepFiles, setKeepFiles] = React.useState(initial?.keepFiles ?? false);
  const reducedMotion = useReducedMotion();
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const [about, setAbout] = React.useState(false);

  // Where Back and Change firmware return to: the screen that prepared the package.
  const packageScreen: Screen = mode === "uninstall" ? "uninstall" : "firmware";

  function showMain() {
    setScreen("main");
  }

  function packageReady(selected: PackageInfo) {
    setPreparedPackage(selected);
    setScreen("permissions");
  }

  function begin() {
    if (!preparedPackage?.digest) return;
    if (mode === "uninstall") startUninstall(preparedPackage.digest, keepFiles);
    else if (firmware) startInstallation(firmware, preparedPackage.digest);
    else return;
    setScreen("installation");
  }

  // Pause automatic device handling before the DFU guide animates in.
  // Keep the guard through checks and installation, including retries.
  const usesDfu = screen === "dfu" || screen === "checks" || screen === "installation";
  React.useLayoutEffect(() => {
    setMacDfuGuardWanted(usesDfu).catch((error) =>
      appendSessionLog(`macOS DFU guard: ${errorDetail(error)}`),
    );
  }, [usesDfu]);

  function renderScreen(): React.ReactElement {
    switch (screen) {
      case "main":
        return (
          <MainScreen
            installDisabled={updating}
            onManageExtensions={() => {
              appendSessionLog("Extension management opened.");
              setScreen("extensions");
            }}
            onInstall={() => {
              appendSessionLog("New setup started.");
              setMode("install");
              setFirmware(null);
              setSource({ channel: "stable" });
              setPreparedPackage(null);
              setScreen(disclaimerAcknowledged ? "firmware" : "disclaimer");
            }}
            onUninstall={() => {
              appendSessionLog("Uninstall setup started.");
              setMode("uninstall");
              setKeepFiles(false);
              setSource({ channel: "stable" });
              setPreparedPackage(null);
              setScreen("uninstall");
            }}
          />
        );
      case "disclaimer":
        return (
          <DisclaimerScreen
            onContinue={() => {
              setDisclaimerAcknowledged(true);
              if (!initial) {
                try {
                  localStorage.setItem(disclaimerKey, "true");
                } catch {
                  appendSessionLog("Could only remember the warning for this session.");
                }
              }
              appendSessionLog("Installation disclaimer acknowledged.");
              setScreen("firmware");
            }}
            onQuit={showMain}
          />
        );
      case "firmware":
        return (
          <FirmwareScreen
            file={firmware}
            source={source}
            onSelectSource={setSource}
            onSelect={(file) => {
              setFirmware(file);
              if (file) {
                appendSessionLog(`Firmware validated: ${file.filename} (${file.version}).`);
              }
            }}
            onContinue={packageReady}
            onBack={showMain}
          />
        );
      case "uninstall":
        return (
          <UninstallScreen
            source={source}
            onSelectSource={setSource}
            keepFiles={keepFiles}
            onKeepFiles={setKeepFiles}
            onContinue={packageReady}
            onBack={showMain}
          />
        );
      case "permissions":
        return (
          <UsbPermissionsScreen
            onContinue={() => {
              appendSessionLog("Waiting for DFU connection.");
              setScreen("dfu");
            }}
            onBack={() => setScreen(packageScreen)}
          />
        );
      case "dfu":
        return (
          <DfuScreen
            onBack={() => setScreen(packageScreen)}
            onContinue={(device) => {
              startDeviceChecks(device);
              setScreen("checks");
            }}
          />
        );
      case "checks":
        return (
          <DeviceChecksScreen
            version={preparedPackage?.version}
            keepFiles={keepFiles}
            onContinue={begin}
            uninstall={mode === "uninstall"}
            onBack={() => setScreen("dfu")}
            onChangeFirmware={() => {
              setPreparedPackage(null);
              setScreen(packageScreen);
            }}
          />
        );
      case "installation":
        return (
          <InstallationScreen
            onComplete={() => setScreen("success")}
            onRetry={begin}
            onBack={showMain}
          />
        );
      case "extensions":
        return (
          <React.Suspense
            fallback={
              <p role="status" className="p-6 text-center text-sm text-body">
                Loading catalog…
              </p>
            }
          >
            <ExtensionsScreen onBack={showMain} />
          </React.Suspense>
        );
      case "success":
        return <SuccessScreen onDone={showMain} />;
    }
  }

  return (
    <main className="app-surface relative flex h-full min-h-0 flex-col overflow-clip">
      <div
        ref={scrollRef}
        className={cn(
          "min-h-0 flex-1 overscroll-none",
          screen === "extensions" ? "overflow-clip" : "overflow-x-hidden overflow-y-auto",
        )}
      >
        <div className="flex h-full flex-col items-center">
          <AnimatePresence
            mode="wait"
            onExitComplete={() => scrollRef.current?.scrollTo({ top: 0 })}
          >
            <motion.div
              key={screen}
              className={cn(
                "w-full shrink-0",
                screen === "extensions" ? "h-full" : "my-auto",
                screen === "main" && "px-6 py-10",
                screen !== "main" && screen !== "extensions" && "mx-auto max-w-[46rem] px-8 py-6",
              )}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reducedMotion ? 0 : 0.16 }}
            >
              {renderScreen()}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
      <footer className="app-footer">
        <DebugLog />
        <div className="justify-self-center">
          {screen === "main" && (
            <InstallerUpdate state={updater} preview={import.meta.env.DEV && !!initial} />
          )}
        </div>
        <div className="flex items-center gap-3 justify-self-end lg:gap-5">
          {import.meta.env.DEV && !initial && screen === "main" && !updating && (
            <a className="footer-link" href="?dev-panel">
              Dev panel
            </a>
          )}
          {screen === "main" && (
            <span className="flex text-body">
              <SupportLink />
            </span>
          )}
          <button
            type="button"
            className="footer-link"
            onClick={() => setAbout(true)}
            disabled={updating}
          >
            <span className="info-mark" aria-hidden="true">
              i
            </span>
            About
          </button>
        </div>
      </footer>
      {about && (
        <Sheet label="About RepriseOS Installer" onDismiss={() => setAbout(false)}>
          {(close) => <AboutScreen onBack={close} />}
        </Sheet>
      )}
    </main>
  );
};

export default App;
