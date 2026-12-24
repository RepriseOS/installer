import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import React from "react";
import { cn } from "../../lib/cn";
import {
  dismissOperation,
  installExtension,
  type Operation,
  removeExtension,
  setStartup,
} from "../../lib/extensions";
import { Button } from "../ui/Button";
import { CheckStatusIndicator } from "../ui/CheckList";

const verbs = {
  install: "Installing",
  update: "Updating",
  remove: "Removing",
  enable: "Enabling",
  disable: "Disabling",
} as const;

export function OperationProgress({ kind }: Pick<Operation, "kind">) {
  return (
    <span role="status" className="inline-flex shrink-0 items-center gap-1.5 text-xs text-body">
      <CheckStatusIndicator status="checking" />
      {verbs[kind]}
    </span>
  );
}

interface IOperationStatusProps {
  operation: Operation;
  expanded: boolean;
  onToggle: () => void;
  controls: string;
}

const OperationStatus: React.FC<IOperationStatusProps> = ({
  operation,
  expanded,
  onToggle,
  controls,
}) => {
  if (operation.status === "running") return <OperationProgress kind={operation.kind} />;
  return (
    <button
      type="button"
      aria-expanded={expanded}
      aria-controls={controls}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
      className="inline-flex shrink-0 items-center gap-1.5 rounded text-xs text-error hover:underline focus-visible:outline-2 focus-visible:outline-focus"
    >
      <CheckStatusIndicator status="failed" />
      <span role="status">Failed</span>
      <svg
        className={cn("size-3 shrink-0 transition-transform", expanded && "rotate-180")}
        viewBox="0 0 20 20"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="m6 8 4 4 4-4"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );
};

interface IOperationStepsProps {
  id: string;
  operationId: string;
  operation: Operation;
  expanded: boolean;
  className?: string;
}

const OperationSteps: React.FC<IOperationStepsProps> = ({
  id,
  operationId,
  operation,
  expanded,
  className,
}) => {
  const reducedMotion = useReducedMotion();
  return (
    <AnimatePresence initial={false}>
      {expanded && (
        <motion.div
          id={id}
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: reducedMotion ? 0 : 0.2 }}
          className={cn("overflow-hidden", className)}
        >
          <div className="installer-well rounded-lg px-3 py-2 text-left">
            <ul className="space-y-0.5">
              {operation.steps.map((step) => (
                <li
                  key={step.label}
                  className={cn(
                    "flex min-h-7 items-center gap-2.5 text-[12px]",
                    step.status === "pending" && "text-muted",
                    step.status === "failed" && "text-error",
                  )}
                >
                  <CheckStatusIndicator status={step.status} />
                  <span className="min-w-0 flex-1">{step.label}</span>
                  {step.detail && <span className="shrink-0 text-muted">{step.detail}</span>}
                </li>
              ))}
            </ul>
            {operation.error && (
              <p className="mt-1.5 text-[12px] leading-5 text-error">{operation.error}</p>
            )}
            <div className="mt-2 flex gap-2 pb-1">
              <Button.Root
                size="compact"
                className="h-8 text-[12px]"
                onClick={() =>
                  void (operation.kind === "enable" || operation.kind === "disable"
                    ? setStartup(operationId, operation.kind === "enable")
                    : operation.kind === "remove"
                      ? removeExtension(operationId)
                      : installExtension(operationId))
                }
              >
                <Button.Label>Try again</Button.Label>
              </Button.Root>
              <Button.Root
                size="compact"
                className="h-8 text-[12px]"
                onClick={() => dismissOperation(operationId)}
              >
                <Button.Label>OK</Button.Label>
              </Button.Root>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export function useExtensionOperation(
  id: string,
  operation: Operation | undefined,
  className: string,
) {
  const controls = React.useId();
  const [expanded, setExpanded] = React.useState(false);
  const status = operation?.status;
  React.useEffect(() => {
    setExpanded(status === "failed");
  }, [status]);

  return {
    indicator:
      operation && status !== "done" ? (
        <OperationStatus
          operation={operation}
          expanded={expanded}
          controls={controls}
          onToggle={() => setExpanded(!expanded)}
        />
      ) : null,
    steps:
      operation && status === "failed" ? (
        <OperationSteps
          id={controls}
          operationId={id}
          operation={operation}
          expanded={expanded}
          className={className}
        />
      ) : null,
  };
}
