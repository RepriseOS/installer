import { type ExtensionsState, ejectAndReboot, operationRunning } from "../../lib/extensions";
import { Button } from "../ui/Button";
import { Spinner } from "../ui/Spinner";

export function RestartPanel({ state }: { state: ExtensionsState }) {
  const { eject, device } = state;
  if (eject.status === "ejecting")
    return (
      <div role="status" className="mx-2 mt-3 text-xs leading-4 text-body">
        <p className="mb-1 flex items-center gap-1.5 font-medium text-ink">
          <Spinner className="size-3" />
          Ejecting your iPod…
        </p>
        Keep it connected until it restarts.
      </div>
    );
  if (!state.restartNeeded) return null;
  if (!device.info?.ejectReboot)
    return (
      <p role="status" className="mx-2 mt-3 text-xs leading-4 text-body">
        Eject your iPod, then hold Menu and Select to restart.
      </p>
    );
  const failed = eject.status === "failed";
  return (
    <div className="mx-2 mt-3">
      <p role="status" className="mb-2 text-xs leading-4 text-body">
        {failed ? "Couldn’t eject your iPod." : "Restart to apply changes."}
      </p>
      <Button.Root
        intent="primary"
        size="compact"
        className="w-full"
        disabled={operationRunning(state) || device.status !== "ready"}
        onClick={() => void ejectAndReboot()}
      >
        {failed ? "Try again" : "Restart iPod"}
      </Button.Root>
    </div>
  );
}

export function EjectError({ state }: { state: ExtensionsState }) {
  if (state.eject.status !== "failed") return null;
  return (
    <div
      role="alert"
      className="mt-3 rounded-lg border border-error/30 bg-error/5 px-4 py-3 text-[13px] leading-5"
    >
      <p className="break-words text-error">{state.eject.error}</p>
      <p className="mt-1 text-body">
        Close apps that use the iPod and try again. Or eject it yourself, then hold Menu and Select
        to restart. Your changes are already saved.
      </p>
    </div>
  );
}
