import React from "react";
import App from "../App";
import { installDevelopmentBackend, savePreviewDebugZip } from "../lib/backend.ts";
import { startDeviceChecks } from "../lib/deviceChecks.ts";
import { startInstallation, startUninstall } from "../lib/installation.ts";
import { checkInstallerUpdate, installInstallerUpdate } from "../lib/updates.ts";
import { mockDevice, mockFirmware, mockPackage } from "./fixtures.ts";
import { createMockBackend } from "./mockBackend.ts";
import { findScenario, scenarios } from "./scenarios.ts";

const scenario = findScenario(new URLSearchParams(location.search).get("scenario"));

export function initializePreview() {
  installDevelopmentBackend(createMockBackend(scenario, undefined, savePreviewDebugZip));
  if (scenario.screen === "checks") startDeviceChecks(mockDevice);
  if (scenario.screen === "installation" || scenario.screen === "success") {
    if (scenario.mode === "uninstall") startUninstall(mockPackage.digest, !!scenario.keepFiles);
    else startInstallation(mockFirmware, mockPackage.digest);
  }
  if (scenario.startUpdate) void checkInstallerUpdate().then(installInstallerUpdate);
}

function selectScenario(id: string) {
  const url = new URL(location.href);
  url.searchParams.set("scenario", id);
  location.assign(url);
}

function AppearanceSwitch() {
  const [appearance, setAppearance] = React.useState(() => {
    const choice = new URLSearchParams(location.search).get("appearance");
    return choice === "light" || choice === "dark" ? choice : "system";
  });
  React.useLayoutEffect(() => {
    document.documentElement.dataset.appearance = appearance;
    return () => {
      delete document.documentElement.dataset.appearance;
    };
  }, [appearance]);

  function choose(value: "light" | "dark" | "system") {
    const url = new URL(location.href);
    if (value === "system") url.searchParams.delete("appearance");
    else url.searchParams.set("appearance", value);
    history.replaceState(history.state, "", url);
    setAppearance(value);
  }

  return (
    <fieldset className="flex divide-x divide-line rounded-md border border-line shadow-xs">
      <legend className="sr-only">Appearance</legend>
      {(["system", "light", "dark"] as const).map((value) => (
        <button
          type="button"
          className="glass-button-neutral cursor-pointer px-2.5 py-1.5 capitalize first-of-type:rounded-l-md last:rounded-r-md focus-visible:outline-focus aria-pressed:bg-accent aria-pressed:bg-none aria-pressed:text-on-accent"
          aria-pressed={appearance === value}
          key={value}
          onClick={() => choose(value)}
        >
          {value}
        </button>
      ))}
    </fieldset>
  );
}

export function DevPanel() {
  return (
    <div className="grid h-full grid-rows-[auto_minmax(0,1fr)]">
      <aside
        className="border-b border-line bg-toolbar p-3 text-xs text-ink"
        aria-label="Development scenarios"
      >
        <div className="flex flex-wrap items-center gap-3">
          <label htmlFor="dev-scenario" className="font-bold">
            Dev scenarios
          </label>
          <select
            id="dev-scenario"
            value={scenario.id}
            onChange={(event) => selectScenario(event.target.value)}
            className="max-w-full rounded border border-line bg-panel p-2"
          >
            {[...new Set(scenarios.map((item) => item.group))].map((group) => (
              <optgroup key={group} label={group}>
                {scenarios
                  .filter((item) => item.group === group)
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
          <button
            type="button"
            className="rounded border border-line px-3 py-2"
            onClick={() => location.reload()}
          >
            Replay
          </button>
          <AppearanceSwitch />
          <a href={location.pathname} className="ml-auto underline">
            Exit preview
          </a>
        </div>
        {scenario.hint && <p className="mt-2 text-body">{scenario.hint}</p>}
      </aside>
      <App
        initial={{
          screen: scenario.screen,
          mode: scenario.mode,
          keepFiles: scenario.keepFiles,
          firmware:
            scenario.firmwareError || scenario.screen === "disclaimer" ? null : mockFirmware,
          preparedPackage: mockPackage,
          localPackage: scenario.localPackage
            ? { ...mockPackage, filename: "repriseos.zip" }
            : undefined,
        }}
      />
    </div>
  );
}
