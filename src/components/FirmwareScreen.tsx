import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import React from "react";
import { type PackageSelectionProps, usePackageSelection } from "../hooks/usePackageSelection";
import { errorDetail } from "../lib/errors";
import { cachedFirmware, chooseFirmware, type FirmwareInfo } from "../lib/firmware";
import { appendSessionLog } from "../lib/sessionLog";
import { PackageControls } from "./PackageControls";
import { Button } from "./ui/Button";
import { type CheckStatus, CheckStatusIndicator } from "./ui/CheckList";
import { InstallerScreen } from "./ui/InstallerScreen";
import { IpodIcon } from "./ui/IpodIcon";

interface IFirmwareScreenProps extends PackageSelectionProps {
  onBack: () => void;
  file: FirmwareInfo | null;
  onSelect: (file: FirmwareInfo | null) => void;
}

const FirmwareScreen: React.FC<IFirmwareScreenProps> = ({
  file,
  onSelect,
  onBack,
  ...packageProps
}) => {
  const [filename, setFilename] = React.useState(file?.filename ?? "");
  const selection = usePackageSelection(packageProps);
  const [error, setError] = React.useState("");
  const [usingSavedFirmware, setUsingSavedFirmware] = React.useState(!!file);
  const [firmwareAction, setFirmwareAction] = React.useState<
    "cache" | "choose" | "validate" | null
  >(file ? null : "cache");
  const choosingFirmware = firmwareAction !== null;
  const reducedMotion = useReducedMotion();

  const initialFile = React.useRef(file);
  const selectFirmware = React.useEffectEvent(onSelect);
  React.useEffect(() => {
    if (initialFile.current) return;
    let active = true;
    void cachedFirmware()
      .then((cached) => {
        if (!active || !cached) return;
        setFilename(cached.filename);
        setUsingSavedFirmware(true);
        selectFirmware(cached);
        appendSessionLog(
          `Using verified cached Apple firmware: ${cached.filename} (${cached.sha256}).`,
        );
      })
      .catch((error: unknown) => {
        if (active) {
          const detail = errorDetail(error);
          setError(detail);
          appendSessionLog(`Cached firmware unavailable: ${detail}`);
        }
      })
      .finally(() => {
        if (active) setFirmwareAction(null);
      });
    return () => {
      active = false;
    };
  }, []);

  async function selectFile() {
    setFirmwareAction("choose");
    try {
      const selected = await chooseFirmware((name) => {
        setFilename(name);
        setUsingSavedFirmware(false);
        onSelect(null);
        setError("");
        setFirmwareAction("validate");
        appendSessionLog(`Validating firmware: ${name}.`);
      });
      if (selected) {
        setFilename(selected.filename);
        setUsingSavedFirmware(false);
        setError("");
        onSelect(selected);
      }
    } catch (error) {
      const detail = errorDetail(error);
      onSelect(null);
      setError(detail);
      appendSessionLog(`Firmware validation failed: ${detail}`);
    } finally {
      setFirmwareAction(null);
    }
  }

  let message = "";
  let status: CheckStatus = "checking";
  if (firmwareAction === "cache") message = "Checking saved Apple 2.0.5 firmware…";
  else if (firmwareAction === "validate") message = "Checking firmware compatibility…";
  else if (error) {
    status = "failed";
    message = "Firmware validation failed.";
  } else if (file) {
    status = "passed";
    message = usingSavedFirmware
      ? `Using verified saved Apple ${file.version} firmware`
      : `Compatible Apple ${file.version} firmware`;
  }

  return (
    <InstallerScreen.Root aria-labelledby="firmware-title">
      <InstallerScreen.Icon />
      <InstallerScreen.Title id="firmware-title">Install or Update RepriseOS</InstallerScreen.Title>
      <InstallerScreen.Description>
        Choose your Apple firmware file and RepriseOS channel.
      </InstallerScreen.Description>
      <div className="setup-summary">
        <IpodIcon size={56} />
        <div className="min-w-0 flex-1 text-[13px] text-body" role="status">
          <p className="mb-1 text-sm font-medium text-ink">Apple firmware 2.0.5</p>
          <AnimatePresence mode="wait" initial={false}>
            <motion.p
              key={filename || "empty"}
              className="break-all"
              initial={{ opacity: 0, y: reducedMotion ? 0 : 3 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reducedMotion ? 0 : 0.18 }}
            >
              {filename || "iPod_38.2.0.5.ipsw"}
            </motion.p>
          </AnimatePresence>
        </div>
        <Button.Root
          size="compact"
          disabled={!!selection.loading || choosingFirmware}
          onClick={selectFile}
        >
          <Button.Label>{filename ? "Change…" : "Choose file…"}</Button.Label>
        </Button.Root>
      </div>
      <div className="mx-auto max-w-116 text-left" role="status" aria-atomic="true">
        {message && (
          <p className="mt-2 flex items-center justify-center gap-2 text-[12px] text-body">
            <CheckStatusIndicator status={status} />
            {message}
          </p>
        )}
        <AnimatePresence initial={false}>
          {error && (
            <motion.p
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: reducedMotion ? 0 : 0.2 }}
              className="overflow-hidden text-[12px] leading-6 text-error"
            >
              {error}
            </motion.p>
          )}
        </AnimatePresence>
      </div>
      <PackageControls
        showChannels
        selection={selection}
        onBack={onBack}
        disabled={choosingFirmware}
        onContinue={file && !error ? () => selection.prepare(file.sha256) : null}
      />
    </InstallerScreen.Root>
  );
};

export { FirmwareScreen };
