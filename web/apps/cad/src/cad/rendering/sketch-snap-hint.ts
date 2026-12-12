import type { Camera, Vector3 } from "three";
import type { SketchEntity, SketchGeometryRef } from "../../types";
import type { SketchSnapKind, SketchSnapResult } from "../interaction/sketch-snap";

const labels: Record<SketchSnapKind,string> = {
  ORIGIN:"原点", AXIS:"坐标轴", POINT:"点", ENDPOINT:"端点", CENTER:"中心",
  MIDPOINT:"中点", INTERSECTION:"交点", CURVE:"曲线上", GRID:"网格点",
};

export function sketchSnapDescription(snap: SketchSnapResult, entities: readonly SketchEntity[]): string {
  const name = (id?: string) => id && entities.find(entity => entity.id === id)?.name;
  const support = (ref: SketchGeometryRef) => ref.target === "SKETCH_X_AXIS" ? "X 轴"
    : ref.target === "SKETCH_Y_AXIS" ? "Y 轴" : name(ref.entityId);
  if (snap.axis) return snap.axis === "SKETCH_X_AXIS" ? "X 轴" : "Y 轴";
  if (snap.intersection) {
    const pair = snap.intersection.references.map(support);
    return pair.every(Boolean) ? `交点 · ${pair.join(" × ")}` : "交点";
  }
  const entity = snap.entityId && entities.find(e => e.id === snap.entityId);
  const kind = snap.subElement === "CONTROL" ? "控制点"
    : snap.kind === "CURVE" && entity && entity.kind === "LINE" ? "直线上"
    : snap.kind === "CENTER" && entity && ["CIRCLE","ARC"].includes(entity.kind) ? "圆心"
    : labels[snap.kind];
  return entity && entity.name ? `${kind} · ${entity.name}` : kind;
}

/** One non-pickable screen marker per viewport. Its anchor is the accepted
 * snap point, not the unsnapped pointer. The label stays upright on orbit. */
export class SketchSnapHint {
  private readonly root = document.createElement("div");
  private readonly caption = document.createElement("span");
  private readonly reading = document.createElement("small");
  private readonly title = document.createTextNode("");
  private anchor?: Vector3;

  show(host: HTMLElement, snap: SketchSnapResult, anchor: Vector3, entities: readonly SketchEntity[]) {
    this.anchor = anchor;
    if (!this.root.parentElement) {
      this.root.className = "sketch-snap-hint";
      this.caption.append(this.title,this.reading);
      this.root.append(this.caption);
      host.append(this.root);
    }
    this.root.dataset.snapKind = snap.kind;
    const text = sketchSnapDescription(snap,entities);
    if (text !== this.title.data) this.title.data = text;
    this.reading.textContent = "";
  }

  showReading(text:string) {
    this.reading.textContent = text;
  }

  update(camera: Camera, width: number, height: number) {
    if (!this.anchor) return;
    const p = this.anchor.clone().project(camera);
    const x = (p.x+1)*width/2, y = (1-p.y)*height/2;
    this.root.hidden = !(x>=0 && x<=width && y>=0 && y<=height && p.z>=-1 && p.z<=1);
    this.root.style.transform = `translate(${x}px,${y}px)`;
    this.root.classList.toggle("flip-x",x > width-245);
    this.root.classList.toggle("flip-y",y < 64);
  }

  clear() { this.anchor = undefined; this.root.remove(); }
}
