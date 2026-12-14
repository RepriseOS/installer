import React from "react";
import { describeCheckFailure } from "../lib/checkFailure";
import {
  acceptUnknownHardware,
  type Check,
  type CheckId,
  getCheckState,
  retryDeviceChecks,
  startDeviceChecks,
  subscribeToChecks,
} from "../lib/deviceChecks";
import { Button } from "./ui/Button";
import { CheckList, type CheckStatus } from "./ui/CheckList";
import { HelpDisclosure } from "./ui/HelpDisclosure";
import { InstallerScreen } from "./ui/InstallerScreen";
import { IpodIcon } from "./ui/IpodIcon";

interface IDeviceChecksScreenProps {
  onContinue: () => void;
  /** The checks lead into an uninstall, which needs no firmware file. */
  uninstall?: boolean;
  version?: string;
  keepFiles: boolean;
  onBack: () => void;
  onChangeFirmware: () => void;
}

const groups: { id: string; label: string; checks: CheckId[] }[] = [
  { id: "connection", label: "iPod connection", checks: ["usb", "access", "dfu"] },
  { id: "compatibility", label: "iPod compatibility", checks: ["rom", "model"] },
  { id: "firmware", label: "Apple firmware", checks: ["version"] },
];

const labels: Record<CheckId, string> = {
  usb: "USB connection",
  access: "USB access",
  dfu: "DFU state",
  rom: "BootROM",
  model: "Model and hardware",
  version: "Recorded firmware",
};

const checkResults = {
  failed: "Failed",
  skipped: "Skipped",
  checking: "Checking…",
  pending: "Waiting",
};

function groupStatus(checks: Check[]): CheckStatus {
  if (checks.some((check) => check.status === "failed")) return "failed";
  if (checks.every((check) => check.status === "passed")) return "passed";
  if (checks.some((check) => check.status === "skipped")) return "skipped";
  if (checks.some((check) => check.status === "running" || check.status === "passed"))
    return "checking";
  return "pending";
}

