import type { usePackageSelection } from "../hooks/usePackageSelection";
import { Button } from "./ui/Button";
import { CheckStatusIndicator } from "./ui/CheckList";
import { HelpDisclosure } from "./ui/HelpDisclosure";
import { InstallerScreen } from "./ui/InstallerScreen";

interface PackageControlsProps {
  selection: ReturnType<typeof usePackageSelection>;
  disabled?: boolean;
  onBack: () => void;
  onContinue: (() => void) | null;
}

export function PackageControls({
  selection,
  disabled = false,
  onBack,
  onContinue,
}: PackageControlsProps) {
  const { localPackage, loading, error, choose, selectAutomatic } = selection;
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
      {localPackage ? (
        <section
          aria-labelledby="package-title"
          className="mx-auto max-w-116 border-b border-line px-1 py-3 text-left"
        >
          <h2 id="package-title" className="mb-3 text-[13px] font-medium text-ink">
            Local package
          </h2>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0 flex-1 basis-48 text-[13px] text-body" role="status">
              <p className="break-all">{localPackage.filename}</p>
              <p className="mt-1 text-[12px] text-muted">
                Version {localPackage.version} · Local package
              </p>
            </div>
            <Button.Root size="compact" disabled={busy} onClick={choose}>
              <Button.Label>Change…</Button.Label>
            </Button.Root>
          </div>
          <button
            type="button"
            className="mt-2 cursor-pointer rounded-sm py-1 text-[12px] text-muted underline-offset-4 outline-none hover:text-ink hover:underline focus-visible:ring-2 focus-visible:ring-focus/50 disabled:pointer-events-none disabled:opacity-50"
            disabled={busy}
            onClick={selectAutomatic}
          >
            Use automatic download
          </button>
        </section>
      ) : (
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
          disabled={busy || !onContinue}
          onClick={onContinue ?? undefined}
        >
          <Button.Label>{continueLabel}</Button.Label>
        </Button.Root>
      </InstallerScreen.Actions>
    </>
  );
}
