import React from "react";
import { useHeadingFocus } from "../hooks/useHeadingFocus";
import { getInstallationState, subscribeToInstallation } from "../lib/installation";
import { Button } from "./ui/Button";
import { InstallerScreen } from "./ui/InstallerScreen";
import { SuccessSymbol } from "./ui/SuccessSymbol";
import { WarningSymbol } from "./ui/WarningSymbol";

interface ISuccessScreenProps {
  onDone: () => void;
}

const bootOptions = [
  { controls: "Hold MENU", system: "RetailOS (original Apple OS)" },
  { controls: "No buttons", system: "RepriseOS" },
  { controls: "Hold Play/Pause", system: "Rockbox (if installed separately)" },
];

const SuccessScreen: React.FC<ISuccessScreenProps> = ({ onDone }) => {
  const { headingRef } = useHeadingFocus();
  const { outcome, keepFiles, leftovers, checkExtensions } = React.useSyncExternalStore(
    subscribeToInstallation,
    getInstallationState,
  );
  const uninstalled = outcome === "files_removed" || outcome === "uninstaller_sent";

  return (
    <InstallerScreen.Root aria-labelledby="success-title">
      <div className="mx-auto mb-8 size-20">
        <SuccessSymbol />
      </div>
      <InstallerScreen.Title id="success-title" ref={headingRef} tabIndex={-1}>
        You’re all set.
      </InstallerScreen.Title>
      <InstallerScreen.Description className="max-w-125">
        {outcome === "files_updated"
          ? "Update complete. Your iPod will restart. Once it restarts, disconnect USB."
          : outcome === "files_removed"
            ? `${leftovers.length ? "" : "RepriseOS is removed. "}Your iPod will restart into Apple’s software. Once it restarts, disconnect USB.`
            : outcome === "uninstaller_sent"
              ? `${keepFiles ? "The RepriseOS files stay on your iPod and the" : leftovers.length ? "The" : "The RepriseOS files are removed and the"} bootloader uninstaller was sent. Your iPod puts Apple’s bootloader back on its own and restarts into Apple’s software. Once it restarts, disconnect USB.`
              : "Your iPod will restart. Once it restarts, disconnect USB."}
      </InstallerScreen.Description>
      {checkExtensions && (
        <aside
          aria-labelledby="extension-updates-title"
          className="mx-auto mt-5 flex max-w-125 items-start gap-3 rounded-xl border border-[#d8b568] bg-[#fff3ce] px-4 py-3 text-left"
        >
          <div className="mt-0.5 size-7 shrink-0">
            <WarningSymbol />
          </div>
          <div>
            <h2 id="extension-updates-title" className="text-[16px] font-bold text-ink">
              Check for extension updates
            </h2>
            <p className="mt-1 text-[14px] leading-5 text-ink">
              Reconnect your iPod, then open{" "}
              <strong className="whitespace-nowrap">
                Manage extensions{" "}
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
              and choose <strong>Update all</strong> if available.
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
        <div className="mx-auto mt-7 max-w-125">
          <p className="text-[13px] leading-6 text-body">Choose a system as your iPod starts:</p>
          <dl className="mt-4 rounded-2xl border border-[#d4d1cb] bg-[#f8f7f4]/90 px-5 py-2 text-[13px] shadow-[inset_0_1px_0_#ffffff,0_2px_6px_#30282006]">
            {bootOptions.map(({ controls, system }) => (
              <div
                key={system}
                className="flex flex-wrap items-center justify-between gap-x-5 gap-y-1 border-b border-[#e2dfd9] py-3 text-left last:border-0"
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
      <InstallerScreen.Actions className="mt-7">
        <Button.Root className="min-w-40" onClick={onDone}>
          <Button.Label>Done</Button.Label>
        </Button.Root>
      </InstallerScreen.Actions>
    </InstallerScreen.Root>
  );
};

export { SuccessScreen };
