import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(new URL("../../../package.json", import.meta.url));
const { createServer } = await import(require.resolve("vite"));
const server = await createServer({ appType: "custom", logLevel: "silent", server: { middlewareMode: true } });

try {
  const { clampStructureTreeWidth, displayLengthToMillimeters, effectiveLengthUnit, millimetersToDisplayLength,
    normalizeDisplayLengthUnit, normalizeToolbarLayout } = await server.ssrLoadModule("/src/state/ui-preferences.ts");
  const {normalizeGridVisibility}=await server.ssrLoadModule("/src/cad/rendering/display-settings.ts");
  assert.deepEqual(normalizeGridVisibility(undefined),{scene:true,sketch:false});
  assert.deepEqual(normalizeGridVisibility({scene:false,sketch:true}),{scene:false,sketch:true});
  const { useUIPreferences, migrateUIPreferences } = await server.ssrLoadModule("/src/state/ui-preferences.ts");
  const { ALL_CAPTURE_SETTINGS } = await server.ssrLoadModule("/src/cad/interaction/capture-settings.ts");
  const defaults = useUIPreferences.getState();
  assert.equal(defaults.showAllSketchConstraints,true);
  assert.equal(defaults.gridVisibility.sketch,false);
  assert.deepEqual(defaults.captureSettings.sketch, ALL_CAPTURE_SETTINGS.sketch.filter(kind=>kind!=="GRID"));
  const prior = {showAllSketchConstraints:false,gridVisibility:{scene:false,sketch:true},captureSettings:ALL_CAPTURE_SETTINGS};
  const migrated = migrateUIPreferences(prior,16);
  assert.deepEqual(migrated.gridVisibility,{scene:false,sketch:false});
  assert.equal(migrated.showAllSketchConstraints,true);
  assert.deepEqual(migrated.captureSettings.sketch,defaults.captureSettings.sketch);
  assert.deepEqual(migrateUIPreferences({captureSettings:{sketch:["ENDPOINT","GRID"]}},16).captureSettings.sketch,["ENDPOINT","GRID"]);
  assert.deepEqual(migrateUIPreferences({captureSettings:{sketch:["CURVE"]}},17).captureSettings.sketch,["CURVE","AXIS"]);
  assert.deepEqual(migrateUIPreferences({captureSettings:{sketch:["CURVE"]}},18).captureSettings.sketch,["CURVE"]);
  const legacy=["GRID","ORIGIN","POINT","ENDPOINT","CENTER","MIDPOINT","CURVE"];
  const migratedSnaps=(sketch,version)=>migrateUIPreferences({captureSettings:{sketch}},version).captureSettings.sketch;
  assert.deepEqual(migratedSnaps(legacy,8),defaults.captureSettings.sketch);
  assert(migratedSnaps([...legacy,"AXIS"],18).includes("INTERSECTION"));
  const optedOut=ALL_CAPTURE_SETTINGS.sketch.filter(kind=>kind!=="INTERSECTION");
  assert.deepEqual(migratedSnaps(optedOut,18),optedOut);
  assert.deepEqual(migratedSnaps([...legacy,"AXIS"],19),[...legacy,"AXIS"]);
  const explicit = migrateUIPreferences(prior,17);
  assert.equal(explicit.showAllSketchConstraints,false);
  assert.equal(explicit.gridVisibility.sketch,true);
  assert.deepEqual(explicit.captureSettings,ALL_CAPTURE_SETTINGS);
  const { normalizePanelPosition, clampPanelPosition } = await server.ssrLoadModule("/src/utils/panel-position.ts");
  assert.equal(normalizePanelPosition({ x: "20", y: 30 }), undefined);
  assert.equal(normalizePanelPosition({ x: Infinity, y: 30 }), undefined);
  assert.deepEqual(normalizePanelPosition({ x: 20, y: 30 }), { x: 20, y: 30 });
  assert.deepEqual(clampPanelPosition({ x: 900, y: -50 }, { width: 300, height: 200 }, { width: 800, height: 600 }), { x: 484, y: 16 });
  assert.deepEqual(clampPanelPosition({ x: 100, y: 100 }, { width: 500, height: 500 }, { width: 300, height: 300 }), { x: 16, y: 16 });
  // The same clamp works in the full workbench host, not a viewport-only box;
  // sidebar/resize changes do not move the header outside reachable bounds.
  const moved=clampPanelPosition({x:120,y:100},{width:700,height:480},{width:1400,height:900});
  assert.deepEqual(moved,{x:120,y:100});
  assert.deepEqual(clampPanelPosition(moved,{width:700,height:480},{width:720,height:500}),{x:16,y:16});
  const { migrateTreeVisibilityOverrides, sketchTreeVisible, treeVisibilityOverride } = await server.ssrLoadModule("/src/cad/interaction/tree-visibility.ts");
  assert.deepEqual(normalizeToolbarLayout(undefined, "vertical"), { orientation: "vertical" });
  assert.deepEqual(normalizeToolbarLayout({ orientation: "horizontal", x: 18, y: 42 }, "vertical"),
    { orientation: "horizontal", x: 18, y: 42 });
  assert.deepEqual(normalizeToolbarLayout({ orientation: "broken", x: Number.NaN, y: "42" }, "vertical"),
    { orientation: "vertical" });
  assert.equal(clampStructureTreeWidth(120), 220);
  assert.equal(clampStructureTreeWidth(512.4), 512);
  assert.equal(clampStructureTreeWidth(900), 640);
  assert.equal(normalizeDisplayLengthUnit("in"), "in");
  assert.equal(normalizeDisplayLengthUnit("feet"), "mm");
  assert.equal(effectiveLengthUnit("cm", { "part-1": "in" }, "part-1"), "in");
  assert.equal(effectiveLengthUnit("cm", { "part-1": "in" }, "part-2"), "cm");
  assert.equal(displayLengthToMillimeters(2.5, "in"), 63.5);
  assert.equal(millimetersToDisplayLength(63.5, "in"), 2.5);
  assert.deepEqual(migrateTreeVisibilityOverrides({ hiddenTreeKeys: ["document:a/body/sketch:s1"] }),
    { "document:a/body/sketch:s1": false }, "v1 hidden keys migrate to explicit hidden overrides");
  assert.equal(treeVisibilityOverride("document:a/body/sketch:s1/geometry", { "document:a/body/sketch:s1": false }), undefined);
  assert.equal(sketchTreeVisible({ featureID: "s1", treeKey: "sketch:s1", defaultVisible: false,
    overrides: { "sketch:s1": true } }), true, "a remembered visible override reveals a consumed sketch");
  assert.equal(sketchTreeVisible({ featureID: "s1", treeKey: "sketch:s1", activeSketchID: "s1", defaultVisible: false,
    overrides: { "sketch:s1": false } }), true, "editing temporarily reveals its active sketch");
  console.log("UI preference normalization tests passed.");
} finally {
  await server.close();
}
