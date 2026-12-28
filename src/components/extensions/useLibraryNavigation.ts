import React from "react";
import type { Filters } from "../../lib/marketplace";

const pageSize = 16;

function viewKey(filters: Filters) {
  return filters.tab === "browse" ? filters.section : filters.tab;
}

interface Position {
  top: number;
  query: string;
  limit: number;
}

export function useLibraryNavigation() {
  const list = React.useRef<HTMLDivElement>(null);
  const positions = React.useRef(new Map<string, Position>());
  const [filters, setFilters] = React.useState<Filters>({
    tab: "browse",
    section: "extension",
    query: "",
    category: "all",
    compatibleOnly: false,
  });
  const [limit, setLimit] = React.useState(pageSize);
  const [selection, select] = React.useState<{ key: string; links: string[] } | null>(null);
  const view = viewKey(filters);

  React.useLayoutEffect(() => {
    list.current?.scrollTo(0, positions.current.get(view)?.top ?? 0);
  }, [view]);

  function change(patch: Partial<Filters>) {
    const next = { ...filters, ...patch };
    const destination = viewKey(next);
    if (view !== destination) {
      positions.current.set(view, {
        top: list.current?.scrollTop ?? 0,
        query: filters.query,
        limit,
      });
      const saved = positions.current.get(destination);
      next.query = saved?.query ?? "";
      setLimit(saved?.limit ?? pageSize);
    } else {
      if (patch.tab || patch.section) {
        select(null);
        return;
      }
      setLimit(pageSize);
      list.current?.scrollTo(0, 0);
    }
    setFilters(next);
    select(null);
  }

  return { list, filters, change, limit, setLimit, selection, select };
}

export function useInfiniteList(
  list: React.RefObject<HTMLDivElement | null>,
  limit: number,
  setLimit: (limit: number) => void,
  hasMore: boolean,
) {
  const end = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const marker = end.current;
    if (!hasMore || !marker) return;
    if (typeof IntersectionObserver === "undefined") {
      setLimit(Infinity);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        setLimit(limit + pageSize);
      },
      { root: list.current, rootMargin: "0px 0px 320px" },
    );
    observer.observe(marker);
    return () => observer.disconnect();
  }, [limit, hasMore, setLimit, list]);

  return end;
}
