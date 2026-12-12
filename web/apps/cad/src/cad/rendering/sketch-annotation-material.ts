import * as THREE from "three";
import { builtinIcons } from "../overlay/builtin-icons";
import type { SketchColors } from "./sketch-colors";

export type SketchAnnotationIssue = "CONFLICTING" | "REDUNDANT";
type AnnotationRole = "constraint" | "generated" | "dimension" | "reference" | "preview";

export const SKETCH_BADGE_SIZE = 20;
const iconMasks = new Map<string, THREE.CanvasTexture>();

/** Rasterize the shared 20-unit icon artwork once into a neutral opacity mask. */
export function sketchIconMask(key: string): THREE.CanvasTexture | null {
  const cached = iconMasks.get(key);
  if (cached) return cached;
  const icon = builtinIcons[key];
  if (!icon || typeof Path2D === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 88;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.translate(12, 12);
  ctx.scale(3.2, 3.2);
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.strokeStyle = ctx.fillStyle = "#fff";
  for (const {tag, attributes: a} of icon.elements ?? []) {
    const path = new Path2D(tag === "path" ? a.d : undefined);
    switch (tag) {
      case "circle": path.arc(+a.cx, +a.cy, +a.r, 0, 2 * Math.PI); break;
      case "ellipse": path.ellipse(+a.cx, +a.cy, +a.rx, +a.ry, 0, 0, 2 * Math.PI); break;
      case "rect": path.roundRect(+a.x, +a.y, +a.width, +a.height, +(a.rx ?? 0)); break;
      case "line": path.moveTo(+a.x1, +a.y1); path.lineTo(+a.x2, +a.y2); break;
      case "polygon": case "polyline": {
        const coordinates = a.points.trim().split(/[\s,]+/).map(Number);
        path.moveTo(coordinates[0], coordinates[1]);
        for (let i = 2; i < coordinates.length; i += 2) path.lineTo(coordinates[i], coordinates[i + 1]);
        if (tag === "polygon") path.closePath();
        break;
      }
    }
    const role = a.className;
    ctx.lineWidth = role === "icon-operation" ? 1.9 : 1.7;
    ctx.setLineDash(role === "icon-guide" ? [2, 2] : []);
    ctx.globalAlpha = role === "icon-guide" ? .72 : role === "icon-face" ? .18 : 1;
    if (role === "icon-node" || role === "icon-face") ctx.fill(path);
    else ctx.stroke(path);
  }
  const texture = new THREE.CanvasTexture(canvas);
  iconMasks.set(key, texture);
  return texture;
}

/** A screen-size badge or dimension label. Issue ink and interaction feedback
 * are independent so selecting a broken constraint leaves its status visible. */
export class SketchAnnotationMaterial extends THREE.ShaderMaterial {
  private colors?: SketchColors;
  private inactive?: boolean;
  private interaction?: string;

  constructor(mask: THREE.Texture | null, width: number, height: number,
    readonly role: AnnotationRole, readonly issue?: SketchAnnotationIssue) {
    const glyph = role === "constraint" || role === "generated";
    super({
      defines: glyph ? {SKETCH_BADGE: 1} : {},
      uniforms: {
        uMask: {value: mask}, uSize: {value: new THREE.Vector2(width, height)}, uPointSize: {value: width},
        uInk: {value: new THREE.Color()}, uFill: {value: new THREE.Color()}, uBorder: {value: new THREE.Color()},
        uIssue: {value: issue === "CONFLICTING" ? 1 : issue === "REDUNDANT" ? 2 : 0},
        uOpacity: {value: 1}, uBorderWidth: {value: 1},
      },
      vertexShader: `
        varying vec2 vUv;
        uniform float uPointSize;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          ${glyph ? "gl_PointSize = uPointSize;" : ""}
        }
      `,
      fragmentShader: `
        varying vec2 vUv;
        uniform sampler2D uMask;
        uniform vec2 uSize;
        uniform vec3 uInk, uFill, uBorder;
        uniform float uIssue, uOpacity, uBorderWidth;
        void main() {
          vec2 uv = ${glyph ? "vec2(gl_PointCoord.x, 1.0 - gl_PointCoord.y)" : "vUv"};
          vec2 p = (uv - 0.5) * uSize;
          #ifdef SKETCH_BADGE
          vec2 q = abs(p) - uSize * 0.5 + vec2(4.0);
          float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 3.4;
          float coverage = 1.0 - smoothstep(-0.5, 0.5, d);
          if (coverage < 0.01) discard;
          float rim = smoothstep(-uBorderWidth - 0.5, -uBorderWidth + 0.5, d);
          #endif
          float ink = texture2D(uMask, uv).a;
          vec2 mark = p - vec2(uSize.x * 0.5 - 4.1, uSize.y * 0.5 - 4.1);
          if (uIssue == 1.0) ink = max(ink, 1.0 - smoothstep(1.1, 1.8, max(abs(mark.x), abs(mark.y + 0.5) * 0.6)));
          if (uIssue == 2.0) ink = max(ink, 1.0 - smoothstep(1.5, 2.2, abs(mark.x) + abs(mark.y)));
          #ifdef SKETCH_BADGE
          gl_FragColor = vec4(mix(mix(uFill, uBorder, rim), uInk, ink), coverage * uOpacity);
          #else
          if (ink < 0.01) discard;
          gl_FragColor = vec4(uInk, ink * uOpacity);
          #endif
          #include <colorspace_fragment>
        }
      `,
      transparent: true, depthTest: false, depthWrite: false, toneMapped: false, side: THREE.DoubleSide,
    });
    if (glyph) this.userData.cssPointSize = width;
  }

  present(colors: SketchColors, inactive: boolean): void {
    const state = this.userData.cadInteractionState as string | undefined;
    if (this.colors === colors && this.inactive === inactive && this.interaction === state) return;
    this.colors = colors;
    this.inactive = inactive;
    this.interaction = state;
    const accent = state === "selected" ? colors.selected : state === "hover" ? colors.hover : undefined;
    const issueColor = this.issue === "CONFLICTING" ? colors.invalid : this.issue === "REDUNDANT" ? colors.redundant : undefined;
    const ink = this.role === "dimension" ? colors.dimension : this.role === "reference" || this.role === "generated" ? colors.reference
      : this.role === "preview" ? colors.preview : colors.constraint;
    const badge = this.role === "constraint" || this.role === "generated";
    this.uniforms.uInk.value.setHex(issueColor ?? (badge ? undefined : accent) ?? ink);
    this.uniforms.uFill.value.setHex(colors.annotationFill);
    this.uniforms.uBorder.value.setHex(accent ?? issueColor ?? colors.annotationBorder);
    this.uniforms.uBorderWidth.value = accent === undefined ? .6 : 1.6;
    this.uniforms.uOpacity.value = inactive && accent === undefined ? .72 : 1;
    this.depthTest = inactive;
  }
}
