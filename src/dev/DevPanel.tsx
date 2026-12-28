import React from "react";
import App from "../App";
import { SegmentedControl } from "../components/ui/SegmentedControl";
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

const appearances = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const;

function AppearanceSwitch() {
  type Appearance = (typeof appearances)[number]["value"];
  const [appearance, setAppearance] = React.useState<Appearance>(() => {
    const choice = new URLSearchParams(location.search).get("appearance");
    return choice === "light" || choice === "dark" ? choice : "system";
  });
  React.useLayoutEffect(() => {
    document.documentElement.dataset.appearance = appearance;
    return () => {
      delete document.documentElement.dataset.appearance;
    };
  }, [appearance]);

  function choose(value: Appearance) {
    const url = new URL(location.href);
    if (value === "system") url.searchParams.delete("appearance");
    else url.searchParams.set("appearance", value);
    history.replaceState(history.state, "", url);
    setAppearance(value);
  }

  return (
    <SegmentedControl
      className="h-6"
      label="Appearance"
      options={appearances}
      value={appearance}
      onChange={choose}
    />
  );
}

export function DevPanel() {
  return (
    <div className="grid h-full grid-rows-[auto_minmax(0,1fr)]">
      <aside
        className="border-b border-line bg-toolbar px-3 py-1.5 text-xs text-ink"
        aria-label="Development scenarios"
      >
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="dev-scenario" className="font-medium">
            Scenario
          </label>
          <div className="relative w-72 max-w-full">
            <select
              id="dev-scenario"
              value={scenario.id}
              onChange={(event) => selectScenario(event.target.value)}
              className="h-6 w-full cursor-pointer appearance-none truncate rounded-[5px] border border-line bg-panel pr-6 pl-2 focus-visible:outline-focus"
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
            <svg
              aria-hidden="true"
              viewBox="0 0 10 6"
              className="pointer-events-none absolute top-1/2 right-2 w-2.5 -translate-y-1/2 text-body"
            >
              <path d="m1 1 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" />
            </svg>
          </div>
          <button
            type="button"
            className="glass-button glass-button-neutral h-6 rounded-[5px] border border-line px-2.5 focus-visible:outline-focus"
            onClick={() => location.reload()}
          >
            Replay
          </button>
          <AppearanceSwitch />
          <a
            href={location.pathname}
            className="ml-auto rounded-sm px-1 py-1 text-body underline-offset-2 hover:text-ink hover:underline focus-visible:outline-focus"
          >
            Exit preview
          </a>
        </div>
        {scenario.hint && <p className="mt-1 text-body">{scenario.hint}</p>}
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
