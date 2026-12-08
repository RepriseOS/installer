import React, { useState } from "react";
import { compareVersions, formatSize, isScreenCapture } from "../../lib/catalog";
import { cn } from "../../lib/cn";
import {
  changeGame,
  type ExtensionsState,
  installedCompatibility,
  operationRunning,
} from "../../lib/extensions";
import { gamesFolder, type HomebrewEntry, useHomebrewCatalog } from "../../lib/homebrew";
import { Button } from "../ui/Button";
import { CheckStatusIndicator } from "../ui/CheckList";
import { ExternalLink } from "../ui/ExternalLink";

interface IGamesViewProps {
  manager: ExtensionsState;
  selected: string | null;
  onOpen: (id: string) => void;
}

const GamesView: React.FC<IGamesViewProps> = ({ manager, selected, onOpen }) => {
  const { state, reload } = useHomebrewCatalog();

  if (state.status === "loading") {
    return (
      <p className="flex items-center gap-2 py-6 text-[13px] text-body" role="status">
        <CheckStatusIndicator status="checking" /> Loading the games catalog…
      </p>
    );
  }
  if (state.status === "error") {
    return (
      <div className="installer-well rounded-lg p-4 text-[13px]" role="alert">
        <p className="text-error">{state.error}</p>
        <p className="mt-1 text-body">Check your internet connection and try again.</p>
        <Button.Root size="compact" className="mt-3" onClick={reload}>
          <Button.Label>Try again</Button.Label>
        </Button.Root>
      </div>
    );
  }

  const entry = selected && state.entries.find((item) => item.id === selected);
  if (entry) return <GameDetails entry={entry} manager={manager} />;

  const games = state.entries.filter((item) => item.kind === "game");
  return (
    <>
      <p className="mb-2.5 text-[12px] text-body">
        {games.length} {games.length === 1 ? "game" : "games"} · Needs the Homebrew extension
      </p>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-4">
        {games.map((game) => (
          <li key={game.id}>
            <button
              type="button"
              onClick={() => onOpen(game.id)}
              className="installer-panel group block w-full cursor-pointer overflow-hidden text-left outline-none focus-visible:ring-3 focus-visible:ring-focus/50"
            >
              <Screenshot entry={game} className="w-full" />
              <span className="block px-3.5 py-3">
                <span className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-[14px] font-bold text-ink">{game.name}</span>
                  <span className="shrink-0 text-[12px] text-body">
                    {game.package ? formatSize(game.package.size) : "Source only"}
                  </span>
                </span>
                {game.description && (
                  <span className="mt-1 line-clamp-2 block text-[12px] leading-normal text-body">
                    {game.description}
                  </span>
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
};

// The homebrew catalog lists URLs only, so the loaded size decides whether this is a screen capture.
// With `panel`, a screen capture sits in a panel and any other image inline at full width.
const Screenshot: React.FC<{ entry: HomebrewEntry; className?: string; panel?: boolean }> = ({
  entry,
  className,
  panel,
}) => {
  const [screen, setScreen] = useState(true);
  const image = entry.screenshots[0] ? (
    <img
      src={entry.screenshots[0]}
      alt={`${entry.name} gameplay`}
      width={320}
      height={240}
      loading="lazy"
      onLoad={(event) => {
        const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
        setScreen(isScreenCapture({ width, height }));
      }}
      className={cn(
        screen
          ? "aspect-4/3 bg-black object-cover [image-rendering:pixelated]"
          : panel
            ? "block h-auto w-full rounded-lg shadow-[0_2px_12px_#29241c33]"
            : "aspect-4/3 bg-[#e9e6e1] object-contain",
        (screen || !panel) && className,
      )}
    />
  ) : (
    <span className={cn("block aspect-4/3 bg-[#d9d6d0]", className)} />
  );
  return panel && screen ? (
    <div className="rounded-2xl border border-[#d5d2cc] bg-white/45 px-5 py-6">{image}</div>
  ) : (
    image
  );
};

const verbs = { install: "Installing", update: "Updating", remove: "Removing" } as const;

const GameDetails: React.FC<{ entry: HomebrewEntry; manager: ExtensionsState }> = ({
  entry,
  manager,
}) => {
  const installed = manager.device.games?.find((game) => game.id === entry.id);
  const canPlay = installedCompatibility("homebrew", manager)?.compatible;
  const busy = operationRunning(manager);
  const operation = manager.operations["game/" + entry.id];
  const download =
    entry.package && entry.version ? { ...entry.package, version: entry.version } : null;
  const tag = entry.release?.split("/tag/")[1];
  return (
    <article className="text-left" aria-labelledby="game-title">
      <div className="flex flex-wrap items-center gap-5">
        <div className="min-w-55 flex-1">
          <h2 id="game-title" className="text-[32px] leading-tight font-bold tracking-[-0.045em]">
            {entry.name}
          </h2>
          <p className="mt-1 text-[13px] text-body">
            Game{entry.version && ` · Version ${entry.version}`}
          </p>
        </div>
        <div className="flex flex-col items-end gap-2">
          {operation?.status === "running" ? (
            <span
              role="status"
              className="inline-flex h-9 items-center gap-1.5 text-[12px] text-body"
            >
              <CheckStatusIndicator status="checking" />
              {verbs[operation.kind]}
            </span>
          ) : (
            <div className="flex gap-2">
              {installed && (
                <Button.Root disabled={busy} onClick={() => void changeGame(entry.id)}>
                  <Button.Label>Remove</Button.Label>
                </Button.Root>
              )}
              {download &&
                (!installed || compareVersions(download.version, installed.version) > 0) && (
                  <Button.Root
                    disabled={busy || !canPlay}
                    onClick={() => void changeGame(entry.id, download)}
                  >
                    <Button.Label>{installed ? "Update" : "Install"}</Button.Label>
                  </Button.Root>
                )}
            </div>
          )}
          {installed && (
            <p className="text-[12px] text-body">Version {installed.version} installed</p>
          )}
          {!manager.device.info ? (
            <p className="text-[12px] text-body">Connect a mounted iPod to install games.</p>
          ) : (
            !canPlay && (
              <p className="text-[12px] text-body">
                Install a compatible Homebrew extension first.
              </p>
            )
          )}
          {operation?.error && (
            <p role="alert" className="max-w-80 text-right text-[12px] text-error">
              {operation.error}
            </p>
          )}
        </div>
      </div>

      <div className="mt-8 flex flex-wrap gap-8">
        <div className="min-w-0 flex-[999_1_360px]">
          {entry.description && (
            <p className="mb-6 text-[15px] leading-[1.85] text-body">{entry.description}</p>
          )}
          {entry.controls?.length ? (
            <section className="mb-6" aria-labelledby="game-controls">
              <h3 id="game-controls" className="mb-2 text-[13px] font-bold text-ink">
                Controls
              </h3>
              <dl className="installer-well grid grid-cols-[minmax(0,13rem)_minmax(0,1fr)] rounded-lg px-4 py-1 text-[12.5px] leading-normal">
                {entry.controls.map((control, index) => (
                  <React.Fragment key={control.input}>
                    <dt
                      className={cn(
                        "py-2 pr-4 font-medium text-ink",
                        index > 0 && "border-t border-[#dedbd5]",
                      )}
                    >
                      {control.input}
                    </dt>
                    <dd className={cn("py-2 text-body", index > 0 && "border-t border-[#dedbd5]")}>
                      {control.action}
                    </dd>
                  </React.Fragment>
                ))}
              </dl>
            </section>
          ) : null}
          <Screenshot
            key={entry.id}
            entry={entry}
            panel
            className="mx-auto w-full max-w-160 rounded-md shadow-[0_2px_10px_#29241c33]"
          />
        </div>
        <aside className="min-w-0 flex-[1_1_240px]">
          <dl className="installer-well grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2.5 rounded-lg p-4 text-[12px]">
            <dt className="text-body">Requires</dt>
            <dd>Homebrew extension</dd>
            {entry.package && (
              <>
                <dt className="text-body">Size</dt>
                <dd>{formatSize(entry.package.size)}</dd>
              </>
            )}
            <dt className="text-body">Installs to</dt>
            <dd className="font-mono text-[11.5px] break-all">
              {gamesFolder}
              {entry.id}/
            </dd>
            <dt className="text-body">Source</dt>
            <dd className="break-all">
              <ExternalLink href={entry.source_url}>{entry.repo}</ExternalLink>
            </dd>
            {entry.release && (
              <>
                <dt className="text-body">Release</dt>
                <dd>
                  <ExternalLink href={entry.release}>{tag ?? "GitHub"}</ExternalLink>
                </dd>
              </>
            )}
          </dl>
        </aside>
      </div>
    </article>
  );
};

export { GamesView };
