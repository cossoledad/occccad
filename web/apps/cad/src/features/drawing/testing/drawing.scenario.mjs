import assert from "node:assert/strict";
import { createServer } from "vite";

const server = await createServer({
  appType: "custom",
  logLevel: "silent",
  server: { middlewareMode: true },
});
try {
  const load = (name) => server.ssrLoadModule("/src/features/drawing/" + name + ".ts");
  const { parsePoint, origin, geometry, dimKind, removeItems } = await load("model");
  const { intersections, snapPoint, windowSelection, dimensionSnap, constraintSnap, anchorPosition } =
    await load("picking");
  const { graphics, dimensionMark } = await load("vectors");
  const a = { x: 3, y: 4 },
    b = { x: 20, y: 0 };
  assert.deepEqual(parsePoint("3,4"), a);
  assert.deepEqual(parsePoint("@3,-4", a), { x: 6, y: 0 });
  assert.equal(parsePoint("@1,2"), undefined);
  assert.equal(parsePoint("2,3,4"), undefined);
  assert.equal(parsePoint("10", a, { x: 3, y: 10 }).y, 14);
  assert.ok(Math.abs(parsePoint("@12<90", a).x - 3) < 1e-10);
  const [line] = geometry("line", [origin, b], "l");
  line.id = "line";
  const [cut] = geometry(
    "line",
    [
      { x: 8, y: -2 },
      { x: 8, y: 7 },
    ],
    "l",
  );
  assert.deepEqual(intersections(line, cut), [{ x: 8, y: 0 }]);
  assert.equal(snapPoint([line, cut], { x: 8.01, y: 0.01 }, 0.1).label, "交点");
  assert.equal(snapPoint([line], b, 0.1).label, "端点");
  const edge = { ...line, id: "projected-a" };
  const reversed = { ...edge, start: edge.end, end: edge.start };
  for (const support of [edge, reversed]) {
    assert.equal(snapPoint([support], b, 0.1).anchor, "X_MAX");
    assert.equal(snapPoint([support], origin, 0.1).anchor, "X_MIN");
    assert.equal(snapPoint([support], { x: 10, y: 0 }, 0.1).anchor, "MID");
  }
  assert.equal(snapPoint([line], { x: 10, y: 0 }, 0.1).label, "中点");
  const [circle] = geometry("circle", [origin, a], "l");
  circle.id = "circle";
  assert.deepEqual(intersections(circle, line), [{ x: 5, y: 0 }]);
  const [arc] = geometry("arc", [origin, { x: 5, y: 0 }, { x: 0, y: 5 }], "l");
  assert.equal(intersections(arc, line).length, 1);
  assert.equal(dimKind(arc), "RADIUS");
  assert.deepEqual(windowSelection([line], { x: 8, y: -1 }, { x: 10, y: 1 }), []);
  assert.deepEqual(windowSelection([line], { x: 10, y: 1 }, { x: 8, y: -1 }), ["line"]);
  const d = { kind: "LENGTH", position: { x: 10, y: 8 }, entityId: "line", layerId: "l", id: "dim" };
  const m = {
    sheet: { format: "A4", scale: 1, portrait: true, center: origin },
    layers: [{ id: "l", width: 0.35, color: "#123456" }],
    entities: [line, circle],
    dimensions: [d],
    constraints: [{ id: "h", kind: "HORIZONTAL", references: [{ entityId: "line", subElement: "WHOLE" }] }],
  };
  {
    const { makeConstruction, resolveConstructions } = await load("construction");
    const { dimensionCandidates, layoutCandidates } = await load("suggestions");
    const { projectionPaths } = await load("projection");
    const lookup = (id) => m.entities.find((e) => e.id === id);
    const base = {
      kind: "LINE",
      supportId: "base",
      points: [
        { x: 6, y: 0 },
        { x: 29, y: 0 },
      ],
    };
    const rim = {
      kind: "CIRCLE",
      supportId: "rim",
      center: { x: 0, y: 22 },
      radius: 5,
      startAngle: 0,
      endAngle: 0,
    };
    const join = { ...base, supportId: "join", tangent: true };
    assert.equal(projectionPaths({ curves: [join] }).visible, "");
    assert.match(projectionPaths({ curves: [join] }, true).visible, /^M/);
    const view = { direction: "FRONT", scale: 0.5, position: origin, origin, id: "v" };
    const source = { sketchId: "sk", constraintId: "dist" };
    const suggestion = {
      source,
      name: "Hole",
      kind: "DISTANCE",
      datum: true,
      entityId: "rim",
      anchor: "CENTER",
      secondId: "base",
      value: 22,
    };
    const projections = new Map([
      ["FRONT", { direction: "FRONT", curves: [base, rim, join], suggestions: [suggestion] }],
    ]);
    const model = { ...m, dimensions: [], views: [view] };
    const rows = dimensionCandidates(model, projections, "l");
    assert.equal(rows[0].status, "需确认");
    const saved = rows[0].dim;
    const slots = [
      { x: 0, y: 10 },
      { x: 0, y: 28 },
    ];
    const choices = ["a", "b"].map((key) => ({ ...rows[0], key, options: slots }));
    const sheetModel = { ...model, sheet: { ...model.sheet, noFrame: true } };
    assert.deepEqual(layoutCandidates(sheetModel, choices, new Set(["b"]))[1].dim.position, slots[0]);
    const placed = layoutCandidates(sheetModel, choices, new Set(["b", "a"]));
    assert.deepEqual(
      placed.map((row) => row.dim.position),
      [slots[1], slots[0]],
    );
    assert.equal(saved.entityId, "projected-v:rim");
    assert.equal(saved.secondId, "projected-v:base");
    assert.equal(dimensionCandidates({ ...model, dimensions: [saved] }, projections, "l")[0].status, "已有");
    const concentric = makeConstruction("mark", [{ entityId: "circle" }], lookup);
    assert.equal(concentric.construction.radius, 5);
    const linked = { ...concentric, id: "mark" };
    const derived = { ...makeConstruction("axis", [{ point: origin }, { point: a }], lookup), id: "axis" };
    derived.construction.inputs[0] = { entityId: linked.id };
    const sheet = { ...m, entities: [derived, linked, { ...circle, center: b }] };
    assert.deepEqual(resolveConstructions(sheet, []).entities[0].start, b);
    assert.equal(removeItems(sheet, new Set(["circle"])).entities.length, 0);
    const points = [{ point: origin }, { point: { x: 6, y: 0 } }, { point: { x: 0, y: 8 } }];
    const pitch = makeConstruction("pitch3", points, lookup);
    assert.deepEqual(pitch.center, { x: 3, y: 4 });
    assert.equal(pitch.radius, 5);
    assert.equal(makeConstruction("pitch2", points.slice(0, 2), lookup).radius, 6);
    assert.equal(makeConstruction("pitch3", [...points.slice(0, 2), { point: b }], lookup), undefined);
    const y = { ...line, id: "y", start: { x: 8, y: 1 }, end: { x: 8, y: 3 } };
    const choose = (id) => (id === "line" ? line : y);
    const refs = [{ entityId: "line" }, { entityId: "y" }];
    assert.deepEqual(makeConstruction("sharp", refs, choose).point, { x: 8, y: 0 });
    assert.notEqual(
      makeConstruction("bisector", refs, choose, { x: 10, y: 2 }).construction.alternate,
      makeConstruction("bisector", refs, choose, { x: 10, y: -2 }).construction.alternate,
    );
  }
  const { alignPoint, track, dynamicReadout } = await load("precision");
  const { planRelation, relationPoint, relationKinds } = await load("constraints");
  const { builtinCatalog } = await server.ssrLoadModule("/src/cad/command/workbench-catalog.ts");
  {
    const { CommandRegistry } = await server.ssrLoadModule("/src/cad/command/command-registry.ts");
    const { documentCommandCatalog } = await server.ssrLoadModule("/src/cad/command/workbench-catalog.ts");
    const catalog = documentCommandCatalog(builtinCatalog, true);
    const registry = new CommandRegistry();
    registry.registerMany(
      catalog.commands.filter((c) => !registry.has(c.id)).map(({ id }) => ({ id, execute() {} })),
    );
    registry.configure(catalog, () => ({ canEdit: true }));
    registry.setContext("sheet-a");
    await registry.execute("drawing.line");
    await registry.execute("drawing.fit");
    assert.equal(registry.activeCommandId, "drawing.line");
    registry.completeTool("select");
    assert.equal(registry.activeCommandId, undefined);
    await registry.execute("drawing.sheet");
    registry.completeForm(true);
    assert.equal(registry.activeCommandId, "drawing.sheet");
    registry.completeForm(false);
    assert.equal(registry.activeCommandId, undefined);
    await registry.execute("drawing.rotate");
    registry.setContext("sheet-b");
    assert.equal(registry.activeCommandId, undefined);
    for (const c of builtinCatalog.commands)
      assert.notEqual(c.helpText.replace(/[.…。]+$/u, ""), c.name.replace(/[.…。]+$/u, ""), c.id);
  }
  for (const kind of relationKinds) {
    const item = builtinCatalog.commands.find((c) => c.id === "drawing.constraint." + kind.toLowerCase());
    assert.equal(item?.repeatable, false, "activate before the first pick, without the double-click delay");
  }
  cut.id = "cut";
  const pair = { ...m, entities: [line, cut] };
  const ends = new Map([
    [line.id, relationPoint(line, b)],
    [cut.id, relationPoint(cut, cut.start)],
  ]);
  assert.equal(planRelation(pair, "PARALLEL", [line.id], ends).waiting, true);
  assert.equal(planRelation(pair, "COINCIDENT", [line.id, cut.id], new Map()).error, "请选择端点");
  const joined = planRelation(pair, "COINCIDENT", [line.id, cut.id], ends).model;
  assert.deepEqual(
    joined.constraints.at(-1).references.map((r) => r.subElement),
    ["END", "START"],
  );
  assert.equal(planRelation(joined, "COINCIDENT", [cut.id, line.id], ends).error, "已存在此约束");
  assert.equal(
    planRelation({ ...pair, constraints: [] }, "FIXED", [cut.id, line.id], ends).model.constraints.length,
    2,
  );
  assert.ok(planRelation(pair, "TANGENT", [line.id, cut.id], ends).error);
  const { chainConstraints } = await load("model");
  assert.deepEqual(alignPoint({ x: 3.1, y: 0.1 }, [origin, a], 0.2).point, { x: 3, y: 0 });
  assert.deepEqual(track(a, origin, [], 0.1, true, true).point, { x: 0, y: 4 });
  assert.equal(track({ x: 10, y: 10.01 }, origin, [], 0.1, false, true).guides.length, 1);
  assert.deepEqual(track(a, origin, [], 0, false, false).point, a);
  assert.equal(dynamicReadout("rotate", [origin], { x: 0, y: 8 }), "旋转 90°");
  assert.equal(dynamicReadout("offset", [], a, line), "偏移 4 mm");
  const run = geometry("line", [origin, { x: 10, y: 0 }, b], "l");
  assert.deepEqual(chainConstraints([line], [true, true]), []);
  assert.equal(chainConstraints([line], [true, false])[0].kind, "HORIZONTAL");
  assert.deepEqual(
    chainConstraints(run, [true, false, true]).map((c) => c.kind),
    ["HORIZONTAL", "COINCIDENT"],
  );
  assert.deepEqual(
    chainConstraints(geometry("rectangle", [origin, a], "l"), [true, true, true, true]).map((c) => c.kind),
    Array(4).fill("COINCIDENT"),
  );
  assert.equal(chainConstraints(geometry("rectangle", [origin, a], "l")).length, 8);
  const frozen = graphics({ ...m, entities: [], dimensions: [{ ...d, entityId: "", frozen: [line] }] });
  assert.equal(frozen[0].detached, true);
  assert.equal(frozen[0].mark.text.value, "20");
  assert.equal(constraintSnap([line], { x: 19.9, y: 0 }, 0.2).entityId, line.id);
  assert.equal(constraintSnap([line], { x: 10, y: 0 }, 0.2), undefined);
  assert.equal(dimensionSnap([line], b, 1).role, "END");
  const projected = { ...line, id: "projected-a" };
  assert.equal(dimensionSnap([projected], b, 1).role, "X_MAX");
  assert.deepEqual(anchorPosition({ ...projected, start: b, end: origin }, "X_MAX"), b);
  assert.equal(anchorPosition({ ...projected, end: { x: 0, y: 10 } }, "X_MAX"), undefined);
  assert.equal(dimensionSnap([line], { x: 10, y: 0 }, 1), undefined);
  assert.equal(dimensionSnap([line], { x: 10, y: 0 }, 1, true).role, "MID");
  const { dimensionFor } = await load("measure");
  const label = (es, p, mode) => {
    const spec = dimensionFor(es, p, mode);
    return dimensionMark(
      es.find((e) => e.id === spec.entityId),
      spec,
      1,
      es.find((e) => e.id === spec.secondId),
    ).text?.value;
  };
  const incline = { ...line, id: "incline", end: { x: 20, y: 20 } };
  assert.equal(label([line, incline], { x: 12, y: 4 }), "45°");
  assert.equal(label([incline, line], { x: -8, y: 5 }), "135°");
  assert.equal(
    label([line, { ...line, id: "parallel", start: { x: 4, y: 6 }, end: { x: 18, y: 6 } }], a),
    "6",
  );
  assert.equal(label([line, { ...circle, center: a }], b), "4");
  assert.equal(
    label(
      [
        { kind: "POINT", id: "point", point: origin },
        { ...circle, center: a },
      ],
      b,
    ),
    "5",
  );
  assert.equal(label([incline], a, "X"), "20");
  assert.equal(label([incline], a, "Y"), "20");
  assert.equal(label([circle], a, "R"), "R5");
  const left = { kind: "LINE", id: "left", start: { x: -13, y: -45 }, end: { x: -13, y: 0 } };
  const right = { kind: "LINE", id: "right", start: { x: 13, y: 0 }, end: { x: 13, y: -45 } };
  for (const y of [-60, -23, 10]) {
    const mark = dimensionMark(left, dimensionFor([left, right], { x: 0, y }), 2, right);
    assert.equal(mark.text.value, "26");
    for (const stroke of mark.strokes) {
      if (y > 0)
        assert(stroke.start.y >= 0 && stroke.end.y >= 0, "upper extensions must not retrace the sides");
      if (y < -45)
        assert(stroke.start.y <= -45 && stroke.end.y <= -45, "lower extensions must not retrace the sides");
    }
  }
  const { projectionLayout, projectionBounds, projectionPaths } = await load("projection");
  const front = {
    curves: [
      { kind: "CIRCLE", center: a, radius: 10 },
      { kind: "LINE", points: [a, origin], hidden: true },
    ],
  };
  assert.deepEqual(projectionBounds(front), { center: a, width: 20, height: 20 });
  assert.equal(projectionPaths(front).hidden, "M3 4L0 0");
  const views = [front, front, front];
  const bore = { kind: "CIRCLE", id: "projected-a", center: { x: 2, y: 3 }, radius: 5 };
  const otherBore = { ...bore, id: "projected-c", center: { x: 5, y: 7 } };
  assert.equal(dimensionSnap([bore], bore.center, 10).role, "CENTER");
  assert.equal(dimensionSnap([bore], { x: 7, y: 3 }, 10), undefined);
  assert.equal(dimensionSnap([bore], { x: 7, y: 3 }, 10, true).role, "QUAD_E");
  assert.equal(dimensionSnap([bore, { ...bore, id: "other" }], bore.center, 1).entityId, undefined);
  const rim = { ...bore, kind: "ARC", radius: 9, startAngle: 1, endAngle: 4, id: "rim" };
  assert.deepEqual(
    dimensionSnap([bore, rim], bore.center, 2).choices.map((x) => x.entityId),
    [bore.id, rim.id],
  );
  const stub = { ...line, id: "stub", start: { x: 20, y: 0 }, end: { x: 25, y: 0 } };
  assert.equal(dimensionSnap([line, stub], { x: 22, y: 0 }, 4, false, "stub").entityId, "stub");
  assert.equal(dimensionFor([bore], origin, "A", ["CENTER"]), undefined);
  assert.equal(dimensionFor([bore, stub], origin).anchor, "CENTER");
  assert.equal(dimensionFor([stub, bore], origin).secondAnchor, "CENTER");
  assert.equal(dimensionMark(bore, dimensionFor([bore, stub], origin), 1, stub).text.value, "3");
  for (const [first, second, roles, mode, want] of [
    [bore, otherBore, ["CENTER", "CENTER"], "A", "5"],
    [bore, otherBore, ["CENTER", "CENTER"], "X", "3"],
    [bore, otherBore, ["CENTER", "CENTER"], "Y", "4"],
    [bore, bore, ["QUAD_E", "QUAD_W"], "A", "10"],
    [line, line, ["START", "MID"], "A", "10"],
    [line, otherBore, ["MID", "CENTER"], "X", "5"],
    [line, bore, [undefined, "CENTER"], "A", "3"],
  ]) {
    const dim = dimensionFor([first, second], { x: 20, y: 20 }, mode, roles);
    assert.equal(dimensionMark(first, dim, 1, second).text.value, want);
    const frozen = { ...dim, entityId: "", secondId: "", layerId: "l", frozen: [first, second] };
    assert.equal(graphics({ ...m, entities: [], dimensions: [frozen] })[0].mark.text.value, want);
  }
  assert.equal(snapPoint([bore], bore.center, 0.1).supportId, bore.id);
  assert.equal(
    snapPoint([bore, { ...bore, id: "projected-b", radius: 7 }], bore.center, 0.1).supportId,
    undefined,
  );
  assert.ok(projectionLayout(views, m.sheet, 1, { x: -500, y: 0 }).some((v) => v.overflow));
  const layout = projectionLayout(views, m.sheet, 1);
  assert.equal(layout[0].x, layout[1].x);
  assert.equal(layout[0].y, layout[2].y);
  assert.ok(layout[1].y > layout[0].y && layout[2].x > layout[0].x);
  assert.ok(projectionLayout(views, m.sheet, 10).some((v) => v.overflow));
  const { transformDrawing, trimLine, offsetEntity } = await load("modify");
  const ids = new Set(["line"]);
  {
    const { transition, coordinate, commandAlias, interpret } = await load("command-session");
    const { stretchSelection } = await load("modify");
    const start = { step: { kind: "base" } };
    const key = (state, value, tool = "move", cursor = origin) =>
      transition(tool, state, { type: "text", value, cursor, dynamic: false });
    assert.equal(commandAlias("D"), "dimension");
    const command = (tool, input, context = {}) =>
      interpret(
        {
          tool,
          points: [],
          cursor: origin,
          dynamic: false,
          dimensionInputs: 0,
          relation: false,
          project: false,
          offset: { hasTarget: false, distanceMode: false },
          ...context,
        },
        input,
      );
    assert.deepEqual(command("select", "d"), { type: "start", tool: "dimension" });
    assert.deepEqual(command("dimension", "d", { dimensionInputs: 1 }), { type: "mode", mode: "D" });
    assert.equal(command("move", "d", { motion: start }).type, "motion");
    assert.deepEqual(command("offset", "D"), { type: "distance" });
    assert.deepEqual(command("offset", "5"), { type: "distance", value: 5 });
    assert.deepEqual(command("offset", "T"), { type: "back" });
    assert.deepEqual(command("line", "C", { points: [origin, a, b] }), { type: "close" });
    assert.equal(command("line", "M").type, "invalid");
    const window = { step: { kind: "select", corner: a } };
    assert.ok(transition("stretch", window, { type: "accept" }).error);
    assert.deepEqual(command("stretch", "@5,2", { motion: window }), {
      type: "point",
      point: { x: 8, y: 6 },
    });
    const d = key(start, "D").next;
    assert.equal(d.step.kind, "displacement");
    const delta = key(d, "20,-5").apply;
    assert.deepEqual(delta, { base: origin, to: { x: 20, y: -5 } });
    assert.deepEqual(key(start, "@20,-5", "stretch").apply, delta);
    assert.deepEqual(transition("move", key(start, "20,-5").next, { type: "accept" }).apply, delta);
    const at = key(start, "3,4").next;
    assert.deepEqual(key(at, "@20,-5").apply.to, { x: 23, y: -1 });
    assert.ok(key(at, "5", "move", a).error);
    assert.deepEqual(key(at, "5", "move", { x: 9, y: 4 }).apply.to, { x: 8, y: 4 });
    assert.deepEqual(coordinate("#20,-5", a, b, true), delta.to);
    assert.deepEqual(coordinate("20,-5", a, b, true), { x: 23, y: -1 });
    assert.deepEqual(transition("move", d, { type: "back" }).next, start);
    assert.equal(key(at, "M", "copy").next.multiple, true);
    const ref = key(key(at, "R", "rotate").next, "90", "rotate").next;
    assert.ok(Math.abs(key(ref, "180", "rotate").apply.to.y - 5) < 1e-7);
    const baseModel = { ...m, layers: [{ id: "l" }], entities: [line, circle], dimensions: [] };
    const stretch = (x, y, r = 2) => stretchSelection(baseModel, [], { x, y: -r }, { x: y, y: r });
    assert.deepEqual(stretch(22, 19).ends.get("line"), "END");
    assert.deepEqual(stretch(19, 22).ids, []);
    assert.deepEqual(stretch(11, 8).ids, []);
    assert.deepEqual(stretch(2, -2).ids, ["line"]);
    assert.deepEqual(stretch(21, -6, 6).ids, ["line", "circle"]);
    assert.equal(offsetEntity(line, { x: 0, y: -1 }, undefined, 4).start.y, -4);
  }
  const copy = transformDrawing(m, ids, "copy", [origin], a);
  assert.deepEqual(
    transformDrawing(m, ids, "stretch", [origin], a, new Map([["line", "END"]])).entities.at(-1).end,
    { x: 23, y: 4 },
  );
  assert.ok(
    Math.abs(transformDrawing(m, ids, "rotate", [origin], { x: 0, y: 1 }).entities.at(-1).end.y - 20) < 1e-8,
  );
  assert.equal(transformDrawing(m, ids, "mirror", [origin], { x: 0, y: 1 }).entities.at(-1).end.x, -20);
  assert.equal(offsetEntity(line, origin, 5).start.y, 5);
  assert.equal(offsetEntity(circle, origin, -2).radius, 3);
  assert.equal(trimLine(m, line, { x: 1, y: 0 }, false).entities.at(-1).start.x, 5);
  const short = { ...line, end: { x: 2, y: 0 } };
  assert.equal(
    trimLine({ ...m, entities: [short, circle] }, short, short.end, true).entities.at(-1).end.x,
    5,
  );
  assert.equal(copy.dimensions[1].entityId, copy.entities[2].id);
  assert.equal(copy.constraints[1].references[0].entityId, copy.entities[2].id);
  assert.notEqual(copy.entities[2].id, "line");
  const partial = removeItems(m, new Set(["frame:top", "frame:page"]));
  assert.deepEqual(partial.sheet.omit, ["top", "page"]);
  assert.deepEqual(partial.entities, m.entities);
  assert.equal(removeItems(m, new Set(["line"])).dimensions.length, 0);
  assert.equal(removeItems(m, new Set(["line"])).constraints.length, 0);
  assert.equal(dimensionMark(line, d, 0.5).text.value, "20");
  assert.equal(graphics(m).length, 3);
  assert.equal(graphics({ ...m, layers: [{ ...m.layers[0], hidden: true }] }).length, 0);

  {
    const { sheetGeometry, annotationTargets } = await load("sheet-geometry");
    const { projectionOwner, viewKey } = await load("model");
    const { lineTracking } = await load("precision");
    assert.equal(
      builtinCatalog.commands.some((c) => c.id === "drawing.layout"),
      false,
    );
    const front = { id: "a", direction: "FRONT", origin, position: origin, scale: 1, showHidden: true };
    const page = {
      ...m,
      views: [front, { ...front, id: "b", position: { x: 40, y: 0 }, rotation: Math.PI / 2, scale: 0.5 }],
      sheet: { ...m.sheet, notes: [{ id: "n", position: { x: 3, y: 1 }, text: "B", height: 3 }] },
      entities: [line, cut, { ...line, id: "more", start: { x: 1, y: 2 }, end: { x: 8, y: 2 } }],
    };
    const projections = new Map([
      ["FRONT", { curves: [{ kind: "LINE", points: [origin, b], supportId: "projected-edge" }] }],
    ]);
    const { moveViewTo } = await load("sheet-geometry");
    const { ellipseAnchors } = await load("projection");
    const base = { x: 20, y: 0 },
      target = { x: 40, y: 30 };
    const landing = moveViewTo({ ...front, scale: 2 }, base, target, { rotation: Math.PI / 2 });
    assert.ok(Math.abs(landing.position.x - 40) < 1e-8);
    assert.equal(landing.position.y, 10);
    assert.deepEqual(moveViewTo(front, { x: 10, y: 0 }, { x: 10, y: 0 }, { scale: 2 }).position, {
      x: -10,
      y: 0,
    });
    const iso = { ...front, direction: "ISO", showHidden: false };
    const ellipse = {
      center: { x: 4, y: 5 },
      major: { x: 10, y: 0 },
      minor: { x: 0, y: 5 },
      start: 0,
      end: 2 * Math.PI,
    };
    assert.equal(ellipseAnchors(ellipse).length, 5);
    assert.equal(ellipseAnchors({ ...ellipse, end: Math.PI / 3 }).length, 2);
    const curves = [
      {
        kind: "POLYLINE",
        ellipse,
        points: [
          { x: 14, y: 5 },
          { x: 11, y: 9 },
          { x: 4, y: 10 },
        ],
      },
      { kind: "LINE", points: [origin, b], supportId: "projected-axis" },
      {
        kind: "LINE",
        hidden: true,
        points: [
          { x: 1, y: 10 },
          { x: 4, y: 30 },
        ],
        supportId: "projected-hidden",
      },
    ];
    const scene = sheetGeometry({ ...page, views: [iso] }, new Map([["ISO", { curves }]]));
    assert.equal(scene.supports.length, 2);
    assert.equal(scene.pickable.length, 3);
    assert.equal(snapPoint(scene.snappable, { x: 4, y: 5 }, 0.01).label, "椭圆中心");
    assert.equal(snapPoint(scene.snappable, { x: 14, y: 5 }, 0.01).label, "轴端点");
    assert.notEqual(snapPoint(scene.snappable, { x: 11, y: 9 }, 0.01)?.label, "端点");
    assert.equal(snapPoint(scene.snappable, { x: 4, y: 30 }, 0.01), undefined);
    assert.equal(
      dimensionMark(scene.supports[0], { ...d, entityId: scene.supports[0].id }, 1).text.value,
      "20 (ISO)",
    );
    const { pickable, supports } = sheetGeometry(page, projections);
    const { sourceChoices } = await load("picking");
    const wall = (x, y, id = "wall") => ({
      kind: "LINE",
      points: [
        { x, y: 6 },
        { x: y, y: 6 },
      ],
      supportId: id,
    });
    const cavity = sheetGeometry(
      { ...page, views: [front] },
      new Map([
        [
          "FRONT",
          {
            supports: [wall(0, 12), wall(0, 12, "other")],
            curves: [
              wall(0, 4),
              wall(8, 12),
              { ...wall(4, 8), hidden: true, supportId: undefined, candidates: ["wall", "other"] },
            ],
          },
        ],
      ]),
    );
    assert.equal(cavity.supports.length, 2);
    assert.equal(cavity.pickable.length, 4);
    const seam = { x: 4, y: 6 };
    assert.equal(dimensionSnap(cavity.pickable, seam, 0.01, true), undefined);
    assert.equal(constraintSnap(cavity.pickable, seam, 0.01), undefined);
    assert.equal(snapPoint(cavity.pickable, seam, 0.01)?.anchor, undefined);
    assert.equal(dimensionSnap(cavity.pickable, { x: 12, y: 6 }, 0.01, true).role, "X_MAX");
    assert.equal(
      sourceChoices(cavity.pickable, { point: { x: 5, y: 6 }, entityId: cavity.supports[0].id, label: "" })
        .choices.length,
      2,
    );
    const [one, two] = supports;
    assert.equal(projectionOwner(one.id), "a");
    assert.equal(projectionOwner(two.id), "b");
    assert.notEqual(one.id, two.id);
    assert.deepEqual(anchorPosition(two, "X_MAX"), { x: 40, y: 10 });
    const pairDim = {
      ...d,
      entityId: one.id,
      secondId: two.id,
      anchor: "X_MIN",
      secondAnchor: "X_MIN",
      kind: "DISTANCE",
    };
    assert.equal(dimensionMark(one, pairDim, 1, two).text.value, "40 (P)");
    assert.equal(dimensionMark(two, { ...d, entityId: two.id }, 1).text.value, "20");
    const five = [...page.entities, ...pickable];
    for (const [low, high] of [
      [-2, 10],
      [10, -2],
    ]) {
      const left = { x: 0, y: low },
        right = { x: 40, y: high };
      const all = ["line", "cut", "more", "view:a", "view:b"];
      assert.deepEqual(windowSelection(five, left, right), all);
      assert.deepEqual(windowSelection(five, right, left), all);
    }
    const partly = [...pickable, { ...one, id: "projected-a:projected-other", end: { x: 50, y: 0 } }];
    assert.deepEqual(windowSelection(partly, { x: -1, y: -1 }, { x: 21, y: 5 }), []);
    assert.deepEqual(windowSelection(partly, { x: 21, y: 5 }, { x: -1, y: -1 }), ["view:a"]);
    assert.deepEqual(windowSelection([circle], { x: 1, y: 1 }, { x: -1, y: -1 }), []);
    assert.deepEqual(windowSelection([circle], { x: 1, y: 6 }, { x: -1, y: 5 }), [circle.id]);
    assert.equal(snapPoint([line], { x: 2, y: 0.04 }, 0.1).label, "最近点");
    assert.equal(snapPoint([line], { x: 2, y: 0.04 }, 0.1, [{ x: 2, y: 3 }]).label, "垂足");
    assert.equal(snapPoint([line], { x: -1, y: 0.01 }, 0.1, [{ x: -1, y: 2 }]), undefined);
    assert.equal(snapPoint([arc], { x: -5, y: 0 }, 0.1), undefined);
    assert.equal(snapPoint([circle], { x: 3, y: 4 }, 0.1, [{ x: 3 - 4, y: 4 + 3 }]).label, "切点");
    assert.equal(lineTracking({ x: -2, y: 2.01 }, origin, [{ x: 1, y: 1 }], 0.1).label, "垂直");
    const marks = annotationTargets(page, supports);
    assert.ok(marks.some((e) => e.id === d.id && e.kind === "LINE" && e.start.y === 8 && e.end.y === 8));
    assert.equal(snapPoint(marks, d.position, 0.2).label, "点");
    assert.equal(
      planRelation(page, "MIDPOINT", [line.id, two.id], ends, supports).model.constraints.at(-1).references[1]
        .entityId,
      two.id,
    );
    assert.ok(planRelation(page, "PARALLEL", [one.id, two.id], ends, supports).error);
    const changed = transformDrawing(
      { ...page, dimensions: [pairDim] },
      new Set([one.id, "note:n", "line"]),
      "rotate",
      [{ x: 1, y: 0 }],
      { x: 1, y: 1 },
    );
    assert.ok(Math.abs(changed.views[0].position.y + 1) < 1e-9);
    assert.ok(Math.abs(changed.sheet.notes[0].position.y - 2) < 1e-9);
    assert.equal(changed.sheet.notes[0].rotation, Math.PI / 2);
    assert.deepEqual(changed.dimensions[0].position, pairDim.position);
    assert.equal(changed.views[1], page.views[1]);
    const cloned = transformDrawing(
      { ...page, dimensions: [pairDim] },
      new Set([viewKey("a"), two.id]),
      "copy",
      [origin],
      b,
    );
    assert.equal(cloned.views.length, 4);
    assert.equal(projectionOwner(cloned.dimensions[1].entityId), cloned.views[1].id);
    assert.equal(projectionOwner(cloned.dimensions[1].secondId), cloned.views[3].id);
    const remaining = removeItems({ ...page, dimensions: [pairDim] }, new Set(["view:a"]));
    assert.equal(remaining.entities.length, 3);
    assert.equal(remaining.dimensions.length, 0);
    assert.equal(remaining.views.length, 1);
  }
} finally {
  await server.close();
}
