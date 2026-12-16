import { createElement, useEffect, useMemo, useState, type FocusEventHandler } from "react";
import { engineeringProblem, useOperationFailureNotification } from "../../cad/command/operation-feedback";
import { CommandInputError } from "../../cad/command/operation-failure";

/** Server failures share the operation outlet. Draft validation stays local
 * and becomes visible on blur or confirmation, never on each keystroke. */
export function useFeatureDialogFeedback(
  failure: unknown,
  scope: string,
  validation?: unknown,
  repair?: { name: string }[],
  retry?: () => void,
) {
  const local = (value: unknown) => (typeof value === "string" ? new CommandInputError(value) : value);
  const reportedFailure = useMemo(() => local(failure), [failure]);
  const reportedValidation = useMemo(() => local(validation), [validation]);
  const key = validation ? engineeringProblem(reportedValidation) : undefined;
  const names = repair?.map((item) => item.name || "引用特征");
  const warning = !names?.length
    ? undefined
    : names.length <= 3
      ? "下游需要修复 · " + names.join("、")
      : createElement(
          "details",
          null,
          createElement("summary", null, names.length + " 个下游特征需要修复"),
          names.join("、"),
        );
  const [reported, setReported] = useState<string>();
  useEffect(() => {
    if (!key) setReported(undefined);
  }, [key]);
  useOperationFailureNotification(
    reportedFailure,
    scope,
    reportedFailure && retry ? { retry, retryLabel: "重试" } : undefined,
  );
  const reportValidation = () => {
    if (key) setReported(key);
  };
  const onBlurCapture: FocusEventHandler<HTMLElement> = (event) => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)
      reportValidation();
  };
  return {
    onBlurCapture,
    reportValidation,
    localMessage: reportedFailure ? undefined : ((reported === key ? key : undefined) ?? warning),
  };
}
