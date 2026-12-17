import assert from "node:assert/strict";
import { createServer } from "vite";
const server = await createServer({
  appType: "custom",
  logLevel: "silent",
  server: { middlewareMode: true },
});
try {
  const { planarTransform, zoomAt } = await server.ssrLoadModule("/src/cad/viewport2d/planar-viewport.tsx");
  const frame = { bounds: { x: -23, y: 6, width: 420, height: 297 }, pan: { x: 15, y: -17 }, factor: 3 };
  for (const size of [
    { x: 1000, y: 302 },
    { x: 420, y: 1024 },
  ])
    for (const at of [
      { x: 45, y: 120 },
      { x: 0, y: 0 },
    ]) {
      const p = planarTransform(frame, size).world(at);
      const result = planarTransform(zoomAt(frame, size, 2, at), size).pixel(p);
      assert.ok(Math.hypot(result.x - at.x, result.y - at.y) < 1e-9);
    }
} finally {
  await server.close();
}
