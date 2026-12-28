import { backendAvailable, invoke } from "./backend.ts";

export interface PackageInfo {
  version: string;
  digest: string;
  filename: string | null;
}

export type PackageSource =
  | { channel: "stable" | "beta" }
  | { channel: "local"; file: PackageInfo | null };

export async function chooseLocalPackage(): Promise<PackageInfo | null> {
  if (!backendAvailable()) throw new Error("Open the desktop installer to load a package.");
  return invoke<PackageInfo | null>("choose_local_package");
}

/** Prepare the package for the chosen IPSW, or without one for an uninstall. */
export async function preparePackage(
  firmwareSha256: string | null,
  source: PackageSource,
): Promise<PackageInfo> {
  if (!backendAvailable()) throw new Error("Open the desktop installer to load a package.");
  if (source.channel === "local" && !source.file) throw new Error("Choose a local package.");
  return invoke<PackageInfo>("prepare_package", {
    firmwareSha256,
    source: source.channel === "local" ? { channel: "local", digest: source.file?.digest } : source,
  });
}
