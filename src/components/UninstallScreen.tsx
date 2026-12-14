import type React from "react";
import { type PackageSelectionProps, usePackageSelection } from "../hooks/usePackageSelection";
import { PackageControls } from "./PackageControls";
import { InstallerScreen } from "./ui/InstallerScreen";

interface IUninstallScreenProps extends PackageSelectionProps {
  onBack: () => void;
  keepFiles: boolean;
  onKeepFiles: (value: boolean) => void;
}

/** The package carries the bootloader uninstaller, so it is prepared here as the
 * firmware screen does for an install, without an IPSW. */
const UninstallScreen: React.FC<IUninstallScreenProps> = ({
  keepFiles,
  onKeepFiles,
  onBack,
  ...packageProps
}) => {
  const selection = usePackageSelection(packageProps);

  return (
    <InstallerScreen.Root aria-labelledby="uninstall-title">
      <InstallerScreen.Icon uninstall />
      <InstallerScreen.Title id="uninstall-title">Uninstall RepriseOS</InstallerScreen.Title>
      <InstallerScreen.Description className="max-w-125">
        {keepFiles
          ? "This restores Apple’s bootloader and leaves RepriseOS, its extensions and their settings on your iPod. Your music and Apple’s firmware stay too."
          : "This restores Apple’s bootloader and deletes RepriseOS, its extensions and their settings. Your music and Apple’s firmware stay on your iPod."}
      </InstallerScreen.Description>
      <label className="setup-summary cursor-pointer select-none">
        <input
          type="checkbox"
          className="installer-checkbox"
          checked={keepFiles}
          disabled={!!selection.loading}
          onChange={(event) => onKeepFiles(event.target.checked)}
        />
        <span className="text-[13px] leading-5">
          <span className="block font-medium text-ink">Keep the RepriseOS files</span>
          <span className="mt-1 block text-[12px] text-body">
            Only Apple’s bootloader is restored. Your extensions and their settings stay in the
            Reprise folder for a later install.
          </span>
        </span>
      </label>
      <PackageControls
        selection={selection}
        onBack={onBack}
        onContinue={() => selection.prepare(null)}
      />
    </InstallerScreen.Root>
  );
};

export { UninstallScreen };
