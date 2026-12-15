import { DEFAULT_CREATION_DEFAULTS, normalizeCreationDefaults, type CreationDefaults, type GlobalOptionsSnapshot } from "../features/preferences/global-options-model";
import { DEFAULT_SCENE_SETTINGS, normalizeSceneSettings, type SceneSettings } from "../cad/rendering/scene-settings";
import { DEFAULT_GRID_VISIBILITY, normalizeGridVisibility, type GridVisibility, DEFAULT_SOLID_DISPLAY, DEFAULT_REFERENCE_VISIBILITY, normalizeReferenceVisibility, normalizeSolidDisplaySettings, type ReferenceVisibility, type SolidDisplaySettings } from "../cad/rendering/display-settings";
import { normalizePanelPosition, type PanelPosition } from "../utils/panel-position";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { ALL_CAPTURE_SETTINGS, DEFAULT_CAPTURE_SETTINGS, POINT_CAPTURE_SETTINGS, normalizeCaptureSettings, type CaptureSettings,
  type SelectionCaptureKind, type SketchSnapCaptureKind } from "../cad/interaction/capture-settings";
import type { NavigationProfileID } from "../cad/navigation/navigation-profile";
import { migrateTreeVisibilityOverrides, type TreeVisibilityOverrides } from "../cad/interaction/tree-visibility";
import { DEFAULT_VISUAL_PRECISION, normalizeVisualPrecision, type VisualPrecision } from "../cad/visual/visual-precision";

export type ToolbarOrientation = "horizontal" | "vertical";
export type ToolbarLayout = { x?: number; y?: number; orientation: ToolbarOrientation };
export type DisplayLengthUnit = "mm" | "cm" | "m" | "in";

export const DEFAULT_STRUCTURE_TREE_WIDTH = 330;
export const MIN_STRUCTURE_TREE_WIDTH = 220;
export const MAX_STRUCTURE_TREE_WIDTH = 640;

type UIPreferences = {
  sceneSettings:SceneSettings;
  creationDefaults:CreationDefaults;
  applyGlobalOptions:(options:GlobalOptionsSnapshot)=>void;
  sketchLabelPositions: Record<string, {x:number;y:number;anchor?:{x:number;y:number}}>;
  setSketchLabelPosition: (documentId:string, sketchId:string, constraintId:string, position:{x:number;y:number},anchor?:{x:number;y:number}) => void;
  showAllSketchConstraints: boolean;
  setShowAllSketchConstraints: (value: boolean) => void;
  gridVisibility: GridVisibility;
  setGridVisibility: (value: GridVisibility) => void;
  referenceVisibility: ReferenceVisibility;
  solidDisplay: SolidDisplaySettings;
  visualPrecision: VisualPrecision;
  setReferenceVisibility: (value: ReferenceVisibility) => void;
  setSolidDisplay: (value: SolidDisplaySettings) => void;
  inspectorOpen: boolean;
  commandDialogPositions: Record<string, PanelPosition>;
  setCommandDialogPosition: (id: string, position: PanelPosition) => void;
  toolbarLayouts: Record<string, ToolbarLayout>;
  treeVisibilityOverrides: TreeVisibilityOverrides;
  structureTreeWidth: number;
  drawingCrosshair: number;
  navigationProfile: NavigationProfileID;
  catiaRotationSphereVisible: boolean;
  setCatiaRotationSphereVisible: (visible: boolean) => void;
  captureSettings: CaptureSettings;
  displayLengthUnit: DisplayLengthUnit;
  documentLengthUnits: Record<string, DisplayLengthUnit>;
  setInspectorOpen: (open: boolean) => void;
  setToolbarLayout: (id: string, layout: ToolbarLayout) => void;
  setTreeVisibility: (key: string, visible: boolean) => void;
  setStructureTreeWidth: (width: number) => void;
  setNavigationProfile: (profile: NavigationProfileID) => void;
  setCaptureEnabled: (enabled: boolean) => void;
  toggleSelectionCapture: (kind: SelectionCaptureKind) => void;
  toggleSketchSnap: (kind: SketchSnapCaptureKind) => void;
  captureAll: () => void;
  capturePointsOnly: () => void;
  setDisplayLengthUnit: (unit: DisplayLengthUnit) => void;
  setDocumentLengthUnit: (documentID: string, unit?: DisplayLengthUnit) => void;
};

