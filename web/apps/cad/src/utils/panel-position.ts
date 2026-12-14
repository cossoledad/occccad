export type PanelPosition = { x: number; y: number };
export function normalizePanelPosition(value: unknown): PanelPosition | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { x, y } = value as Partial<PanelPosition>;
  return typeof x === "number" && Number.isFinite(x) && typeof y === "number" && Number.isFinite(y) ? { x, y } : undefined;
}
export function clampPanelPosition(position: PanelPosition, panel: { width: number; height: number },
  container: { width: number; height: number }): PanelPosition {
  return {
    x: Math.max(16, Math.min(position.x, container.width - panel.width - 16)),
    y: Math.max(16, Math.min(position.y, container.height - panel.height - 16)),
  };
}

export function initialCommandPanelPosition(
  panel: { width: number; height: number }, host: { width: number; height: number },
  viewport: { left: number; top: number; width: number; height: number }, large = false,
): PanelPosition {
  // Bias the panel to the left of the working centre. Keep the central
  // picking area clear for smaller tools and the ribbon accessible.
  const centre = viewport.left + viewport.width / 2;
  const x = large
    ? centre - panel.width / 2 - Math.min(80, viewport.width * 0.06)
    : Math.min(centre - panel.width - 24, viewport.left + viewport.width * 0.32 - panel.width / 2);
  return clampPanelPosition({ x: Math.max(Math.min(viewport.left + 16, centre - panel.width / 2 - 16), x), y: viewport.top + 16 }, panel, host);
}
