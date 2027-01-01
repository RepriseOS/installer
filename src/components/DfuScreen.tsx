import { useReducedMotion } from "framer-motion";
import React from "react";
import { useDfuDetection } from "../hooks/useDfuDetection";
import type { DeviceInfo } from "../lib/deviceChecks";
import { Button } from "./ui/Button";
import { CheckStatusIndicator } from "./ui/CheckList";
import { InstallerScreen } from "./ui/InstallerScreen";
import { IpodIllustration } from "./ui/IpodIllustration";

interface IDfuScreenProps {
  onContinue: (device: DeviceInfo) => void;
  onBack: () => void;
}

const instructions = [
  <React.Fragment key="connect">
    Connect your iPod with a reliable <strong>30-pin USB cable.</strong>
  </React.Fragment>,
  <React.Fragment key="unlock">
    Make sure the <strong>Hold switch is unlocked</strong> (no orange showing).
  </React.Fragment>,
  <React.Fragment key="hold">
    Hold <strong>Menu + Center</strong> together for about <strong>12 seconds.</strong>
  </React.Fragment>,
  <React.Fragment key="release">
    Keep holding past the Apple logo. Release when the screen turns <strong>black again.</strong>
  </React.Fragment>,
];

const DfuScreen: React.FC<IDfuScreenProps> = ({ onContinue, onBack }) => {
  const [continuing, setContinuing] = React.useState(false);
  const { device, message, failed, scanned, guardWarning } = useDfuDetection(!continuing);
  const reducedMotion = useReducedMotion();
  const [phase, setPhase] = React.useState<"loading" | "entering" | "ready">("loading");
  const preparing = !scanned && !failed && !continuing;
  const ready = !!reducedMotion || phase === "ready";

  return (
    <InstallerScreen.Root aria-labelledby="dfu-title">
      <div className="dfu-guide grid items-center gap-8 text-left">
        <div
          className="dfu-illustration pointer-events-none col-span-full row-start-1 flex items-center justify-center"
          data-phase={ready ? "ready" : phase}
          onAnimationEnd={(event) => {
            if (event.target === event.currentTarget) setPhase("ready");
          }}
        >
          <IpodIllustration
            showHighlights={ready && !preparing && !device}
            onLoad={() => setPhase("entering")}
            onError={() => setPhase("ready")}
          />
        </div>
        <div
          className="col-start-2 row-start-1 min-w-0 motion-safe:transition-opacity motion-safe:duration-200 inert:opacity-0"
          inert={!ready}
        >
          <InstallerScreen.Title id="dfu-title" ready={ready}>
            {preparing ? "Preparing USB access…" : "Put your iPod in DFU mode"}
          </InstallerScreen.Title>
          {guardWarning && (
            <p role="alert" className="mt-3 text-sm text-body">
              Couldn’t pause automatic device detection in Finder. Retrying… If Finder offers to
              restore your iPod, leave the prompt open without clicking Restore, then try DFU again.
            </p>
          )}
          <ol
            hidden={preparing}
            className="mt-5 space-y-3 text-sm leading-5 text-body [&_strong]:font-medium [&_strong]:text-ink"
          >
            {instructions.map((instruction, index) => (
              <li key={instruction.key} className="flex items-start gap-3">
                <span
                  className="grid size-5 shrink-0 place-items-center rounded-full border border-line bg-panel pb-0.5 text-[11px] leading-4 font-medium tabular-nums text-ink"
                  aria-hidden="true"
                >
                  {index + 1}
                </span>
                <span>{instruction}</span>
              </li>
            ))}
          </ol>
          <div
            className="mt-5 flex min-h-16 items-center gap-2.5 border-y border-line py-2 text-[13px] leading-5 text-body"
            role="status"
          >
            <CheckStatusIndicator status={device ? "passed" : failed ? "failed" : "checking"} />
            <p>{preparing ? "Checking device access…" : message}</p>
          </div>
          <InstallerScreen.Actions className="mt-5 justify-start">
            <Button.Root onClick={onBack} disabled={continuing}>
              Back
            </Button.Root>
            <Button.Root
              intent="primary"
              disabled={!device || continuing}
              onClick={() => {
                if (!device || continuing) return;
                setContinuing(true);
                onContinue(device);
              }}
            >
              Continue
            </Button.Root>
          </InstallerScreen.Actions>
        </div>
      </div>
    </InstallerScreen.Root>
  );
};

export { DfuScreen };
