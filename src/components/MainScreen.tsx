import installIcon from "../assets/install.svg";
import marketplaceIcon from "../assets/marketplace.svg";
import uninstallIcon from "../assets/uninstall.svg";
import { useHeadingFocus } from "../hooks/useHeadingFocus";
import { ChoiceButton } from "./ui/ChoiceButton";

interface MainScreenProps {
  onInstall: () => void;
  onUninstall: () => void;
  onManageExtensions: () => void;
  installDisabled: boolean;
}

export function MainScreen({
  onInstall,
  onUninstall,
  onManageExtensions,
  installDisabled,
}: MainScreenProps) {
  const headingRef = useHeadingFocus();
  return (
    <section aria-labelledby="main-title" className="mx-auto max-w-[790px] text-center">
      <h1
        id="main-title"
        ref={headingRef}
        tabIndex={-1}
        className="text-[clamp(3rem,9vw,4.875rem)] leading-[1.1] font-light tracking-[-0.032em] outline-none"
      >
        RepriseOS
      </h1>
      <p className="mt-3 text-[17px] text-body">What would you like to do?</p>
      <div className="mt-[clamp(48px,9vh,88px)] grid grid-cols-3 gap-3">
        <ChoiceButton
          icon={installIcon}
          title="Install or Update"
          description="Install the latest version of RepriseOS."
          onClick={onInstall}
          disabled={installDisabled}
        />
        <ChoiceButton
          icon={marketplaceIcon}
          title="Apps & Extensions"
          description="Manage apps, games and extensions."
          onClick={onManageExtensions}
          disabled={installDisabled}
        />
        <ChoiceButton
          icon={uninstallIcon}
          title="Uninstall"
          description="Remove RepriseOS and restore Apple’s bootloader."
          onClick={onUninstall}
          disabled={installDisabled}
        />
      </div>
    </section>
  );
}
