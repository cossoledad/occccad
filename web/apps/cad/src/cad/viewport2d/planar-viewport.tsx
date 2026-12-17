import { memo, useLayoutEffect, useRef, useState, type SVGProps, type PointerEvent } from "react";

type XY = { x: number; y: number };
export type Bounds2D = XY & { width: number; height: number };
type Frame = { bounds: Bounds2D; pan: XY; factor: number };
const initial = (bounds: Bounds2D): Frame => ({ bounds, pan: { x: 0, y: 0 }, factor: 1 });

// CSS pixel coordinates, Y down. Model adapters own the units and Y sign.
export function planarTransform(frame: Frame, size: XY) {
  const { bounds: b, pan, factor } = frame;
  const scale = Math.max(1e-10, Math.min(size.x / b.width, size.y / b.height) * factor);
  const center = { x: size.x / 2 + pan.x, y: size.y / 2 + pan.y };
  const origin = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  const pixel = (p: XY) => ({
    x: center.x + (p.x - origin.x) * scale,
    y: center.y + (p.y - origin.y) * scale,
  });
  const world = (p: XY) => ({
    x: origin.x + (p.x - center.x) / scale,
    y: origin.y + (p.y - center.y) / scale,
  });
  const corner = world({ x: 0, y: 0 });
  return {
    scale,
    center,
    pixel,
    world,
    viewBox: [corner.x, corner.y, size.x / scale, size.y / scale].join(" "),
  };
}
export function zoomAt(frame: Frame, size: XY, ratio: number, at: XY): Frame {
  const factor = Math.min(500, Math.max(0.025, frame.factor * ratio));
  const k = 1 - factor / frame.factor;
  const { center } = planarTransform(frame, size);
  return {
    ...frame,
    factor,
    pan: { x: frame.pan.x + (at.x - center.x) * k, y: frame.pan.y + (at.y - center.y) * k },
  };
}

