import React from "react";
import { formatSize } from "../../lib/catalog";
import {
  changeCart,
  changeHomebrew,
  type ExtensionsState,
  operationRunning,
} from "../../lib/extensions";
import { type HomebrewEntry, homebrewFolders } from "../../lib/homebrew";
import { type HomebrewItem, homebrewNeeded } from "../../lib/marketplace";
import { Button } from "../ui/Button";
import { ExtensionIcon } from "../ui/ExtensionIcon";
import { ExternalLink } from "../ui/ExternalLink";
import { CatalogDetails, CatalogRow, type RowProps } from "./CatalogItem";
import { OperationProgress } from "./OperationStatus";

interface ItemProps {
  state: ExtensionsState;
  item: HomebrewItem;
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

function Actions({ state, item }: ItemProps) {
  const { id, kind, entry, installed, update, cart } = item;
  const operation = state.operations[`${kind}/${id}`];
  const busy = operationRunning(state) || state.device.status !== "ready";
  const needed = homebrewNeeded(state, entry);
  const download =
    entry?.package && entry.version
      ? { ...entry.package, version: entry.version, eapp: !!entry.singleFile }
      : null;
  const present = !!(installed || cart);

  function install() {
    if (entry?.cart && entry.package)
      void changeCart(kind, id, entry.cart.id, {
        ...entry,
        cart: entry.cart,
        package: entry.package,
      });
    else if (download) void changeHomebrew(kind, id, download);
  }

  function remove() {
    if (cart) void changeCart(kind, id, cart.cartId);
    else void changeHomebrew(kind, id);
  }
  if (operation?.status === "running") return <OperationProgress kind={operation.kind} />;

  return (
    <div className="relative flex max-w-64 flex-col items-end gap-1.5 text-right text-xs">
      <div className="flex items-center gap-2">
        {present && (
          <Button.Root size="compact" disabled={busy} onClick={remove}>
            Remove
          </Button.Root>
        )}
        {download && (!present || update) && (
          <Button.Root
            size="compact"
            intent="primary"
            className="min-w-20"
            disabled={busy || !!needed}
            onClick={install}
          >
            {item.installFolder ? "Install ZIP" : present ? "Update" : "Install"}
          </Button.Root>
        )}
        {!present && !download && <span className="text-muted">Source only</span>}
      </div>
      {item.installFolder && <span className="text-body">Keeps the .eapp for newer Homebrew.</span>}
      {installed && <span className="text-body">Version {installed} installed</span>}
      {item.unsupportedFile && !item.installFolder ? (
        <span className="text-warning">This .eapp needs Homebrew 0.4.0 and RVX 2.62.</span>
      ) : (
        download &&
        (!present || update) &&
        state.device.info &&
        needed && <span className="text-warning">Requires {needed}</span>
      )}
      {!state.device.info && <span className="text-body">Connect your iPod to install.</span>}
      {operation?.error && (
        <span role="alert" className="break-words text-error">
          {operation.error}
        </span>
      )}
    </div>
  );
}

export function HomebrewRow({ state, item, ...row }: ItemProps & RowProps) {
  const { entry, kind, installed, id, update, cart } = item;
  const needed = homebrewNeeded(state, entry);
  return (
    <CatalogRow
      {...row}
      artwork={<Artwork entry={entry} size={36} />}
      name={entry?.name ?? cart?.name ?? id}
      version={
        update && entry?.version !== installed
          ? `${installed} → ${entry?.version}`
          : (installed ?? entry?.version ?? undefined)
      }
      description={
        entry ? entry.description || (kind === "app" ? "App" : "Game") : "Not in the catalog"
      }
      installed={!!installed}
      update={update && !needed}
      warning={
        item.unsupportedFile
          ? "Needs Homebrew"
          : !installed && !entry?.package
            ? "Source only"
            : state.device.info && needed
              ? "Needs Homebrew"
              : undefined
      }
      operation={state.operations[`${kind}/${id}`]}
    />
  );
}

export function HomebrewDetails({
  item,
  state,
  onOpen,
}: ItemProps & { onOpen: (id: string) => void }) {
  const { entry } = item;
  if (!entry) {
    return (
      <CatalogDetails
        artwork={<Artwork size={56} />}
        title={item.cart?.name ?? item.id}
        metadata={<p className="text-sm text-body">Not in the catalog</p>}
        actions={<Actions item={item} state={state} />}
      >
        <p className="text-sm text-body">
          This {item.kind} is on your iPod. No catalog details are available.
        </p>
      </CatalogDetails>
    );
  }
  const hasHomebrew = state.catalog.entries.some((entry) => entry.id === "homebrew");
  const screenshots = entry.screenshots.map((url) => ({
    url,
    alt: entry.name,
    width: 320,
    height: 240,
  }));
  return (
    <CatalogDetails
      artwork={<Artwork entry={entry} size={56} />}
      title={entry.name}
      metadata={
        <p className="mt-1 text-[13px] text-body">
          {entry.kind === "app" ? "App" : "Game"}
          {entry.version && ` · Version ${entry.version}`}
          {entry.author && ` · ${entry.author}`}
        </p>
      }
      actions={<Actions item={item} state={state} />}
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
              {entry.id}
              {entry.cart ? ".pbg" : entry.singleFile ? ".eapp" : "/"}
            </dd>
          </>
        )}
        {entry.cart && (
          <>
            <dt>License</dt>
            <dd>{entry.cart.licence}</dd>
          </>
        )}
      </dl>
      {entry.cart?.notice && (
        <>
          <h3 className="mt-5 text-sm font-semibold">Credits</h3>
          <p className="mt-2 text-xs leading-5 break-words whitespace-pre-line text-body select-text">
            {entry.cart.notice}
          </p>
        </>
      )}
    </CatalogDetails>
  );
}
