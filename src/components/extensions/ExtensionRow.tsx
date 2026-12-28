import { type ExtensionsState, entryStatus, installedCompatibility } from "../../lib/extensions";
import type { Item } from "../../lib/marketplace";
import { ExtensionIcon } from "../ui/ExtensionIcon";
import { CatalogRow, type RowProps } from "./CatalogItem";

export function ExtensionRow({
  state,
  item,
  ...row
}: RowProps & {
  state: ExtensionsState;
  item: Extract<Item, { kind: "extension" }>;
}) {
  const { id, entry, copies } = item;
  const status = entry && entryStatus(entry, state);
  const installed = status?.installed ?? copies?.[0]?.version;
  const compatibility = installed ? installedCompatibility(id, state) : status?.compatibility;
  const update = !!status?.updateAvailable && !!status.compatibility?.compatible;
  const legacy = copies?.some((copy) => copy.folder === "/Revola/Extensions/");
  return (
    <CatalogRow
      {...row}
      artwork={<ExtensionIcon entry={entry} size={36} />}
      name={entry?.name ?? copies?.[0]?.name ?? id}
      version={
        update && !status.replacement
          ? `${installed} → ${entry?.version}`
          : (installed ?? entry?.version)
      }
      description={entry?.description ?? "Not in the catalog"}
      installed={!!installed}
      update={update}
      warning={
        compatibility?.compatible === false
          ? compatibility.summary
          : legacy
            ? "Legacy"
            : entry?.deprecated
              ? "Deprecated"
              : compatibility?.warning
      }
      operation={state.operations[id]}
    />
  );
}
