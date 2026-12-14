import type React from "react";
import informationIcon from "../../assets/information.svg";
import installIcon from "../../assets/install.svg";
import successIcon from "../../assets/success.svg";
import uninstallIcon from "../../assets/uninstall.svg";
import warningIcon from "../../assets/warning.svg";
import { useHeadingFocus } from "../../hooks/useHeadingFocus";
import { cn } from "../../lib/cn";

const InstallerScreenRoot: React.FC<React.ComponentProps<"section">> = ({
  className,
  ...props
}) => {
  return <section className={cn("relative mx-auto w-full text-center", className)} {...props} />;
};

interface TitleProps extends React.ComponentPropsWithoutRef<"h1"> {
  ready?: boolean;
}

function InstallerScreenTitle({ className, ready = true, ...props }: TitleProps) {
  const headingRef = useHeadingFocus(ready);
  return (
    <h1
      ref={headingRef}
      tabIndex={-1}
      className={cn(
        "text-[34px] leading-tight font-light tracking-[-0.035em] text-ink outline-none",
        className,
      )}
      {...props}
    />
  );
}

const InstallerScreenDescription: React.FC<React.ComponentProps<"p">> = ({
  className,
  ...props
}) => {
  return (
    <p
      className={cn(
        "mx-auto mt-3 max-w-112 text-[15px] leading-6 text-pretty text-body",
        className,
      )}
      {...props}
    />
  );
};

const InstallerScreenActions: React.FC<React.ComponentProps<"div">> = ({ className, ...props }) => {
  return (
    <div
      className={cn("mt-7 flex flex-wrap items-center justify-center gap-3", className)}
      {...props}
    />
  );
};

function InstallerScreenIcon({ uninstall = false }: { uninstall?: boolean }) {
  return (
    <img
      src={uninstall ? uninstallIcon : installIcon}
      alt=""
      draggable={false}
      width={112}
      height={112}
      className="mx-auto mb-5 size-[clamp(80px,15vh,112px)] drop-shadow-sm select-none"
    />
  );
}

const symbols = {
  information: informationIcon,
  success: successIcon,
  warning: warningIcon,
};

interface SymbolProps {
  kind: keyof typeof symbols;
  compact?: boolean;
}

function InstallerScreenSymbol({ kind, compact }: SymbolProps) {
  const size = kind === "warning" ? "h-21 w-23" : "size-20";

  return (
    <img
      src={symbols[kind]}
      alt=""
      draggable={false}
      className={cn(
        "object-contain drop-shadow-sm select-none",
        compact ? "mt-0.5 size-7 shrink-0" : ["mx-auto mb-5", size],
      )}
    />
  );
}

export const InstallerScreen = {
  Icon: InstallerScreenIcon,
  Symbol: InstallerScreenSymbol,
  Root: InstallerScreenRoot,
  Title: InstallerScreenTitle,
  Description: InstallerScreenDescription,
  Actions: InstallerScreenActions,
};
