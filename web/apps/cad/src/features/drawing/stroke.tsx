import { memo, useLayoutEffect, useRef } from "react";
import { projectionInk, add, sub, rotated, mul, type Point, type Drawing } from "./model";
import type { Projection, Direction } from "./projection";

// Screen pixels only. Export retains the physical layer weights in millimetres.
export const pixels = (width: number) => Math.max(1, width * 3);
export function lineBatch(root: Drawing, projections: Map<Direction, Projection>) {
  const data: number[] = [];
  for (const ink of projectionInk(root)) {
    if (ink.hidden) continue;
    const rgb = [1, 3, 5].map((k) => parseInt(ink.color.slice(k, k + 2), 16) / 255);
    for (const v of root.views ?? []) {
      if (ink.dashed && !v.showHidden) continue;
      const point = (p: Point) => add(v.position, mul(rotated(sub(p, v.origin), v.rotation ?? 0), v.scale));
      for (const curve of projections.get(v.direction)?.curves ?? []) {
        if (curve.tangent && !v.showTangent) continue;
        if (!("points" in curve) || !!curve.hidden !== !!ink.dashed) continue;
        for (let i = 1; i < curve.points.length; i++) {
          const a = point(curve.points[i - 1]),
            b = point(curve.points[i]);
          if (a.x !== b.x || a.y !== b.y)
            data.push(a.x, a.y, b.x, b.y, ...rgb, ink.dashed ? -pixels(ink.width) : pixels(ink.width));
        }
      }
    }
  }
  return new Float32Array(data);
}

// Expand one paper-space segment per instance into a screen-space quad.
// Signed width encodes the two current stroke styles.
const vertex = `#version 300 es
layout(location=0) in vec4 segment;
layout(location=1) in vec4 pen;
uniform vec2 size,center;
uniform float zoom;
out vec2 local;
flat out vec4 ink;
flat out float len;
void main(){
 vec2 a=center+segment.xy*zoom;
 vec2 d=(segment.zw-segment.xy)*zoom;
 len=length(d);
 vec2 u=d/max(len,0.00001);
 float r=abs(pen.w)*0.5+1.;
 local=vec2(gl_VertexID>=2?len+r:-r,(gl_VertexID%2==0?-r:r));
 vec2 pos=a+u*local.x+vec2(-u.y,u.x)*local.y;
 gl_Position=vec4(2.*pos/size-1.,0.,1.);
 ink=pen;
}`;
const fragment = `#version 300 es
precision highp float;
in vec2 local;
flat in vec4 ink;
flat in float len;
out vec4 color;
void main(){
 float t=clamp(local.x,0.,len);
 if(ink.w<0. && mod(t,12.)>8.) discard;
 float d=length(local-vec2(t,0.))-abs(ink.w)*.5;
 float a=clamp(.5-d/max(fwidth(d),.2),0.,1.);
 color=vec4(ink.rgb*a,a);
}`;
function renderer(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, preserveDrawingBuffer: true });
  if (!gl) return;
  const program = gl.createProgram()!;
  for (const [type, src] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return;
  }
  const buffer = gl.createBuffer();
  let previous: Float32Array | undefined;
  return {
    dispose() {
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
    },
    draw(data: Float32Array, w: number, h: number, x: number, y: number, z: number) {
      if (!w || !h || gl.isContextLost()) return false;
      const ratio = Math.min(window.devicePixelRatio, 2, 4096 / Math.max(w, h));
      const width = Math.ceil(w * ratio),
        height = Math.ceil(h * ratio);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      if (previous !== data) {
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        previous = data;
      }
      for (let i = 0; i < 2; i++) {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, i * 16);
        gl.vertexAttribDivisor(i, 1);
      }
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform2f(gl.getUniformLocation(program, "size"), w, h);
      gl.uniform2f(gl.getUniformLocation(program, "center"), x, h - y);
      gl.uniform1f(gl.getUniformLocation(program, "zoom"), z);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, data.length / 8);
      return gl.getError() === gl.NO_ERROR;
    },
  };
}
export const StrokeLayer = memo(function StrokeLayer({
  data,
  w,
  h,
  x,
  y,
  z,
}: {
  data: Float32Array;
  w: number;
  h: number;
  x: number;
  y: number;
  z: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const gpu = useRef<ReturnType<typeof renderer>>(undefined);
  useLayoutEffect(() => {
    const canvas = ref.current!,
      svg = canvas.closest("svg")!;
    const reset = () => {
      gpu.current?.dispose();
      gpu.current = undefined;
      svg.removeAttribute("data-strokes");
    };
    gpu.current = renderer(canvas);
    canvas.addEventListener("webglcontextlost", reset);
    return () => {
      canvas.removeEventListener("webglcontextlost", reset);
      reset();
    };
  }, []);
  useLayoutEffect(() => {
    const canvas = ref.current!,
      svg = canvas.closest("svg")!;
    const drawn = gpu.current?.draw(data, w, h, x, y, z);
    canvas.hidden = !drawn;
    if (drawn) svg.setAttribute("data-strokes", "gpu");
    else svg.removeAttribute("data-strokes");
  }, [data, w, h, x, y, z]);
  return (
    <foreignObject width={w} height={h} pointerEvents="none">
      <canvas ref={ref} style={{ width: w, height: h }} />
    </foreignObject>
  );
});