export function normalizeDisplayLengthUnit(value: unknown): DisplayLengthUnit {
  return value === "cm" || value === "m" || value === "in" ? value : "mm";
}

export function clampStructureTreeWidth(value: unknown): number {
  const width = typeof value === "number" && Number.isFinite(value) ? value : DEFAULT_STRUCTURE_TREE_WIDTH;
  return Math.round(Math.max(MIN_STRUCTURE_TREE_WIDTH, Math.min(MAX_STRUCTURE_TREE_WIDTH, width)));
}

export function effectiveLengthUnit(globalUnit: DisplayLengthUnit,
  documentUnits: Record<string, DisplayLengthUnit>, documentID?: string): DisplayLengthUnit {
  return documentID ? documentUnits[documentID] ?? globalUnit : globalUnit;
}

export function displayLengthToMillimeters(value: number, unit: DisplayLengthUnit): number {
  return value * ({ mm: 1, cm: 10, m: 1000, in: 25.4 }[unit]);
}

export function millimetersToDisplayLength(value: number, unit: DisplayLengthUnit): number {
  return value / ({ mm: 1, cm: 10, m: 1000, in: 25.4 }[unit]);
}

export function normalizeToolbarLayout(value: unknown, fallback: ToolbarOrientation): ToolbarLayout {
  if (!value || typeof value !== "object") return { orientation: fallback };
  const candidate = value as Partial<ToolbarLayout>;
  const orientation = candidate.orientation === "vertical" || candidate.orientation === "horizontal"
    ? candidate.orientation : fallback;
  const x = Number.isFinite(candidate.x) ? candidate.x : undefined;
  const y = Number.isFinite(candidate.y) ? candidate.y : undefined;
  return { orientation, ...(x === undefined ? {} : { x }), ...(y === undefined ? {} : { y }) };
}

export function sketchLabelPositionKey(documentId:string, sketchId:string, constraintId:string):string {
  return JSON.stringify([documentId,sketchId,constraintId]);
}

