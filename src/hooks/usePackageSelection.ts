import { useState } from "react";
import { errorDetail } from "../lib/errors";
import {
  chooseLocalPackage,
  type PackageInfo,
  type PackageSource,
  preparePackage,
} from "../lib/package";
import { appendSessionLog } from "../lib/sessionLog";

export interface PackageSelectionProps {
  source: PackageSource;
  onSelectSource: (value: PackageSource) => void;
  onContinue: (selected: PackageInfo) => void;
}

export function usePackageSelection({ source, onSelectSource, onContinue }: PackageSelectionProps) {
  const [loading, setLoading] = useState<"choose" | "prepare" | null>(null);
  const [error, setError] = useState("");

  function selectChannel(channel: PackageSource["channel"]) {
    onSelectSource(channel === "local" ? { channel, file: null } : { channel });
    setError("");
    appendSessionLog(`RepriseOS channel selected: ${channel}.`);
  }

  async function choose() {
    setLoading("choose");
    setError("");
    try {
      const selected = await chooseLocalPackage();
      if (!selected) return;
      onSelectSource({ channel: "local", file: selected });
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
      const selected = await preparePackage(firmwareSha256, source);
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

  return { source, loading, error, choose, selectChannel, prepare };
}
