import assert from "node:assert/strict";
import { createServer } from "vite";
import { PerspectiveCamera, Vector3, Matrix4 } from "three";

const server = await createServer({
  appType: "custom",
  logLevel: "silent",
  server: { middlewareMode: true },
});
try {
  const { paneRect, within, matchesPath } = await server.ssrLoadModule("/src/viewport/viewport-partition.ts");
  const { orientInOccurrence, followOccurrence } = await server.ssrLoadModule(
    "/src/viewport/occurrence-camera.ts",
  );
  const segment = { instanceId: "a", ownerDocumentId: "root", referencedDocumentId: "p" };
  const path = { rootDocumentId: "root", canonical: "a", segments: [segment] };
  assert.equal(
    matchesPath(path, {
      ...path,
      segments: [{ ...segment, resolvedVersionId: "rev2", instanceName: "new" }],
    }),
    true,
  );
  assert.equal(
    matchesPath(path, { ...path, segments: [{ ...segment, referencedDocumentId: "other" }] }),
    false,
  );
  assert.ok(within("a/b", "a"));
  assert.ok(!within("a1/b", "a"));
  for (const axis of ["columns", "rows"]) {
    const layout = { axis, ratio: 0.32 };
    const a = paneRect(1003, 779, layout),
      b = paneRect(1003, 779, layout, true);
    assert.equal(a.clientWidth * a.clientHeight + b.clientWidth * b.clientHeight, 1003 * 779);
    assert.equal(b.x + b.clientWidth, 1003);
    assert.equal(b.y + b.clientHeight, 779);
  }
  const camera = new PerspectiveCamera(60, 1, 0.01, 1000);
  camera.position.set(0, 0, 10);
  const center = new Vector3();
  const pose = new Matrix4().makeRotationY(Math.PI / 2);
  orientInOccurrence(camera, center, pose);
  assert.ok(camera.position.distanceTo(new Vector3(10, 0, 0)) < 1e-7);
  const next = new Matrix4().makeTranslation(0, 20, 0);
  followOccurrence(camera, center, pose, next);
  assert.ok(center.distanceTo(new Vector3(0, 20, 0)) < 1e-7);
  assert.ok(camera.position.distanceTo(new Vector3(0, 20, 10)) < 1e-7);
} finally {
  await server.close();
}