export function migrateUIPreferences(persisted:unknown,version:number) {
    const value = (persisted && typeof persisted === "object" ? persisted : {}) as Partial<UIPreferences> & { hiddenTreeKeys?: string[]; renderMode?: string };
    const documentLengthUnits = Object.fromEntries(Object.entries(value.documentLengthUnits ?? {})
      .map(([id, unit]) => [id, normalizeDisplayLengthUnit(unit)]));
    const commandDialogPositions = Object.fromEntries(Object.entries(value.commandDialogPositions ?? {})
      .flatMap(([id, position]) => { const normalized = normalizePanelPosition(position); return normalized ? [[id, normalized]] : []; }));
    const sceneSettings=normalizeSceneSettings(value.sceneSettings),creationDefaults=normalizeCreationDefaults(value.creationDefaults);
    // Upgrade only the exact former recipes. User-defined viewing values and
    // object appearances in immutable documents are not preference defaults.
    if(version<14){
      const old=value.creationDefaults?.solid;
      if(old?.color?.toLowerCase()==="#98a8b8"&&old.roughness===.5&&old.metalness===.04)
        creationDefaults.solid={...DEFAULT_CREATION_DEFAULTS.solid};
      if(sceneSettings.lighting==="ENGINEERING"&&sceneSettings.brightness===1&&sceneSettings.ambient===1&&sceneSettings.fill===1&&sceneSettings.reflection===1&&sceneSettings.azimuth===-126.87&&sceneSettings.elevation===54.46){
        sceneSettings.azimuth=DEFAULT_SCENE_SETTINGS.azimuth;sceneSettings.elevation=DEFAULT_SCENE_SETTINGS.elevation;
      }
    }
    const gridVisibility = normalizeGridVisibility(value.gridVisibility);
    const captureSettings = normalizeCaptureSettings(value.captureSettings);
    if (version < 18 && captureSettings.sketch.includes("CURVE") && !captureSettings.sketch.includes("AXIS")) {
      captureSettings.sketch.push("AXIS");
    }
    // Older installs persisted every then-available snap, with AXIS appended
    // last by v18. Match that order only, not a modern explicit opt-out.
    if (version < 19) {
      const legacy=["GRID","ORIGIN","POINT","ENDPOINT","CENTER","MIDPOINT","CURVE","AXIS"];
      if (captureSettings.sketch.length===legacy.length && legacy.every((kind,i)=>kind===captureSettings.sketch[i]))
        captureSettings.sketch.push("INTERSECTION");
    }
    // v16 stored defaults even when the user never visited the sketch settings.
    // Preserve custom snap filters and the independently configured scene grid.
    if (version < 17) {
      gridVisibility.sketch = DEFAULT_GRID_VISIBILITY.sketch;
      if (ALL_CAPTURE_SETTINGS.sketch.every(kind => captureSettings.sketch.includes(kind))) {
        captureSettings.sketch = [...DEFAULT_CAPTURE_SETTINGS.sketch];
      }
    }
    return { ...value, sceneSettings,creationDefaults, showAllSketchConstraints: version < 17 || value.showAllSketchConstraints !== false, sketchLabelPositions: version>=13?(value.sketchLabelPositions??{}):{}, gridVisibility, referenceVisibility: normalizeReferenceVisibility(value.referenceVisibility), solidDisplay: normalizeSolidDisplaySettings(value.solidDisplay ?? value.renderMode), commandDialogPositions, treeVisibilityOverrides: migrateTreeVisibilityOverrides(value),
      structureTreeWidth: clampStructureTreeWidth(value.structureTreeWidth),
      drawingCrosshair:typeof value.drawingCrosshair==="number"?Math.min(100,Math.max(1,value.drawingCrosshair)):5,
      navigationProfile: value.navigationProfile === "catia" || value.navigationProfile === "solidworks" ? value.navigationProfile : "default",
      catiaRotationSphereVisible: value.catiaRotationSphereVisible === true,
      captureSettings,
      visualPrecision: normalizeVisualPrecision(value.visualPrecision),
      displayLengthUnit: normalizeDisplayLengthUnit(value.displayLengthUnit), documentLengthUnits } as UIPreferences;
}

