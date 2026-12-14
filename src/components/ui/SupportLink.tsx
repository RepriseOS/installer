import { ExternalLink } from "./ExternalLink";

export function SupportLink() {
  return (
    <ExternalLink
      href="https://ko-fi.com/lgreitis"
      className="group inline-flex items-center gap-1.5 whitespace-nowrap no-underline"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
        className="size-3.5 group-hover:text-error group-focus-visible:text-error motion-safe:transition-colors"
      >
        <path d="M8 14 2.4 8.5C-1 5 3.6.1 7 3.5l1 1 1-1C12.4.1 17 5 13.6 8.5Z" />
      </svg>
      Support on Ko-fi
    </ExternalLink>
  );
}
