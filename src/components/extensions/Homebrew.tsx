import React from "react";
import { formatSize } from "../../lib/catalog";
import {
  changeHomebrew,
  type ExtensionsState,
  installedCompatibility,
  operationRunning,
} from "../../lib/extensions";
import { type HomebrewEntry, homebrewFolders } from "../../lib/homebrew";
import { type HomebrewItem, homebrewItem } from "../../lib/marketplace";
import { Button } from "../ui/Button";
import { ExtensionIcon } from "../ui/ExtensionIcon";
import { ExternalLink } from "../ui/ExternalLink";
import { CatalogDetails, CatalogTitle } from "./CatalogItem";
import { OperationProgress } from "./OperationStatus";

interface ItemProps {
  state: ExtensionsState;
  item: HomebrewItem;
  installedTab?: boolean;
}

function Artwork({ entry, size = 40 }: { entry?: HomebrewEntry; size?: number }) {
  const image = entry?.screenshots[0];
  if (!image) return <ExtensionIcon size={size} />;
  return (
    <img
      loading="lazy"
      src={image}
      alt=""
      width={size}
      height={size}
      style={{ width: size, height: size }}
      className="shrink-0 rounded-[10px] bg-black object-cover shadow-sm"
    />
  );
}

function Actions({ state, item, installedTab, detail }: ItemProps & { detail?: boolean }) {
  const { id, kind, entry, installed, update } = item;
  const operation = state.operations[`${kind}/${id}`];
  const busy = operationRunning(state) || state.device.status !== "ready";
  const compatible = installedCompatibility("homebrew", state)?.compatible;
  const download =
    entry?.package && entry.version ? { ...entry.package, version: entry.version } : null;
  if (operation?.status === "running") return <OperationProgress kind={operation.kind} />;

  return (
    <div className="relative flex max-w-64 flex-col items-end gap-1.5 text-right text-xs">
      <div className="flex items-center gap-2">
        {installed && (detail || (installedTab && !update)) && (
          <Button.Root size="compact" disabled={busy} onClick={() => void changeHomebrew(kind, id)}>
            Remove
          </Button.Root>
        )}
        {download && (!installed || update) && (
          <Button.Root
            size="compact"
            intent={detail ? "primary" : "neutral"}
            className="min-w-20"
            disabled={busy || !compatible}
            onClick={() => void changeHomebrew(kind, id, download)}
          >
            {installed ? "Update" : "Install"}
          </Button.Root>
        )}
        {!installed && !download && <span className="text-muted">Source only</span>}
        {installed && !detail && !installedTab && !update && (
          <span className="text-ok">Installed</span>
        )}
      </div>
      {installed && detail && <span className="text-body">Version {installed} installed</span>}
      {download && (!installed || update) && state.device.info && !compatible && (
        <span className="text-warning">Requires Homebrew</span>
      )}
      {detail && !state.device.info && (
        <span className="text-body">Connect your iPod to install.</span>
      )}
      {operation?.error && (
        <span role="alert" className="break-words text-error">
          {operation.error}
        </span>
      )}
    </div>
  );
}

export function HomebrewRow({
  state,
  item,
  onOpen,
  installedTab,
}: ItemProps & { onOpen: (origin: DOMRect) => void }) {
  const { entry, kind, installed, id, update } = item;
  return (
    <li className="catalog-row">
      <Artwork entry={entry} />
      <div className="min-w-0 flex-1">
        <CatalogTitle onOpen={entry ? onOpen : undefined}>{entry?.name ?? id}</CatalogTitle>
        <span className="ml-2.5 text-xs text-body">
          {installed ?? entry?.version}
          {update && ` → ${entry?.version}`}
        </span>
        <p className="mt-0.5 truncate text-xs leading-5 text-body">
          {kind === "app" ? "App" : "Game"}
          {entry?.description && ` · ${entry.description}`}
          {!entry && " · Not in the catalog"}
        </p>
      </div>
      <Actions {...{ item, state, installedTab }} />
    </li>
  );
}

export function HomebrewDetails({
  entry,
  state,
  onOpen,
}: {
  entry: HomebrewEntry;
  state: ExtensionsState;
  onOpen: (id: string) => void;
}) {
  const item = homebrewItem(state, entry.kind, entry.id, entry);
  const hasHomebrew = state.catalog.entries.some((entry) => entry.id === "homebrew");
  const screenshots = entry.screenshots.map((url) => ({
    url,
    alt: entry.name,
    width: 320,
    height: 240,
  }));
  return (
    <CatalogDetails
      artwork={<Artwork entry={entry} size={72} />}
      title={entry.name}
      metadata={
        <p className="mt-1 text-[13px] text-body">
          {entry.kind === "app" ? "App" : "Game"}
          {entry.version && ` · Version ${entry.version}`}
        </p>
      }
      actions={<Actions item={item} state={state} detail />}
      screenshots={screenshots}
      links={
        <>
          <ExternalLink href={entry.source_url}>{entry.repo}</ExternalLink>
          {entry.release && (
            <ExternalLink href={entry.release}>
              {entry.release.split("/tag/")[1] ?? "Release"}
            </ExternalLink>
          )}
        </>
      }
    >
      <p className="text-[15px] leading-6">{entry.description}</p>
      {!!entry.controls?.length && (
        <>
          <h3 className="mt-5 text-sm font-semibold">Controls</h3>
          <dl className="detail-facts mt-2">
            {entry.controls.map((control) => (
              <React.Fragment key={control.input}>
                <dt>{control.input}</dt>
                <dd>{control.action}</dd>
              </React.Fragment>
            ))}
          </dl>
        </>
      )}
      <dl className="detail-facts">
        <dt>Requires</dt>
        <dd>
          {hasHomebrew ? (
            <button
              type="button"
              className="cursor-pointer text-focus hover:underline"
              onClick={() => onOpen("homebrew")}
            >
              Homebrew extension
            </button>
          ) : (
            "Homebrew extension"
          )}
        </dd>
        {entry.package && (
          <>
            <dt>Size</dt>
            <dd>{formatSize(entry.package.size)}</dd>
            <dt>Installs to</dt>
            <dd className="font-mono text-xs break-all">
              {homebrewFolders[entry.kind]}
              {entry.id}/
            </dd>
          </>
        )}
      </dl>
    </CatalogDetails>
  );
}
