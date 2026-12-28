import type React from "react";
import {
  type CatalogEntry,
  categoryLabels,
  categoryOf,
  extensionFolder,
  formatSize,
  isScreenCapture,
  sourceUrl,
} from "../../lib/catalog";
import type { InstalledExtension } from "../../lib/extensionDevice";
import {
  type ExtensionsState,
  entryStatus,
  installExtension,
  operationRunning,
  removeExtension,
} from "../../lib/extensions";
import { Button } from "../ui/Button";
import { ExtensionIcon } from "../ui/ExtensionIcon";
import { ExternalLink } from "../ui/ExternalLink";
import { CatalogDetails } from "./CatalogItem";
import { useExtensionOperation } from "./OperationStatus";
import { StabilityChip } from "./StabilityChip";
import { StartupControl } from "./StartupControl";

interface IExtensionDetailsProps {
  state: ExtensionsState;
  entry: CatalogEntry;
  onOpen: (id: string) => void;
}

const ExtensionDetails: React.FC<IExtensionDetailsProps> = ({ state, entry, onOpen }) => {
  const status = entryStatus(entry, state);
  let installLabel = "Install";
  if (status.updateAvailable) installLabel = "Update";
  else if (status.canReplace) installLabel = "Replace";
  const { indicator, steps } = useExtensionOperation(
    entry.id,
    state.operations[entry.id],
    "mt-3 ml-auto max-w-105",
  );
  const busy = operationRunning(state);
  const deviceReady = state.device.status === "ready";
  const compatible = !status.compatibility || status.compatibility.compatible;
  const copy = status.installedCompatibility;
  let note = formatSize(entry.package.size);
  if (copy && !copy.compatible) {
    note = copy.reason;
  } else if (status.updateAvailable && status.compatibility && !status.compatibility.compatible) {
    const { reason } = status.compatibility;
    const target = status.replacement
      ? `${status.replacement.name} ${status.replacement.version}`
      : `Version ${entry.version}`;
    note = `${target} ${reason[0].toLowerCase()}${reason.slice(1)}`;
  } else if (entry.deprecated && status.installed) {
    note = entry.deprecated;
  } else if (status.installed) {
    note = `Version ${status.installed} installed`;
  } else if (status.compatibility && !status.compatibility.compatible) {
    note = status.compatibility.reason;
  }
  const requires = entry.requires.map(
    (id) => state.catalog.entries.find((item) => item.id === id) ?? { id, name: id },
  );
  const released =
    entry.release &&
    new Date(entry.release.published_at).toLocaleDateString(undefined, {
      day: "numeric",
      month: "long",
      year: "numeric",
    });

  const screenshots = entry.screenshots.filter(isScreenCapture);
  return (
    <CatalogDetails
      artwork={<ExtensionIcon entry={entry} size={56} />}
      title={
        <>
          {entry.name}
          {entry.stability && <StabilityChip stability={entry.stability} />}
        </>
      }
      metadata={
        <>
          <p className="mt-1 text-[13px] text-body">
            by{" "}
            {entry.author_handle ? (
              <ExternalLink href={`https://github.com/${entry.author_handle}`}>
                {entry.author} (@{entry.author_handle})
              </ExternalLink>
            ) : (
              entry.author
            )}{" "}
            · Version {entry.version}
          </p>
          {status.replacement && (
            <p className="mt-1 text-xs text-focus">Replaced by {status.replacement.name}</p>
          )}
          {entry.note && <p className="mt-0.5 text-[12px] text-body">{entry.note}</p>}
        </>
      }
      actions={
        <div className="flex max-w-65 flex-col items-end gap-2 text-right">
          {!indicator && (
            <div className="flex gap-2">
              {status.installed && (
                <Button.Root
                  size="compact"
                  disabled={busy || !deviceReady}
                  onClick={() => void removeExtension(entry.id)}
                >
                  <Button.Label>Remove</Button.Label>
                </Button.Root>
              )}
              {(!status.installed || status.updateAvailable || status.canReplace) && (
                <Button.Root
                  size="compact"
                  intent="primary"
                  disabled={busy || !deviceReady || !compatible}
                  onClick={() => void installExtension(entry.id)}
                >
                  <Button.Label>{installLabel}</Button.Label>
                </Button.Root>
              )}
            </div>
          )}
          <StartupControl id={entry.id} state={state} />
          {indicator ?? <p className="text-[12px] text-body">{note}</p>}
        </div>
      }
      screenshots={screenshots}
      links={
        <>
          <ExternalLink href={sourceUrl(entry)}>{entry.repo}</ExternalLink>
          <ExternalLink
            href={`https://github.com/RepriseOS/repriseos-extensions/issues/new?title=${encodeURIComponent(`${entry.name} ${entry.version}: `)}`}
          >
            Report a problem
          </ExternalLink>
        </>
      }
    >
      {steps}
      <p className="text-[15px] leading-[1.85] text-body">{entry.description}</p>
      <p className="mt-3 text-[13px] leading-[1.85] text-body">{entry.details}</p>
      {/* iPod screen captures go in the framed carousel; other images sit inline with the text. */}
      {entry.screenshots
        .filter((shot) => !isScreenCapture(shot))
        .map((shot) => (
          <img
            key={shot.url}
            className="mt-6 block h-auto w-full rounded-lg shadow-[0_2px_12px_#29241c33]"
            src={shot.url}
            alt={shot.alt}
            width={shot.width}
            height={shot.height}
          />
        ))}
      {entry.changelog?.trim() && (
        <details className="mt-4 text-[13px] leading-5">
          <summary className="cursor-pointer font-medium">Release notes</summary>
          <p className="mt-2 whitespace-pre-wrap text-body">{entry.changelog}</p>
        </details>
      )}
      <dl className="detail-facts">
        {status.compatibility && (
          <>
            <dt>Compatibility</dt>
            <dd className={status.compatibility.compatible ? "text-ok" : "text-warning"}>
              {status.compatibility.compatible
                ? (status.compatibility.warning ?? "Compatible with your iPod")
                : status.compatibility.reason}
            </dd>
          </>
        )}
        <dt>Category</dt>
        <dd>{categoryLabels[categoryOf(entry.category)]}</dd>
        {entry.min_repriseos && (
          <>
            <dt>Works with</dt>
            <dd>RepriseOS {entry.min_repriseos} or later</dd>
          </>
        )}
        {entry.models?.length ? (
          <>
            <dt>iPods</dt>
            <dd>{entry.models.join(", ")}</dd>
          </>
        ) : null}
        {requires.length > 0 && (
          <>
            <dt>Requires</dt>
            <dd className="flex flex-wrap gap-x-1.5">
              {requires.map((library, index) => (
                <span key={library.id}>
                  <button
                    type="button"
                    className="cursor-pointer rounded-sm underline decoration-current/50 text-focus underline-offset-4 outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-focus/50"
                    onClick={() => onOpen(library.id)}
                  >
                    {library.name}
                  </button>
                  {index < requires.length - 1 && ","}
                </span>
              ))}
            </dd>
          </>
        )}
        <dt>Size</dt>
        <dd>{formatSize(entry.package.size)}</dd>
        <dt>Installs to</dt>
        <dd className="font-mono text-[11.5px] break-all">{extensionFolder}</dd>
        {state.device.installed.some(
          (copy) => copy.id === entry.id && copy.folder !== extensionFolder,
        ) && (
          <>
            <dt>Legacy copy</dt>
            <dd className="font-mono text-xs">/Revola/Extensions/</dd>
          </>
        )}
        {entry.release && (
          <>
            <dt>Release</dt>
            <dd>
              <ExternalLink href={entry.release.url}>{entry.release.tag}</ExternalLink>
              {released && <span className="text-body"> · {released}</span>}
            </dd>
          </>
        )}
        <dt>License</dt>
        <dd>{entry.license}</dd>
      </dl>
    </CatalogDetails>
  );
};

export { ExtensionDetails };

export function LocalExtensionDetails({
  state,
  copies,
}: {
  state: ExtensionsState;
  copies: InstalledExtension[];
}) {
  const { id, name, version } = copies[0];
  const { indicator, steps } = useExtensionOperation(id, state.operations[id], "mb-3");
  return (
    <CatalogDetails
      artwork={<ExtensionIcon size={56} />}
      title={name || id}
      metadata={<p className="text-sm text-body">Version {version} · Not in the catalog</p>}
      actions={
        <div className="flex flex-col items-end gap-2">
          {indicator ?? (
            <Button.Root
              size="compact"
              disabled={operationRunning(state) || state.device.status !== "ready"}
              onClick={() => void removeExtension(id)}
            >
              Remove
            </Button.Root>
          )}
          <StartupControl id={id} state={state} />
        </div>
      }
    >
      {steps}
      <dl className="detail-facts">
        <dt>Identifier</dt>
        <dd>{id}</dd>
        <dt>Installed in</dt>
        <dd>{copies.map((copy) => copy.folder).join(", ")}</dd>
      </dl>
    </CatalogDetails>
  );
}
