import { type ComponentProps, type ReactNode, useId } from "react";
import type { Operation } from "../../lib/extensions";
import { OperationProgress } from "./OperationStatus";
import { ScreenshotCarousel } from "./ScreenshotCarousel";

export interface RowProps {
  selected: boolean;
  tabIndex: number;
  onOpen: (button: HTMLButtonElement) => void;
}

interface CatalogRowProps extends RowProps {
  artwork: ReactNode;
  name: string;
  description: string;
  version?: string;
  operation?: Operation;
  warning?: string;
  installed?: boolean;
  update?: boolean;
}

export function CatalogRow({
  selected,
  tabIndex,
  onOpen,
  artwork,
  name,
  description,
  version,
  operation,
  warning,
  installed,
  update,
}: CatalogRowProps) {
  return (
    <button
      type="button"
      className="catalog-row"
      tabIndex={tabIndex}
      aria-current={selected || undefined}
      onClick={(event) => onOpen(event.currentTarget)}
      onKeyDown={(event) => {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        event.preventDefault();
        const row = event.currentTarget.closest("li");
        const sibling =
          event.key === "ArrowDown" ? row?.nextElementSibling : row?.previousElementSibling;
        const next = sibling?.querySelector<HTMLButtonElement>(".catalog-row");
        if (!next) return;
        next.focus({ preventScroll: true });
        next.scrollIntoView({ block: "nearest" });
        if (matchMedia("(min-width: 1100px)").matches) next.click();
      }}
    >
      {artwork}
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="truncate text-sm font-semibold">{name}</span>
          {version && <span className="shrink-0 text-[11px] text-body">{version}</span>}
        </span>
        <span className="mt-0.5 block truncate text-xs leading-4 text-body">{description}</span>
      </span>
      {operation?.status === "running" ? (
        <OperationProgress kind={operation.kind} />
      ) : operation?.status === "failed" ? (
        <span className="text-error">Failed</span>
      ) : update ? (
        <span className="text-focus">Update</span>
      ) : warning ? (
        <span className="max-w-28 truncate text-warning" title={warning}>
          {warning}
        </span>
      ) : installed ? (
        <span className="text-ok">Installed</span>
      ) : null}
    </button>
  );
}

interface CatalogDetailsProps {
  artwork: ReactNode;
  title: ReactNode;
  metadata: ReactNode;
  actions: ReactNode;
  screenshots?: ComponentProps<typeof ScreenshotCarousel>["screenshots"];
  children: ReactNode;
  links?: ReactNode;
}

export function CatalogDetails({
  artwork,
  title,
  metadata,
  actions,
  screenshots = [],
  children,
  links,
}: CatalogDetailsProps) {
  const titleId = useId();
  return (
    <article className="flex min-h-0 flex-1 flex-col text-left" aria-labelledby={titleId}>
      <div className="detail-heading">
        {artwork}
        <div className="min-w-0 flex-1">
          <h2
            id={titleId}
            className="flex flex-wrap items-center gap-2 text-[22px] leading-tight font-medium tracking-tight"
          >
            {title}
          </h2>
          {metadata}
        </div>
        {actions}
      </div>
      <div className="detail-content">
        <ScreenshotCarousel screenshots={screenshots} />
        <div className="min-w-0">{children}</div>
      </div>
      {links && <div className="detail-links">{links}</div>}
    </article>
  );
}
