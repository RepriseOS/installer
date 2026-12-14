import { type ComponentProps, type ReactNode, useId } from "react";
import { ScreenshotCarousel } from "./ScreenshotCarousel";

interface CatalogTitleProps {
  children: ReactNode;
  onOpen?: (origin: DOMRect) => void;
}

export function CatalogTitle({ children, onOpen }: CatalogTitleProps) {
  if (!onOpen) return <strong className="text-sm">{children}</strong>;

  return (
    <button
      type="button"
      className="catalog-title"
      onClick={({ currentTarget }) => {
        const row = currentTarget.closest("li") ?? currentTarget;
        onOpen(row.getBoundingClientRect());
      }}
    >
      {children}
    </button>
  );
}

interface CatalogDetailsProps {
  artwork: ReactNode;
  title: ReactNode;
  metadata: ReactNode;
  actions: ReactNode;
  screenshots: ComponentProps<typeof ScreenshotCarousel>["screenshots"];
  children: ReactNode;
  links: ReactNode;
}

export function CatalogDetails({
  artwork,
  title,
  metadata,
  actions,
  screenshots,
  children,
  links,
}: CatalogDetailsProps) {
  const titleId = useId();

  return (
    <article className="flex h-full flex-col text-left" aria-labelledby={titleId}>
      <div className="detail-heading">
        {artwork}
        <div className="min-w-0 flex-1">
          <h2
            id={titleId}
            className="flex flex-wrap items-center gap-3 text-[28px] leading-tight font-medium tracking-tight"
          >
            {title}
          </h2>
          {metadata}
        </div>
        {actions}
      </div>
      <div className="detail-content">
        <ScreenshotCarousel screenshots={screenshots} />
        <div className={screenshots.length ? "min-w-0" : "col-span-full"}>{children}</div>
      </div>
      <div className="detail-links">{links}</div>
    </article>
  );
}
