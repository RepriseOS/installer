import { Select } from "@base-ui/react/select";
import { categoryLabels, categoryOf } from "../../lib/catalog";
import { cn } from "../../lib/cn";
import { type ExtensionsState, operationRunning } from "../../lib/extensions";
import type { Filters } from "../../lib/marketplace";
import { Button } from "../ui/Button";

interface ToolbarProps {
  state: ExtensionsState;
  filters: Filters;
  change: (patch: Partial<Filters>) => void;
}

export function ExtensionsToolbar({
  state,
  filters,
  change,
  updateCount,
  onBack,
}: ToolbarProps & { updateCount: number; onBack: () => void }) {
  return (
    <div className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-4 border-b border-line bg-toolbar px-[17px] py-2.5 text-[13px] leading-4 select-none">
      <Button.Root
        size="compact"
        className="justify-self-start px-2.5"
        disabled={operationRunning(state)}
        onClick={onBack}
      >
        <svg width="10" height="14" viewBox="0 0 10 14" fill="none" aria-hidden="true">
          <path
            d="M8 1.5 2.5 7 8 12.5"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        Home
      </Button.Root>
      <nav
        aria-label="Apps & Extensions"
        className="flex divide-x divide-line rounded-md border border-line shadow-sm"
      >
        {(["browse", "installed", "updates"] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            aria-pressed={tab === filters.tab}
            className={cn(
              "cursor-pointer px-[17px] py-1 capitalize first:rounded-l-md last:rounded-r-md hover:brightness-105 focus-visible:outline-focus",
              tab === filters.tab ? "glass-button-primary text-on-accent" : "glass-button-neutral",
            )}
            onClick={() => change({ tab })}
          >
            {tab}
            {tab === "updates" && updateCount > 0 && ` (${updateCount})`}
          </button>
        ))}
      </nav>
      <label className="flex h-[26px] w-full max-w-43 items-center gap-1.5 justify-self-end rounded-md border border-line bg-panel px-2 text-muted shadow-inner motion-safe:transition-colors focus-within:border-muted">
        <svg
          className="size-4 shrink-0"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          viewBox="0 0 20 20"
          aria-hidden="true"
        >
          <circle cx="8" cy="8" r="5.5" />
          <path d="m12 12 5 5" />
        </svg>
        <input
          type="search"
          value={filters.query}
          onChange={(event) => change({ query: event.target.value })}
          aria-label="Search this section"
          placeholder="Search"
          className="min-w-0 flex-1 text-ink outline-none placeholder:text-muted"
        />
      </label>
    </div>
  );
}

const sections = [
  ["extension", "Extensions", "M3 4h6a3 3 0 1 1 6 0h5v6a3 3 0 1 1 0 6v5H3v-6a3 3 0 1 0 0-6z"],
  ["app", "Apps", "M4 7h16l1 14H3L4 7z M8 9V6a4 4 0 0 1 8 0v3"],
  [
    "game",
    "Games",
    "M8 6h8c4 0 5 5 6 11 0 3-3 3-5 0l-2-2H9l-2 2c-2 3-5 3-5 0C3 11 4 6 8 6Z M6 11h4m-2-2v4m7-1h.1m2-2h.1",
  ],
] as const;

export function LibraryFilters({ state, filters, change }: ToolbarProps) {
  const categories = [
    ...new Set(
      state.catalog.entries
        .map((entry) => categoryOf(entry.category))
        .filter((value) => value !== "library"),
    ),
  ].sort();
  const options = [
    { value: "all" as const, label: "All categories" },
    ...categories.map((value) => ({ value, label: categoryLabels[value] })),
  ];
  return (
    <>
      <nav aria-label="Library" className="flex flex-col gap-0.5 select-none">
        <h2 className="sidebar-heading">Library</h2>
        {sections.map(([section, name, path]) => (
          <button
            type="button"
            key={section}
            aria-pressed={filters.section === section}
            className={cn(
              "flex cursor-pointer items-center gap-2.5 rounded-md px-3 py-2 text-sm focus-visible:outline-focus",
              section === filters.section ? "bg-ink/10 font-medium text-ink" : "hover:bg-ink/5",
            )}
            onClick={() => change({ section })}
          >
            <svg
              width="17"
              height="17"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinejoin="round"
              strokeLinecap="round"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path d={path} />
            </svg>
            {name}
          </button>
        ))}
      </nav>
      {filters.tab === "browse" && (
        <div className="mx-2 mt-4 space-y-3 border-t border-line pt-4 text-xs text-body select-none">
          {filters.section === "extension" && categories.length > 1 && (
            <Select.Root<Filters["category"]>
              items={options}
              value={filters.category}
              onValueChange={(category) => {
                if (category) change({ category });
              }}
            >
              <Select.Label className="mb-1.5 block">Category</Select.Label>
              <Select.Trigger className="glass-button glass-button-neutral flex h-[26px] w-full items-center justify-between rounded-[5px] border border-line pl-2 text-[13px] text-ink focus-visible:outline-focus">
                <Select.Value />
                <Select.Icon className="grid h-full w-5 place-items-center border-l border-line">
                  <svg
                    width="10"
                    height="14"
                    viewBox="0 0 10 14"
                    stroke="currentColor"
                    fill="none"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M2 5l3-3 3 3M2 9l3 3 3-3" />
                  </svg>
                </Select.Icon>
              </Select.Trigger>
              <Select.Portal>
                <Select.Positioner className="z-50" sideOffset={4} align="start">
                  <Select.Popup className="w-[var(--anchor-width)] rounded-md border border-line bg-panel p-1 text-[13px] text-ink shadow-lg outline-none select-none">
                    <Select.List className="max-h-[var(--available-height)] overflow-y-auto">
                      {options.map(({ value, label }) => (
                        <Select.Item
                          key={value}
                          value={value}
                          className="relative cursor-default rounded-sm py-1 pr-1 pl-5 outline-none data-highlighted:bg-accent data-highlighted:text-on-accent"
                        >
                          <Select.ItemIndicator className="absolute left-1">✓</Select.ItemIndicator>
                          <Select.ItemText>{label}</Select.ItemText>
                        </Select.Item>
                      ))}
                    </Select.List>
                  </Select.Popup>
                </Select.Positioner>
              </Select.Portal>
            </Select.Root>
          )}
          <label className="flex cursor-pointer items-center gap-2 select-none">
            <input
              type="checkbox"
              className="installer-checkbox"
              checked={filters.compatibleOnly}
              onChange={(event) => change({ compatibleOnly: event.target.checked })}
            />
            Compatible only
          </label>
        </div>
      )}
    </>
  );
}
