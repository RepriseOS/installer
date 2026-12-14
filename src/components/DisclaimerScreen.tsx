import type React from "react";
import { Button } from "./ui/Button";
import { HoldButton } from "./ui/HoldButton";
import { InstallerScreen } from "./ui/InstallerScreen";

interface IDisclaimerScreenProps {
  onContinue: () => void;
  onQuit: () => void;
}

const DisclaimerScreen: React.FC<IDisclaimerScreenProps> = ({ onContinue, onQuit }) => {
  return (
    <InstallerScreen.Root aria-labelledby="disclaimer-title">
      <InstallerScreen.Symbol kind="warning" />
      <InstallerScreen.Title id="disclaimer-title">Before you install</InstallerScreen.Title>
      <InstallerScreen.Description>
        You’re installing unfinished software.{" "}
        <strong className="font-bold text-ink">You are a beta tester.</strong>
        <br className="hidden sm:block" /> Your iPod could lose data or stop working permanently.
      </InstallerScreen.Description>
      <div className="mx-auto mt-5 max-w-116 border-y border-line px-2 py-4">
        <p className="mx-auto max-w-124 text-[13px] leading-[1.85] text-body">
          Proceed at your own risk. The developers accept no responsibility for damage, data loss,
          or any other consequences of using this software.
        </p>
        <p className="mt-2 text-[13px] font-semibold text-ink">
          Back up your iPod before continuing.
        </p>
      </div>
      <InstallerScreen.Actions>
        <Button.Root onClick={onQuit}>
          <Button.Label>Back</Button.Label>
        </Button.Root>
        <HoldButton onComplete={onContinue} duration={3} describedBy="hold-instructions" />
      </InstallerScreen.Actions>
      <p id="hold-instructions" className="mt-3 text-[12px] leading-5 text-muted">
        Hold “I understand” for 3 seconds to continue.
        <span className="sr-only">
          {" "}
          Release to cancel. With the button focused, hold Space or Enter.
        </span>
      </p>
    </InstallerScreen.Root>
  );
};

export { DisclaimerScreen };
