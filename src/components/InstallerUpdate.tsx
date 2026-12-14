import React from "react";
import {
  checkInstallerUpdate,
  dismissUpdate,
  installInstallerUpdate,
  openInstallerDownload,
  type UpdateState,
  updateIsBusy,
} from "../lib/updates";
import { Button } from "./ui/Button";
import { InstallationProgress } from "./ui/InstallationProgress";
import { Sheet } from "./ui/Sheet";

interface Props {
  state: UpdateState;
  preview: boolean;
}

const updateTitles: Partial<Record<UpdateState["status"], string>> = {
  downloading: "Downloading installer update…",
  installing: "Installing update…",
  error: "Installer update failed",
};

export function InstallerUpdate({ state, preview }: Props) {
  const { status, info, error, progress, dismissed } = state;
  const [manualCheck, setManualCheck] = React.useState(false);

  React.useEffect(() => {
    if (status === "idle") void checkInstallerUpdate();
  }, [status]);

  const showCurrent = manualCheck && status === "current";
  React.useEffect(() => {
    if (!manualCheck || status === "checking") return;
    const timeout = window.setTimeout(() => setManualCheck(false), status === "current" ? 2500 : 0);
    return () => window.clearTimeout(timeout);
  }, [manualCheck, status]);

  const busy = updateIsBusy(status);
  const available = !!info?.version && status !== "checking";
  const version = info ? `Installer ${info.current_version}` : "Installer";
  if (status === "disabled") return null;

  // The dev scenario stops at installing and never restarts the app.
  const locked = busy && !(preview && status === "installing");
  const open = locked || (!dismissed && (busy || available || status === "error"));

  let checkLabel = "Check for Updates…";
  if (status === "checking") checkLabel = "Checking for updates…";
  else if (showCurrent) checkLabel = "Up to date";

  const title = updateTitles[status] ?? "Installer update available";
  let description = "Please try again or download the latest installer.";
  if (busy) description = "The installer will restart when the update is ready.";
  else if (available) description = `Version ${info.version} is available.`;

  return (
    <>
      <div className="flex items-center gap-3 text-xs" aria-live="polite">
        <span className="text-body">{version}</span>
        <button
          type="button"
          disabled={status === "checking" || showCurrent || busy}
          onClick={() => {
            setManualCheck(true);
            void checkInstallerUpdate();
          }}
          className="footer-link border-l border-line pl-3 text-focus"
        >
          {checkLabel}
        </button>
      </div>
      {open && (
        <Sheet label="Installer update" onDismiss={locked ? undefined : dismissUpdate}>
          {(close) => (
            <>
              <div role="status" aria-live="polite">
                <p className="text-xl font-medium text-ink">{title}</p>
                <p className="mt-1 text-[13px] leading-6 text-body">{description}</p>
              </div>
              {busy && (
                <div className="mt-4">
                  <InstallationProgress
                    label="Installer update download"
                    value={progress}
                    complete={false}
                  />
                </div>
              )}
              {error && (
                <p role="alert" className="mt-2 break-words text-[12px] leading-5 text-error">
                  {error}
                </p>
              )}
              {!busy && (
                <div className="mt-5 flex flex-wrap justify-center gap-2">
                  {available && info?.mode === "automatic" ? (
                    <Button.Root size="compact" intent="primary" onClick={installInstallerUpdate}>
                      <Button.Label>Update and restart</Button.Label>
                    </Button.Root>
                  ) : (
                    <Button.Root
                      size="compact"
                      onClick={status === "error" ? checkInstallerUpdate : openInstallerDownload}
                    >
                      <Button.Label>
                        {status === "error" ? "Try again" : "Download update"}
                      </Button.Label>
                    </Button.Root>
                  )}
                  {status === "error" ? (
                    <Button.Root size="compact" onClick={openInstallerDownload}>
                      <Button.Label>Download manually</Button.Label>
                    </Button.Root>
                  ) : (
                    <Button.Root size="compact" onClick={close}>
                      <Button.Label>Later</Button.Label>
                    </Button.Root>
                  )}
                </div>
              )}
            </>
          )}
        </Sheet>
      )}
    </>
  );
}
