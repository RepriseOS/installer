import { type ExtensionsState, operationRunning, setStartup } from "../../lib/extensions";

export function StartupControl({ id, state }: { id: string; state: ExtensionsState }) {
  const copy = state.device.installed.find((item) => item.id === id);
  if (copy?.enabled === undefined) return null;
  return (
    <label className="inline-flex items-center gap-1.5 text-[12px] text-body">
      <input
        type="checkbox"
        className="accent-accent"
        checked={copy.enabled}
        aria-label={`Enable ${copy.name} at startup`}
        disabled={operationRunning(state) || state.device.status !== "ready"}
        onChange={(event) => void setStartup(id, event.currentTarget.checked)}
      />
      Enabled at startup
    </label>
  );
}
