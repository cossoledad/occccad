import "./comparison-modes.css";

export type ComparisonMode = "更新前" | "更新后" | "整合对比";
export function ComparisonModes({
  value,
  change,
}: {
  value: ComparisonMode;
  change: (mode: ComparisonMode) => void;
}) {
  return (
    <div className="comparison-modes" role="group" aria-label="对比方式">
      {(["更新前", "更新后", "整合对比"] as const).map((mode) => (
        <button type="button" key={mode} aria-pressed={value === mode} onClick={() => change(mode)}>
          {mode}
        </button>
      ))}
    </div>
  );
}