export function usePlanarViewport(bounds: Bounds2D, reset?: unknown) {
  const [size, setSize] = useState({ x: 900, y: 640 });
  const [frame, setFrame] = useState(() => initial(bounds));
  const ref = useRef<SVGSVGElement>(null);
  const drag = useRef<{ id: number; at: XY; start: Frame } | undefined>(undefined);
  const [panning, setPanning] = useState(false);
  function finish(commit: boolean, id?: number) {
    const current = drag.current;
    if (!current || (id !== undefined && current.id !== id)) return false;
    drag.current = undefined;
    if (!commit) setFrame(current.start);
    if (ref.current?.hasPointerCapture(current.id)) ref.current.releasePointerCapture(current.id);
    setPanning(false);
    return true;
  }
  function fit(box = bounds) {
    finish(true);
    if (box.width > 0 && box.height > 0 && Number.isFinite(box.x + box.y + box.width + box.height))
      setFrame(initial(box));
  }
  useLayoutEffect(() => fit(), [reset, bounds.x, bounds.y, bounds.width, bounds.height]);
  function zoom(ratio: number, at = { x: size.x / 2, y: size.y / 2 }) {
    if (!drag.current) setFrame((v) => zoomAt(v, size, ratio, at));
  }
  return {
    ref,
    size,
    setSize,
    fit,
    zoom,
    frame,
    setFrame,
    finish,
    drag,
    panning,
    setPanning,
    ...planarTransform(frame, size),
  };
}
type Camera = ReturnType<typeof usePlanarViewport>;
type Props = SVGProps<SVGSVGElement> & {
  camera: Camera;
  pixels?: boolean;
  leftPan?: boolean;
  busy?: () => boolean;
};
export function PlanarSurface({ camera, pixels, leftPan, busy, children, ...props }: Props) {
  const { ref, drag, frame, setFrame, finish, setPanning } = camera;
  const latest = useRef(camera);
  useLayoutEffect(() => {
    latest.current = camera;
  });
  useLayoutEffect(() => {
    const el = ref.current!;
    const observer = new ResizeObserver(([entry]) => {
      const { width: x, height: y } = entry.contentRect;
      if (x > 0 && y > 0) latest.current.setSize({ x, y });
    });
    observer.observe(el);
    function wheel(e: WheelEvent) {
      if ((e.target as Element).closest("foreignObject")) return;
      e.preventDefault();
      e.stopPropagation();
      const r = el.getBoundingClientRect();
      const d = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? r.height : 1);
      latest.current.zoom(Math.exp(-Math.max(-500, Math.min(500, d)) * 0.0016), {
        x: e.clientX - r.left,
        y: e.clientY - r.top,
      });
    }
    function blur() {
      latest.current.finish(false);
    }
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape" && !e.isComposing && latest.current.finish(false)) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    }
    el.addEventListener("wheel", wheel, { passive: false });
    window.addEventListener("blur", blur);
    window.addEventListener("keydown", escape, true);
    return () => {
      observer.disconnect();
      el.removeEventListener("wheel", wheel);
      window.removeEventListener("blur", blur);
      window.removeEventListener("keydown", escape, true);
      drag.current = undefined;
    };
  }, []);
  const end = (e: PointerEvent<SVGSVGElement>, commit: boolean) => {
    if (finish(commit, e.pointerId)) e.stopPropagation();
  };
  return (
    <svg
      {...props}
      ref={ref}
      data-viewport="2d"
      data-panning={camera.panning || undefined}
      viewBox={pixels ? undefined : camera.viewBox}
      onPointerDownCapture={(e) => {
        if (drag.current) {
          e.stopPropagation();
          return;
        }
        if (
          busy?.() ||
          !(e.button === 1 || (leftPan && e.button === 0)) ||
          (e.target as Element).closest("foreignObject")
        )
          return;
        e.preventDefault();
        e.stopPropagation();
        drag.current = { id: e.pointerId, at: { x: e.clientX, y: e.clientY }, start: frame };
        e.currentTarget.setPointerCapture(e.pointerId);
        setPanning(true);
      }}
      onPointerMoveCapture={(e) => {
        const d = drag.current;
        if (!d || e.pointerId !== d.id) return;
        e.stopPropagation();
        setFrame({
          ...d.start,
          pan: { x: d.start.pan.x + e.clientX - d.at.x, y: d.start.pan.y + e.clientY - d.at.y },
        });
      }}
      onPointerUpCapture={(e) => end(e, true)}
      onLostPointerCaptureCapture={(e) => end(e, false)}
      onPointerCancelCapture={(e) => end(e, false)}
      onAuxClick={(e) => e.preventDefault()}
    >
      {children}
    </svg>
  );
}

// One path per style batch. Identity and pick callbacks stay with the scene adapter.
export const PlanarPath = memo(function PlanarPath(props: SVGProps<SVGPathElement>) {
  return <path vectorEffect="non-scaling-stroke" {...props} />;
});

export type PlanarBatch = {
  id: string;
  lines: string;
  stroke: string;
  width: number;
  dash?: string;
  fill?: string;
  opacity?: number;
  // When the optional instanced line pass is active only analytic paths remain in SVG.
  curves?: string;
};
export const PlanarScene = memo(function PlanarScene({
  batches,
  locate,
}: {
  batches: PlanarBatch[];
  locate?: (id: string) => void;
}) {
  return (
    <>
      {batches.map((b) => (
        <g
          key={b.id}
          fill="none"
          stroke={b.stroke}
          strokeWidth={b.width}
          strokeDasharray={b.dash}
          onClick={locate ? () => locate(b.id) : undefined}
        >
          {b.fill && <PlanarPath d={b.fill} stroke="none" fill={b.stroke} fillOpacity={b.opacity} />}
          {b.curves !== undefined && <PlanarPath className="drawing-ink-curves" d={b.curves} />}
          <PlanarPath
            className={b.curves === undefined ? undefined : "drawing-ink-all"}
            data-ink={b.id}
            d={b.lines}
          />
        </g>
      ))}
    </>
  );
});
