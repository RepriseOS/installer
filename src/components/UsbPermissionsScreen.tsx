import React from "react";
import { backendAvailable, invoke } from "../lib/backend";
import { errorDetail } from "../lib/errors";
import { appendSessionLog } from "../lib/sessionLog";
import { Button } from "./ui/Button";
import { InstallerScreen } from "./ui/InstallerScreen";

interface Props {
  onContinue: () => void;
  onBack: () => void;
}

const statusMessages = {
  checking: "Checking USB access setup…",
  enabling: "Waiting for administrator authentication…",
  ready: "iPod access is enabled.",
  required: "The installer will continue running as your normal user.",
};

export function UsbPermissionsScreen({ onContinue, onBack }: Props) {
  const [status, setStatus] = React.useState<keyof typeof statusMessages>("checking");
  const [error, setError] = React.useState<string | null>(null);
  const continueRef = React.useRef(onContinue);
  continueRef.current = onContinue;

  React.useEffect(() => {
    let active = true;
    const check = backendAvailable()
      ? invoke<boolean>("usb_permissions_ready")
      : Promise.resolve(true);
    void check
      .then((installed) => {
        if (!active) return;
        setStatus(installed ? "ready" : "required");
        if (installed) continueRef.current();
      })
      .catch((reason: unknown) => {
        if (active) {
          const detail = errorDetail(reason);
          setError(detail);
          setStatus("required");
          appendSessionLog(`USB access check failed: ${detail}`);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const pending = status === "checking" || status === "enabling";
  const continueSetup = async () => {
    if (status === "ready") {
      onContinue();
      return;
    }
    setStatus("enabling");
    setError(null);
    try {
      await invoke("enable_usb_access");
      setStatus("ready");
      appendSessionLog("Linux USB helper access enabled.");
    } catch (reason) {
      const detail = errorDetail(reason);
      setError(detail);
      setStatus("required");
      appendSessionLog(`USB access setup failed: ${detail}`);
    }
  };

  return (
    <InstallerScreen.Root aria-labelledby="usb-permissions-title">
      <InstallerScreen.Symbol kind="information" />
      <InstallerScreen.Title id="usb-permissions-title">Enable iPod access</InstallerScreen.Title>
      <InstallerScreen.Description>
        Linux needs a one-time setup to let this installer communicate with your iPod. Your desktop
        will ask for administrator authentication.
      </InstallerScreen.Description>
      <p className="setup-summary justify-center text-[13px] text-body" role="status">
        {statusMessages[status]}
      </p>
      {error && (
        <p role="alert" className="mt-4 text-[13px] text-error">
          {error}
        </p>
      )}
      <InstallerScreen.Actions>
        <Button.Root disabled={pending} onClick={onBack}>
          <Button.Label>Back</Button.Label>
        </Button.Root>
        <Button.Root intent="primary" disabled={pending} onClick={continueSetup}>
          <Button.Label>{status === "ready" ? "Continue" : "Enable iPod access"}</Button.Label>
        </Button.Root>
      </InstallerScreen.Actions>
    </InstallerScreen.Root>
  );
}
