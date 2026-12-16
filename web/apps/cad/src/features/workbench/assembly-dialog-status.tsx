import { Button, Spin } from "antd";

/** The commit action names definition-only saves. Field errors stay with their picks. */
export function AssemblyDialogStatus({
  pending,
  error,
  warning,
  onRetry,
}: {
  pending?: boolean;
  error?: string;
  warning?: string;
  onRetry?: () => void;
}) {
  if (!pending && !error && !warning) return null;
  return (
    <div className={`assembly-dialog-status${error ? " has-error" : ""}`} aria-live="polite">
      <div role={error ? "alert" : "status"}>
        {error ??
          (pending ? (
            <>
              <Spin size="small" /> 正在预览…
            </>
          ) : (
            warning
          ))}
      </div>
      {error && onRetry && (
        <Button size="small" onClick={onRetry}>
          重试
        </Button>
      )}
    </div>
  );
}
