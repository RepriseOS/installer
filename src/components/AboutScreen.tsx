import React from "react";
import installerIcon from "../../src-tauri/icons/128x128@2x.png";
import { type AboutInfo, fetchAbout } from "../lib/about";
import { errorDetail } from "../lib/errors";
import { Button } from "./ui/Button";
import { InstallerScreen } from "./ui/InstallerScreen";
import { SupportLink } from "./ui/SupportLink";

function LicenseText({ title, text }: { title: string; text: string }) {
  return (
    <details>
      <summary className="cursor-pointer rounded-sm px-2 py-1 text-[13px] text-body outline-none transition-colors hover:text-ink focus-visible:ring-2 focus-visible:ring-focus/50">
        {title}
      </summary>
      <pre
        // biome-ignore lint/a11y/noNoninteractiveTabindex: Allow keyboard scrolling in the licence text.
        tabIndex={0}
        className="installer-well mt-2 max-h-96 overflow-auto rounded-lg p-5 font-mono text-[12px] leading-[1.7] whitespace-pre-wrap text-body outline-none focus-visible:ring-2 focus-visible:ring-focus/50"
      >
        {text}
      </pre>
    </details>
  );
}

interface IAboutScreenProps {
  onBack: () => void;
}

const AboutScreen: React.FC<IAboutScreenProps> = ({ onBack }) => {
  const [info, setInfo] = React.useState<AboutInfo | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    fetchAbout()
      .then((value) => {
        if (!cancelled) setInfo(value);
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(errorDetail(reason));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <InstallerScreen.Root aria-labelledby="about-title">
      <img className="mx-auto mb-4 size-20" src={installerIcon} alt="" />
      <InstallerScreen.Title
        className="text-[22px] font-medium tracking-tight sm:text-[22px]"
        id="about-title"
      >
        RepriseOS Installer
      </InstallerScreen.Title>
      <InstallerScreen.Description className="mt-1 text-[13px] sm:text-[13px]">
        {info ? `Version ${info.version}` : (error ?? "Loading…")}
      </InstallerScreen.Description>
      {info && (
        <div className="mx-auto mt-7 max-w-135 space-y-3 text-left">
          <LicenseText title="GNU General Public License v3.0" text={info.license} />
          <LicenseText
            title="Third-party licences"
            text={`iPod classic artwork and model mapping from iOpenPod (33ccaa15).\n\n${info.third_party}`}
          />
        </div>
      )}
      <div className="mt-6 border-t border-line pt-4 text-[13px] text-focus">
        <SupportLink />
      </div>
      <InstallerScreen.Actions className="mt-5">
        <Button.Root size="compact" intent="primary" onClick={onBack}>
          <Button.Label>Done</Button.Label>
        </Button.Root>
      </InstallerScreen.Actions>
    </InstallerScreen.Root>
  );
};

export { AboutScreen };
