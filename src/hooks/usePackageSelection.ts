import { useState } from "react";
import { errorDetail } from "../lib/errors";
import { chooseLocalPackage, type PackageInfo, preparePackage } from "../lib/package";
import { appendSessionLog } from "../lib/sessionLog";

export interface PackageSelectionProps {
  localPackage: PackageInfo | null;
  onSelectPackage: (value: PackageInfo | null) => void;
  onContinue: (selected: PackageInfo) => void;
}

export function usePackageSelection({
  localPackage,
  onSelectPackage,
  onContinue,
}: PackageSelectionProps) {
  const [loading, setLoading] = useState<"choose" | "prepare" | null>(null);
  const [error, setError] = useState("");

  function selectAutomatic() {
    onSelectPackage(null);
    setError("");
    appendSessionLog("Automatic package download selected.");
  }

  async function choose() {
    setLoading("choose");
    setError("");
    try {
      const selected = await chooseLocalPackage();
      if (!selected) return;
      onSelectPackage(selected);
      appendSessionLog(`Local package loaded: ${selected.filename} (${selected.version}).`);
    } catch (reason) {
      const detail = errorDetail(reason);
      setError(detail);
      appendSessionLog(`Package loading failed: ${detail}`);
    } finally {
      setLoading(null);
    }
  }

  async function prepare(firmwareSha256: string | null) {
    setLoading("prepare");
    setError("");
    try {
      const selected = await preparePackage(firmwareSha256, localPackage);
      appendSessionLog(`Package ready: ${selected.version} (${selected.digest}).`);
      onContinue(selected);
    } catch (reason) {
      const detail = errorDetail(reason);
      setError(detail);
      appendSessionLog(`Package preparation failed: ${detail}`);
    } finally {
      setLoading(null);
    }
  }

  return { localPackage, loading, error, choose, selectAutomatic, prepare };
}
