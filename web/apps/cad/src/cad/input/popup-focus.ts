// Portalled controls handle Escape before either the command or the viewport.
export function popupOwnsEscape(): boolean {
  return !!document.querySelector?.(
    ".ant-dropdown:not(.ant-dropdown-hidden), .ant-select-dropdown:not(.ant-select-dropdown-hidden), .ant-popover:not(.ant-popover-hidden)",
  );
}
