import type React from "react";
import type { CatalogEntry } from "../../lib/catalog";
import { cn } from "../../lib/cn";
import type { InstalledExtension } from "../../lib/extensionDevice";
import {
  type ExtensionsState,
  entryStatus,
  installExtension,
  installedCompatibility,
  operationRunning,
  removeExtension,
} from "../../lib/extensions";
import { Button } from "../ui/Button";
import { ExtensionIcon } from "../ui/ExtensionIcon";
import { CatalogTitle } from "./CatalogItem";
import { useExtensionOperation } from "./OperationStatus";
import { StabilityChip } from "./StabilityChip";
import { StartupControl } from "./StartupControl";

interface IExtensionRowProps {
  state: ExtensionsState;
  entry?: CatalogEntry;
  /** Copies on the iPod, for extensions shown in the Installed list. */
  copies?: InstalledExtension[];
  mode: "browse" | "installed";
  onOpen?: (origin: DOMRect) => void;
}

const ExtensionRow: React.FC<IExtensionRowProps> = ({ state, entry, copies, mode, onOpen }) => {
  const id = entry?.id ?? copies?.[0]?.id ?? "";
  const { indicator, steps } = useExtensionOperation(id, state.operations[id], "pb-3 pl-[66px]");
  const status = entry ? entryStatus(entry, state) : null;
  const busy = operationRunning(state);
  const deviceReady = state.device.status === "ready";
  const legacy = copies?.some((copy) => copy.folder === "/Revola/Extensions/");

  // An installed copy is judged by its own package, the catalog version only for installing.
  let problem = status?.compatibility;
  if (!status) problem = installedCompatibility(id, state);
  else if (status.installed) problem = status.installedCompatibility;
  const compatible = !status?.compatibility || status.compatibility.compatible;
  const update = !!status?.updateAvailable && compatible;

  let versionText = status?.installed ?? copies?.[0]?.version ?? entry?.version ?? "";
  if (!entry) versionText += " · Not in the catalog";
  else if (update && !status.replacement) versionText = `${status.installed} → ${entry.version}`;

  let label: { text: string; tone: "ok" | "update" | "warn" } | null = null;
  if (problem && !problem.compatible) {
    label = { text: problem.reason, tone: "warn" };
  } else if (update) {
    const text = status.replacement ? `Replaced by ${status.replacement.name}` : "Update available";
    label = { text, tone: "update" };
  } else if (status?.installed && entry?.deprecated) {
    label = { text: "Deprecated", tone: "warn" };
  } else if (status?.installed) {
    label = { text: "Installed", tone: "ok" };
  } else if (status?.compatibility?.compatible && status.compatibility.warning) {
    label = { text: status.compatibility.warning, tone: "warn" };
  } else if (status?.compatibility) {
    label = { text: "Compatible", tone: "ok" };
  }

  let action: string | null = null;
  if (update) action = "Update";
  else if (mode === "installed") action = "Remove";
  else if (status?.canReplace) action = "Replace";
  else if (!status?.installed && compatible) action = "Install";

  return (
    <li className="border-t border-line first:border-t-0">
      <div className="catalog-row border-0">
        <ExtensionIcon entry={entry} />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <CatalogTitle onOpen={onOpen}>{entry?.name ?? copies?.[0]?.name}</CatalogTitle>
            <span className="text-[12px] text-body">{versionText}</span>
            {entry?.stability && <StabilityChip stability={entry.stability} />}
            {legacy && <span className="extension-chip">In /Revola/Extensions/</span>}
          </p>
          {entry && (
            <p className="mt-0.5 truncate text-[12px] leading-5 text-body">{entry.description}</p>
          )}
        </div>
        <div className="relative">
          {indicator ??
            (mode === "browse" && problem?.compatible === false && !action ? (
              <span className="shrink-0 whitespace-nowrap text-[12px] text-body">
                {problem.summary}
              </span>
            ) : (
              <div className="flex shrink-0 items-center gap-3">
                {mode === "installed" && <StartupControl id={id} state={state} />}
                {label && (
                  <span
                    className={cn(
                      "flex max-w-44 items-center gap-1.5 text-right text-[12px]",
                      label.tone === "ok" && "text-ok",
                      label.tone === "update" && "text-focus",
                      label.tone === "warn" && "text-warning",
                    )}
                  >
                    <span
                      className={cn(
                        "size-2 shrink-0 rounded-full",
                        label.tone === "ok" && "bg-positive",
                        label.tone === "update" && "bg-accent",
                        label.tone === "warn" && "bg-caution",
                      )}
                    />
                    {label.text}
                  </span>
                )}
                {action && (
                  <Button.Root
                    size="compact"
                    className="h-8 min-w-20 px-3.5 text-[12px]"
                    disabled={busy || !deviceReady}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (action === "Remove") void removeExtension(id);
                      else void installExtension(id);
                    }}
                  >
                    <Button.Label>{action}</Button.Label>
                  </Button.Root>
                )}
              </div>
            ))}
        </div>
      </div>
      {steps}
    </li>
  );
};

export { ExtensionRow };