export const useUIPreferences = create<UIPreferences>()(persist((set) => ({
  sceneSettings:{...DEFAULT_SCENE_SETTINGS},
  creationDefaults:structuredClone(DEFAULT_CREATION_DEFAULTS),
  applyGlobalOptions:value=>set({...value,sceneSettings:normalizeSceneSettings(value.sceneSettings),creationDefaults:normalizeCreationDefaults(value.creationDefaults),
    solidDisplay:normalizeSolidDisplaySettings(value.solidDisplay),referenceVisibility:normalizeReferenceVisibility(value.referenceVisibility),
    gridVisibility:normalizeGridVisibility(value.gridVisibility),captureSettings:normalizeCaptureSettings(value.captureSettings),visualPrecision:normalizeVisualPrecision(value.visualPrecision),displayLengthUnit:normalizeDisplayLengthUnit(value.displayLengthUnit)}),
  sketchLabelPositions: {},
  showAllSketchConstraints: true,
  setShowAllSketchConstraints: value => set({showAllSketchConstraints:value}),
  setSketchLabelPosition: (documentId,sketchId,constraintId,position,anchor) => {
    if(!documentId||!sketchId||!constraintId||!Number.isFinite(position.x)||!Number.isFinite(position.y))return;
    set(state=>({sketchLabelPositions:{...state.sketchLabelPositions,[sketchLabelPositionKey(documentId,sketchId,constraintId)]:{...position,...(anchor?{anchor}:{} )}}}));
  },
  gridVisibility: {...DEFAULT_GRID_VISIBILITY},
  setGridVisibility: value => set({gridVisibility:normalizeGridVisibility(value)}),
  referenceVisibility: { ...DEFAULT_REFERENCE_VISIBILITY },
  solidDisplay: { ...DEFAULT_SOLID_DISPLAY },
  visualPrecision: DEFAULT_VISUAL_PRECISION,
  setReferenceVisibility: (value) => set({ referenceVisibility: normalizeReferenceVisibility(value) }),
  setSolidDisplay: (value) => set({ solidDisplay: normalizeSolidDisplaySettings(value) }),
  inspectorOpen: false,
  toolbarLayouts: {},
  commandDialogPositions: {},
  setCommandDialogPosition: (id, position) => set((state) => ({
    commandDialogPositions: { ...state.commandDialogPositions, [id]: normalizePanelPosition(position) ?? { x: 360, y: 144 } },
  })),
  treeVisibilityOverrides: {},
  structureTreeWidth: DEFAULT_STRUCTURE_TREE_WIDTH,
  drawingCrosshair: 5,
  navigationProfile: "default",
  catiaRotationSphereVisible: false,
  setCatiaRotationSphereVisible: (catiaRotationSphereVisible) => set({ catiaRotationSphereVisible }),
  captureSettings: { ...DEFAULT_CAPTURE_SETTINGS, selection: [...DEFAULT_CAPTURE_SETTINGS.selection], sketch: [...DEFAULT_CAPTURE_SETTINGS.sketch] },
  displayLengthUnit: "mm",
  documentLengthUnits: {},
  setInspectorOpen: (inspectorOpen) => set({ inspectorOpen }),
  setToolbarLayout: (id, layout) => set((state) => ({
    toolbarLayouts: { ...state.toolbarLayouts, [id]: normalizeToolbarLayout(layout, "horizontal") },
  })),
  setTreeVisibility: (key, visible) => set((state) => ({
    treeVisibilityOverrides: { ...state.treeVisibilityOverrides, [key]: visible },
  })),
  setStructureTreeWidth: (structureTreeWidth) => set({ structureTreeWidth: clampStructureTreeWidth(structureTreeWidth) }),
  setNavigationProfile: (navigationProfile) => set({ navigationProfile }),
  setCaptureEnabled: (enabled) => set((state) => ({ captureSettings: { ...state.captureSettings, enabled } })),
  toggleSelectionCapture: (kind) => set((state) => ({ captureSettings: { ...state.captureSettings,
    selection: state.captureSettings.selection.includes(kind)
      ? state.captureSettings.selection.filter((item) => item !== kind) : [...state.captureSettings.selection, kind] } })),
  toggleSketchSnap: (kind) => set((state) => ({ captureSettings: { ...state.captureSettings,
    sketch: state.captureSettings.sketch.includes(kind)
      ? state.captureSettings.sketch.filter((item) => item !== kind) : [...state.captureSettings.sketch, kind] } })),
  captureAll: () => set({ captureSettings: structuredClone(ALL_CAPTURE_SETTINGS) }),
  capturePointsOnly: () => set({ captureSettings: structuredClone(POINT_CAPTURE_SETTINGS) }),
  setDisplayLengthUnit: (displayLengthUnit) => set({ displayLengthUnit }),
  setDocumentLengthUnit: (documentID, unit) => set((state) => {
    const documentLengthUnits = { ...state.documentLengthUnits };
    if (unit) documentLengthUnits[documentID] = unit; else delete documentLengthUnits[documentID];
    return { documentLengthUnits };
  }),
}), {
  name: "occccad.ui-preferences.v1",
  version: 19,
  migrate: migrateUIPreferences,
  partialize: (state) => ({ sceneSettings:state.sceneSettings,creationDefaults:state.creationDefaults, sketchLabelPositions:state.sketchLabelPositions, gridVisibility:state.gridVisibility, referenceVisibility: state.referenceVisibility, solidDisplay: state.solidDisplay, commandDialogPositions: state.commandDialogPositions, inspectorOpen: state.inspectorOpen, toolbarLayouts: state.toolbarLayouts,
    treeVisibilityOverrides: state.treeVisibilityOverrides, structureTreeWidth: state.structureTreeWidth,
    drawingCrosshair:state.drawingCrosshair, navigationProfile: state.navigationProfile, catiaRotationSphereVisible: state.catiaRotationSphereVisible, captureSettings: state.captureSettings,
    displayLengthUnit: state.displayLengthUnit, documentLengthUnits: state.documentLengthUnits, visualPrecision: state.visualPrecision,
    showAllSketchConstraints: state.showAllSketchConstraints }),
}));
