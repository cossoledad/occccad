import type { ToolbarCatalogEntry, ToolbarCatalogItem } from "../../types";
import type { CadWorkbenchID } from "../../cad/command/workbench-catalog";
import type { CadCommandState } from "../../cad/command/command-registry";

export type CommandSection = string;
export type DiscoverableCommand = ToolbarCatalogItem & { toolbarName: string; state: CadCommandState };

// The catalog owns composition and order; the registry owns runtime availability.
export function contextualToolbars(catalog: readonly ToolbarCatalogEntry[], workbench: CadWorkbenchID): ToolbarCatalogEntry[] {
  return catalog.filter((toolbar) => toolbar.workbench === workbench)
    .map((toolbar) => ({ ...toolbar, items: [...toolbar.items].sort((a, b) => a.sortOrder - b.sortOrder) }))
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

export function commandSection(toolbar: ToolbarCatalogEntry): CommandSection {
  if (!toolbar.section) throw new Error(`Missing configured Tab section: ${toolbar.id}`);
  return toolbar.section;
}

export function searchCommands(toolbars: readonly ToolbarCatalogEntry[], query: string,
  stateOf: (id: string) => CadCommandState, current?: ReadonlySet<string>,
  tabs: readonly { id: string; name: string }[] = []): DiscoverableCommand[] {
  const phrase = query.trim().toLocaleLowerCase();
  const terms = phrase.split(/\s+/).filter(Boolean);
  const seen = new Set<string>();
  const names = new Map<string, Set<string>>();
  const labels = new Map(tabs.map((tab) => [tab.id, tab.name]));
  for (const group of toolbars) for (const item of group.items) {
    if (!names.has(item.name)) names.set(item.name, new Set());
    names.get(item.name)!.add(item.commandId);
  }
  const results = toolbars.flatMap((toolbar) => toolbar.items.flatMap((item) => {
    const state = stateOf(item.commandId);
    const tab = toolbar.tabIds?.map((id) => labels.get(id)).find(Boolean);
    const toolbarName = names.get(item.name)!.size > 1 && tab && toolbar.name !== tab
      ? tab + " · " + toolbar.name : toolbar.name;
    const text = `${item.name} ${toolbarName} ${item.helpText} ${item.commandId}`.toLocaleLowerCase();
    if (!state.visible || seen.has(item.commandId) || !terms.every((term) => text.includes(term))) return [];
    seen.add(item.commandId);
    return [{ ...item, toolbarName, state }];
  }));
  if (!phrase) return results;
  const rank = (item: DiscoverableCommand) => {
    const name = item.name.toLocaleLowerCase();
    if (name === phrase || item.commandId.toLocaleLowerCase() === phrase) return 0;
    if (name.startsWith(phrase)) return 1;
    return name.includes(phrase) ? 2 : 3;
  };
  return results.sort((a,b) => rank(a)-rank(b) || Number(b.state.enabled)-Number(a.state.enabled)
    || Number(!!current?.has(b.commandId))-Number(!!current?.has(a.commandId)));
}
