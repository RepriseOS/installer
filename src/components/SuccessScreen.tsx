import React from "react";
import {
  completionMessage,
  getInstallationState,
  subscribeToInstallation,
} from "../lib/installation";
import { Button } from "./ui/Button";
import { InstallerScreen } from "./ui/InstallerScreen";
import { SupportLink } from "./ui/SupportLink";

interface ISuccessScreenProps {
  onDone: () => void;
}

const bootOptions = [
  { controls: "Hold MENU", system: "RetailOS (original Apple OS)" },
  { controls: "No buttons", system: "RepriseOS" },
  { controls: "Hold Play/Pause", system: "Rockbox (if installed separately)" },
];

const SuccessScreen: React.FC<ISuccessScreenProps> = ({ onDone }) => {
  const state = React.useSyncExternalStore(subscribeToInstallation, getInstallationState);
  const { outcome, leftovers, checkExtensions } = state;
  const uninstalled = outcome === "files_removed" || outcome === "uninstaller_sent";

  return (
    <InstallerScreen.Root aria-labelledby="success-title">
      <InstallerScreen.Symbol kind="success" />
      <InstallerScreen.Title id="success-title">You’re all set</InstallerScreen.Title>
      <InstallerScreen.Description className="max-w-125">
        {completionMessage(state)}
      </InstallerScreen.Description>
      {checkExtensions && (
        <aside
          aria-labelledby="extension-updates-title"
          className="mx-auto mt-5 flex max-w-125 items-start gap-3 rounded-xl border border-warning/50 bg-warning/10 px-4 py-3 text-left"
        >
          <InstallerScreen.Symbol kind="warning" compact />
          <div>
            <h2 id="extension-updates-title" className="text-[16px] font-bold text-ink">
              Check for extension updates
            </h2>
            <p className="mt-1 text-[14px] leading-5 text-ink">
              Reconnect your iPod, then open{" "}
              <strong className="whitespace-nowrap">
                Apps &amp; Extensions{" "}
                <svg
                  aria-hidden="true"
                  className="inline-block h-3 w-2 align-[-0.06em] text-body"
                  viewBox="0 0 10 16"
                  fill="none"
                >
                  <path
                    d="m2 2 6 6-6 6"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>{" "}
                <span className="sr-only">then </span>Updates
              </strong>{" "}
              and choose <strong>Update all extensions</strong> if available.
            </p>
          </div>
        </aside>
      )}
      {leftovers.length > 0 && (
        <p className="mx-auto mt-5 max-w-125 text-[13px] leading-6 text-body">
          Some files could not be deleted and stay on the iPod: {leftovers.join("; ")}. They are
          harmless with Apple’s bootloader. To remove them, connect the iPod in disk mode and delete
          them there.
        </p>
      )}
      {!uninstalled && (
        <div className="mx-auto mt-5 max-w-116">
          <p className="text-[13px] leading-6 text-body">Choose a system as your iPod starts:</p>
          <dl className="mt-2 border-y border-line px-2 text-[13px]">
            {bootOptions.map(({ controls, system }) => (
              <div
                key={system}
                className="flex flex-wrap items-center justify-between gap-x-5 gap-y-1 border-b border-line py-2 text-left last:border-0"
              >
                <dt className="text-body">{controls}</dt>
                <dd className="font-medium text-ink">{system}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-[12px] leading-5 text-muted">
            To restart manually, hold Menu + Center until the screen goes black, then release both
            buttons to start RepriseOS.
          </p>
        </div>
      )}
      <InstallerScreen.Actions>
        <Button.Root intent="primary" onClick={onDone}>
          <Button.Label>Done</Button.Label>
        </Button.Root>
      </InstallerScreen.Actions>
      {(outcome === "installer_sent" || outcome === "files_updated") && (
        <div className="mt-4 text-xs text-body">
          <SupportLink />
        </div>
      )}
    </InstallerScreen.Root>
  );
};

export { SuccessScreen };
