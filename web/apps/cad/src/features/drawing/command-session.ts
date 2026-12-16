import {
  type Tool,
  type Point,
  origin,
  add,
  sub,
  angle,
  distance,
  rotated,
  parsePoint,
  polar,
  aliases,
  toolNames,
} from "./model";

// Selection geometry is never an input coordinate for the displacement.
export type Step =
  | { kind: "select"; corner?: Point }
  | { kind: "base" }
  | { kind: "displacement" }
  | { kind: "target"; base: Point; reference?: number }
  | { kind: "reference"; base: Point; start?: Point };

export type Motion = { step: Step; multiple?: boolean };
export type MotionEvent =
  | { type: "point"; point: Point }
  | { type: "text"; value: string; cursor: Point; dynamic: boolean }
  | { type: "back" | "accept" };
export type Transition =
  | { next: Motion }
  | { apply: { base: Point; to: Point } }
  | { error: string }
  | { finish: true };
export const translation = (tool: Tool) => tool === "move" || tool === "stretch" || tool === "copy";
export function commandAlias(text: string) {
  return (
    (Object.keys(toolNames) as Tool[]).find((k) => toolNames[k] === text || k.toUpperCase() === text) ??
    (Object.hasOwn(aliases, text) ? aliases[text] : undefined)
  );
}
export function coordinate(text: string, base?: Point, cursor?: Point, dynamic = false) {
  const explicit = text.startsWith("#");
  if (explicit && text.startsWith("#@")) return;
  const relative = dynamic && base && !explicit && !text.startsWith("@") && /[,，<]/.test(text);
  return parsePoint(explicit ? text.slice(1) : relative ? "@" + text : text, base, cursor);
}
export function motionHelp(tool: Tool, { step }: Motion) {
  switch (step.kind) {
    case "select":
      return step.corner
        ? "指定对角点"
        : tool === "stretch"
          ? "交叉框选端点或选择对象 · Enter 完成"
          : "选择对象 · Enter 完成";
    case "displacement":
      return "输入位移";
    case "base":
      return tool === "rotate" ? "指定旋转中心" : tool === "mirror" ? "指定镜像轴第一点" : "指定基点";
    case "reference":
      return step.start ? "指定参照方向" : "指定参照起点或输入角度";
    case "target":
      return tool === "rotate" ? "输入角度或指定方向" : tool === "mirror" ? "指定镜像轴第二点" : "指定目标点";
  }
}
export function motionOptions(tool: Tool, { step, multiple }: Motion) {
  const options: [string, string, boolean?][] = [];
  if (translation(tool) && step.kind === "base") options.push(["D", "位移"]);
  if (tool === "rotate" && step.kind === "target") options.push(["R", "参照", step.reference !== undefined]);
  if (tool === "copy" && (step.kind === "base" || step.kind === "target"))
    options.push(["M", "连续", multiple]);
  return options;
}
export function motionTarget(step: Step, point: Point) {
  if (step.kind !== "target") return point;
  return step.reference === undefined
    ? point
    : add(step.base, rotated(sub(point, step.base), -step.reference));
}
export function transition(tool: Tool, state: Motion, event: MotionEvent): Transition {
  const { step } = state;
  const next = (step: Step) => ({ next: { ...state, step } });
  const invalid = (error: string) => ({ error });
  const apply = (base: Point, to: Point): Transition =>
    distance(base, to) < 1e-7 ? invalid("位移或方向不能为零") : { apply: { base, to } };
  if (event.type === "back") {
    switch (step.kind) {
      case "select":
      case "base":
        return next({ kind: "select" });
      case "reference":
        return step.start
          ? next({ kind: "reference", base: step.base })
          : next({ kind: "target", base: step.base });
      case "target":
        if (step.reference !== undefined) return next({ kind: "target", base: step.base });
    }
    return next({ kind: "base" });
  }
  if (event.type === "accept") {
    if (step.kind === "select")
      return step.corner ? invalid(motionHelp(tool, state)) : next({ kind: "base" });
    if (state.multiple && step.kind === "target") return { finish: true };
    if (step.kind === "target" && translation(tool)) return apply(origin, step.base);
    return invalid(motionHelp(tool, state));
  }
  let p: Point | undefined;
  if (event.type === "text") {
    const t = event.value;
    const key = motionOptions(tool, state).find(([k, label]) => t === k || t === label)?.[0];
    if (key === "M") return { next: { ...state, multiple: !state.multiple } };
    if (key === "D") return next({ kind: "displacement" });
    if (key === "R" && step.kind === "target") return next({ kind: "reference", base: step.base });
    if (tool === "rotate" && Number.isFinite(Number(t)) && /^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(t)) {
      const rad = Number(t) * (Math.PI / 180);
      if (step.kind === "reference" && !step.start)
        return next({ kind: "target", base: step.base, reference: rad });
      if (step.kind === "target")
        return apply(step.base, add(step.base, polar(1, rad - (step.reference ?? 0))));
    }
    if (step.kind === "base" && translation(tool) && t.startsWith("@")) {
      const delta = coordinate(t, origin);
      return delta ? apply(origin, delta) : invalid("输入位移，如 @20,-5");
    }
    const base =
      step.kind === "target"
        ? step.base
        : step.kind === "reference"
          ? step.start
          : step.kind === "displacement"
            ? origin
            : undefined;
    p = coordinate(t, base, step.kind === "displacement" ? undefined : event.cursor, event.dynamic);
    if (!p)
      return invalid(
        step.kind === "displacement"
          ? "输入位移，如 20,-5"
          : base
            ? "输入坐标或指定方向后输入距离"
            : "输入点坐标",
      );
  } else if (event.type === "point") p = event.point;
  if (!p) return invalid("指定点");
  switch (step.kind) {
    case "base":
      return next({ kind: "target", base: p });
    case "target":
      return apply(step.base, motionTarget(step, p));
    case "displacement":
      return apply(origin, p);
    case "reference":
      if (!step.start) return next({ ...step, start: p });
      if (distance(step.start, p) < 1e-7) return invalid("指定不同的参照点");
      return next({ kind: "target", base: step.base, reference: angle(sub(p, step.start)) });
    case "select":
      return invalid("先选择对象");
  }
}