const DeviceChecksScreen: React.FC<IDeviceChecksScreenProps> = ({
  onContinue,
  uninstall = false,
  version,
  keepFiles,
  onBack,
  onChangeFirmware,
}) => {
  const { checks, running, report, error, progress, device, reconnecting, replacement } =
    React.useSyncExternalStore(subscribeToChecks, getCheckState);
  const complete =
    !running &&
    !reconnecting &&
    !replacement &&
    !error &&
    report?.compatible === true &&
    report.cleanup.state === "idle";
  React.useEffect(() => {
    if (complete && report?.hardware_override) onContinue();
  }, [complete, report?.hardware_override, onContinue]);
  const current = checks.find((check) => check.status === "running");
  const failure =
    !running && !reconnecting && !replacement ? describeCheckFailure(report, error) : null;
  const results: Record<string, string> = {
    connection: "Connected",
    compatibility: report?.hardware_override
      ? "Experimental"
      : (report?.identity?.model ?? "Supported"),
    firmware: report?.identity?.recorded_firmware ?? "Supported",
  };

  let title = "Checking your iPod";
  if (replacement) title = "iPod detected";
  else if (error) title = failure?.title ?? "Couldn’t complete the checks";
  else if (complete) title = uninstall ? "Uninstall RepriseOS?" : "Install RepriseOS";
  let confirmation = `RepriseOS${version ? ` ${version}` : ""} will be installed on this iPod.`;
  if (uninstall) {
    confirmation = keepFiles
      ? "Restore Apple’s bootloader and keep the RepriseOS files."
      : "Restore Apple’s bootloader and remove the RepriseOS files.";
  }

  function announcement() {
    if (reconnecting) return "Looking for your iPod.";
    if (replacement) return "An iPod was detected. Check the connected iPod to continue.";
    if (complete) {
      if (!report?.hardware_override) return "All checks passed.";
      return `Experimental override accepted. Continuing ${uninstall ? "uninstall" : "installation"}.`;
    }
    if (error) return failure?.message ?? "Checks stopped. Review the error and try again.";
    return current ? `Checking ${labels[current.id]}.` : "Finishing checks…";
  }

  return (
    <InstallerScreen.Root aria-labelledby="checks-title">
      <InstallerScreen.Icon uninstall={uninstall} />
      <InstallerScreen.Title id="checks-title">{title}</InstallerScreen.Title>
      {complete && <InstallerScreen.Description>{confirmation}</InstallerScreen.Description>}
      {complete && report?.identity ? (
        <div className="setup-summary max-w-98">
          <IpodIcon size={60} model={report.identity.model} />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">iPod classic</p>
            <p className="mt-0.5 text-[13px] text-body">{report.identity.model}</p>
          </div>
          <span className="text-[13px] text-body">Apple {report.identity.recorded_firmware}</span>
        </div>
      ) : (
        <CheckList.Root className="mt-5 max-w-112" aria-label="Device checks">
          {groups.map((group) => {
            const status = groupStatus(checks.filter((check) => group.checks.includes(check.id)));
            const result = status === "passed" ? results[group.id] : checkResults[status];
            return (
              <CheckList.Item key={group.id} status={status}>
                <CheckList.Label>{group.label}</CheckList.Label>
                <CheckList.Result>{result}</CheckList.Result>
              </CheckList.Item>
            );
          })}
        </CheckList.Root>
      )}
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement()}
      </p>
      {replacement && (
        <p className="mx-auto mt-5 max-w-124 text-[13px] leading-6 text-body" role="status">
          An iPod is connected. Confirm it’s the one you want to check.
        </p>
      )}
      {failure && (
        <div className="mx-auto mt-5 max-w-124 text-[13px] leading-6 text-body" role="alert">
          <p className={failure.action === "retry" ? "break-words text-error" : "break-words"}>
            {failure.message}
          </p>
        </div>
      )}
      <HelpDisclosure label="Check details">
        <dl className="space-y-3">
          {checks.map((check) => (
            <div key={check.id}>
              <dt className="font-bold text-ink">
                {labels[check.id]} · {check.status}
              </dt>
              <dd className="break-words">
                {check.detail || "Waiting"}
                {check.id === "rom" && check.status === "running" && progress && (
                  <span> · {Math.floor((progress.completed / progress.total) * 100)}%</span>
                )}
              </dd>
            </div>
          ))}
          {report && (
            <div>
              <dt className="font-bold text-ink">DFU cleanup</dt>
              <dd>
                {report.cleanup.state === "idle"
                  ? "Ready"
                  : (report.cleanup.detail ?? "Not attempted")}
              </dd>
            </div>
          )}
        </dl>
      </HelpDisclosure>
      <InstallerScreen.Actions className="mt-6 min-h-7">
        {failure?.action === "override" ? (
          <>
            <Button.Root onClick={onBack}>
              <Button.Label>DFU guide</Button.Label>
            </Button.Root>
            <Button.Root intent="danger" onClick={acceptUnknownHardware}>
              <Button.Label>
                {uninstall ? "Uninstall anyway (experimental)" : "Install anyway (experimental)"}
              </Button.Label>
            </Button.Root>
          </>
        ) : failure?.action === "another-ipod" ? (
          <Button.Root onClick={onBack}>
            <Button.Label>Check another iPod</Button.Label>
          </Button.Root>
        ) : failure?.action === "firmware" ? (
          <Button.Root onClick={onChangeFirmware}>
            <Button.Label>{uninstall ? "Change package" : "Change firmware"}</Button.Label>
          </Button.Root>
        ) : error || replacement ? (
          <React.Fragment>
            <Button.Root disabled={reconnecting} onClick={onBack}>
              <Button.Label>DFU guide</Button.Label>
            </Button.Root>
            <Button.Root
              intent="primary"
              disabled={running || reconnecting || !device}
              onClick={() => {
                if (replacement) startDeviceChecks(replacement);
                else void retryDeviceChecks();
              }}
            >
              <Button.Label>
                {reconnecting
                  ? "Looking for iPod…"
                  : replacement
                    ? "Check reconnected iPod"
                    : "Try again"}
              </Button.Label>
            </Button.Root>
          </React.Fragment>
        ) : (
          <>
            {complete && !report?.hardware_override && (
              <Button.Root onClick={onBack}>Back</Button.Root>
            )}
            <Button.Root
              intent={uninstall ? "danger" : "primary"}
              disabled={!complete}
              onClick={() => {
                if (complete) onContinue();
              }}
            >
              <Button.Label>{uninstall ? "Uninstall RepriseOS" : "Install RepriseOS"}</Button.Label>
            </Button.Root>
          </>
        )}
      </InstallerScreen.Actions>
    </InstallerScreen.Root>
  );
};

export { DeviceChecksScreen };
