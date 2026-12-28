import type { usePackageSelection } from "../hooks/usePackageSelection";
import { Button } from "./ui/Button";
import { CheckStatusIndicator } from "./ui/CheckList";
import { HelpDisclosure } from "./ui/HelpDisclosure";
import { InstallerScreen } from "./ui/InstallerScreen";
import { SegmentedControl } from "./ui/SegmentedControl";

const channels = [
  { value: "stable", label: "Stable" },
  { value: "beta", label: "Beta" },
  { value: "local", label: "Local package" },
] as const;

interface PackageControlsProps {
  showChannels?: boolean;
  selection: ReturnType<typeof usePackageSelection>;
  disabled?: boolean;
  onBack: () => void;
  onContinue: (() => void) | null;
}

export function PackageControls({
  selection,
  showChannels = false,
  disabled = false,
  onBack,
  onContinue,
}: PackageControlsProps) {
  const { source, loading, error, choose, selectChannel } = selection;
  const localPackage = source.channel === "local" ? source.file : null;
  const needsFile = source.channel === "local" && !localPackage;
  const busy = disabled || !!loading;

  let progress = "";
  let continueLabel = "Continue";
  if (loading === "choose") {
    progress = "Loading local package…";
  } else if (loading === "prepare") {
    progress = localPackage ? "Preparing package…" : "Downloading and verifying RepriseOS…";
    continueLabel = localPackage ? "Preparing…" : "Downloading…";
  }

  return (
    <>
      {showChannels && (
        <div className="mx-auto mt-5 max-w-116">
          <div className="flex items-center justify-between gap-3 px-1.5 text-[13px]">
            <span className="font-medium text-ink">RepriseOS channel</span>
            <SegmentedControl
              className="h-7 w-72"
              label="RepriseOS channel"
              options={channels}
              value={source.channel}
              onChange={selectChannel}
              disabled={busy}
            />
          </div>
        </div>
      )}
      {source.channel === "local" && (
        <div className="mx-auto max-w-116 px-1.5 pt-3 text-left">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0 flex-1 text-[13px] text-body" role="status">
              {localPackage ? (
                <>
                  <p className="break-all">{localPackage.filename}</p>
                  <p className="mt-1 text-[12px] text-muted">Version {localPackage.version}</p>
                </>
              ) : (
                "Choose a RepriseOS ZIP file."
              )}
            </div>
            <Button.Root size="compact" disabled={busy} onClick={choose}>
              <Button.Label>{localPackage ? "Change…" : "Choose package…"}</Button.Label>
            </Button.Root>
          </div>
          {!showChannels && (
            <button
              type="button"
              className="mt-2 cursor-pointer rounded-sm py-1 text-[12px] text-muted underline-offset-4 outline-none hover:text-ink hover:underline focus-visible:ring-2 focus-visible:ring-focus/50 disabled:pointer-events-none disabled:opacity-50"
              disabled={busy}
              onClick={() => selectChannel("stable")}
            >
              Use automatic download
            </button>
          )}
        </div>
      )}
      {!showChannels && !localPackage && (
        <HelpDisclosure label="Use a local package">
          <p>
            A local package isn’t needed. The latest compatible RepriseOS package downloads
            automatically when you continue. This option is intended for development and testing.
          </p>
          <Button.Root className="mt-3" size="compact" disabled={busy} onClick={choose}>
            <Button.Label>Choose package…</Button.Label>
          </Button.Root>
        </HelpDisclosure>
      )}
      <div className="mx-auto max-w-116 text-left">
        <div role="status" aria-atomic="true">
          {loading && (
            <p className="mt-4 flex items-center gap-2 text-[13px] text-body">
              <CheckStatusIndicator status="checking" />
              {progress}
            </p>
          )}
        </div>
        <div role="alert" className="mt-3 text-[12px] leading-6 text-error empty:mt-0">
          {error}
        </div>
      </div>
      <InstallerScreen.Actions>
        <Button.Root disabled={busy} onClick={onBack}>
          <Button.Label>Back</Button.Label>
        </Button.Root>
        <Button.Root
          intent="primary"
          disabled={busy || needsFile || !onContinue}
          onClick={onContinue ?? undefined}
        >
          <Button.Label>{continueLabel}</Button.Label>
        </Button.Root>
      </InstallerScreen.Actions>
    </>
  );
}