// Local keywords take precedence over idle aliases. No keyboard path commits
// geometry directly; actions go through the same pick/finish handlers as tools.
export type CommandContext = {
  tool: Tool;
  motion?: Motion;
  points: Point[];
  cursor: Point;
  dynamic: boolean;
  dimensionInputs: number;
  relation: boolean;
  project: boolean;
  offset: { hasTarget: boolean; distanceMode: boolean };
};
export type CommandAction =
  | { type: "start"; tool: Tool }
  | { type: "point"; point: Point; scalar?: number }
  | { type: "placement"; text: string }
  | { type: "motion"; event: MotionEvent }
  | { type: "back" | "close" | "finish" }
  | { type: "mode"; mode: import("./measure").Mode }
  | { type: "distance"; value?: number }
  | { type: "invalid"; error: string };
export function interpret(ctx: CommandContext, input: string): CommandAction {
  const { tool, points, cursor, dynamic, motion, offset } = ctx;
  const text = input.trim().toUpperCase();
  if (ctx.project) return { type: "placement", text };
  if (!text) return { type: "finish" };
  if (motion) {
    if (motion.step.kind === "select" && tool === "stretch") {
      const point = coordinate(text, motion.step.corner, cursor, dynamic);
      if (point) return { type: "point", point };
    }
    return { type: "motion", event: { type: "text", value: text, cursor, dynamic } };
  }
  if (tool === "select" && !ctx.relation) {
    const name = commandAlias(text);
    return name ? { type: "start", tool: name } : { type: "invalid", error: "未知命令" };
  }
  if (tool === "line") {
    if (text === "U" && points.length) return { type: "back" };
    if (text === "C" && points.length >= 3) return { type: "close" };
  }
  if (tool === "dimension" && ctx.dimensionInputs && ["X", "Y", "A", "R", "D"].includes(text))
    return { type: "mode", mode: text as import("./measure").Mode };
  const value = Number(text);
  const scalar = Number.isFinite(value) && /^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(text);
  if (tool === "offset") {
    if (text === "D") return { type: "distance" };
    if (text === "T") return { type: "back" };
    if (scalar) {
      if (!offset.distanceMode && offset.hasTarget) return { type: "point", point: cursor, scalar: value };
      return value > 0 ? { type: "distance", value } : { type: "invalid", error: "输入正距离" };
    }
  }
  if (tool === "circle" && points.length === 1 && scalar && value > 0)
    return { type: "point", point: { x: points[0].x + value, y: points[0].y } };
  if (ctx.relation) return { type: "invalid", error: "选择约束对象" };
  const point = coordinate(text, points.at(-1), cursor, dynamic);
  return point ? { type: "point", point } : { type: "invalid", error: "输入坐标或距离" };
}
