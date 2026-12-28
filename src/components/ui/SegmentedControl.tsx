import { useId } from "react";
import { cn } from "../../lib/cn";

interface SegmentedControlProps<T extends string> {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
  className?: string;
}

export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled,
  className,
}: SegmentedControlProps<T>) {
  const name = useId();
  return (
    <fieldset
      className={cn("flex rounded-[5px] text-ink disabled:opacity-50", className)}
      disabled={disabled}
    >
      <legend className="sr-only">{label}</legend>
      {options.map((option) => (
        <label
          key={option.value}
          className="relative -ml-px flex flex-1 first-of-type:ml-0 first-of-type:rounded-l-[5px] last:rounded-r-[5px] has-checked:z-10 has-focus-visible:z-20"
        >
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={value === option.value}
            onChange={() => onChange(option.value)}
            className="peer sr-only"
          />
          <span
            className={cn(
              "glass-button flex w-full items-center justify-center rounded-[inherit] border px-2 whitespace-nowrap peer-focus-visible:ring-2 peer-focus-visible:ring-focus peer-focus-visible:ring-offset-1 peer-disabled:cursor-default",
              value === option.value
                ? "glass-button-primary border-accent text-on-accent"
                : "glass-button-neutral border-line",
            )}
          >
            {option.label}
          </span>
        </label>
      ))}
    </fieldset>
  );
}
