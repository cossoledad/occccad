import type { Artifact, DocumentView, MeshData } from "../../types";
import type { DecodedVisual } from "./mesh-glb";
import { VisualDecoder } from "./visual-decoder";
import { applyVisualDelta, VISUAL_DELTA_TYPE } from "./visual-delta";
import type { VisualPrecision } from "./visual-precision";
type LoadedVisual = {decoded: DecodedVisual; buffer?: ArrayBuffer; contours?:Promise<void>};
type RawBase = {buffer: ArrayBuffer; path: string; digest: string};
const apiBaseURL = (import.meta.env?.VITE_API_BASE_URL ?? "").replace(/\/$/, "");

export type DisplayArtifact = Artifact & {
    mesh: MeshData;
    previousSurface?: WeakRef<MeshData>;
};
export type DisplayDocumentView = Omit<DocumentView, "artifact" | "artifacts"> & {
    artifact?: DisplayArtifact;
    artifacts?: Record<string, DisplayArtifact>;
};
// One authenticated workbench owns the decoded working set. No geometry enters query state.
export class VisualRepository {
    private entries = new Map<string, Promise<LoadedVisual>>();
    private leases = new Set<Set<string>>();
    private loads = new Map<string, AbortController>();
    private resident = new Map<string, LoadedVisual>();
    private counters = {downloads:0,decodes:0};
    private decoder = new VisualDecoder();
    private bases = new Map<string, RawBase>();
    private generation = 0;
    private latest = new Map<string, number>();
    private surfaces = new Map<string, WeakRef<MeshData>>();
    private abort = new AbortController();
    // Only a completed, verified preview crosses the cancellation boundary.
    // Keep at most one; pending downloads remain owned by their preview.
    private reusablePreview?: { key: string; loaded: LoadedVisual };
    constructor(private readonly owner?: VisualRepository, private readonly precision?: VisualPrecision) {}
    previewRepository(): VisualRepository { return new VisualRepository(this, this.precision); }
    clearReusablePreview(): void { this.reusablePreview = undefined; }
    private variant(a: Artifact): VisualPrecision | undefined {
        const ref = a.representations.VISUAL;
        return a.representations.BREP && (!ref?.url || ref.url.startsWith("/api/documents/")) &&
            (a.visualization?.precision ?? "fine") !== this.precision ? this.precision : undefined;
    }
    private key(a: Artifact): string {
        const ref = a.representations.VISUAL;
        return JSON.stringify([ref?.schemaVersion,ref?.objectId,ref?.digest,this.variant(a),this.variant(a)?a.geometryKey:undefined]);
    }
    async hydrate(view: DocumentView, valid:()=>boolean=()=>true): Promise<DisplayDocumentView> {
        const load = async (a: Artifact): Promise<DisplayArtifact> => {
            if(!valid()||this.abort.signal.aborted)throw new DOMException("Display canceled","AbortError")
            const ref = a.representations.VISUAL;
            if (!ref)
                throw new Error("Missing visual artifact");
            if (ref.schemaVersion !== 2 || ref.contentType !== "model/gltf-binary")
                throw new Error("Unsupported visual artifact contract");
            if (!ref.url && !/^[a-f0-9]{64}$/.test(ref.digest))
                throw new Error("Invalid visual artifact digest");
            const key = this.key(a);
            const variant = this.variant(a);
            const sourcePath = ref.url ?? `/api/documents/${encodeURIComponent(view.document.id)}/representations/${encodeURIComponent(ref.objectId)}?versionId=${encodeURIComponent(view.document.versionId)}`;
            const path = variant ? `${sourcePath}${sourcePath.includes("?") ? "&" : "?"}precision=${variant}&geometryKey=${encodeURIComponent(a.geometryKey)}` : sourcePath;
            const scope = `${view.document.id}:${a.bodyId ?? a.result?.featureId ?? "part"}`;
            const generation = ++this.generation;
            if (!this.owner) this.latest.set(scope, generation);
            let pending = this.entries.get(key);
            const reuse = (this.owner ?? this).reusablePreview;
            if (!pending && reuse?.key === key) {
                pending = Promise.resolve(reuse.loaded);
                this.entries.set(key, pending);
            }
            if (!pending) {
                const controller=new AbortController()
                this.loads.set(key,controller)
                this.counters.downloads++
                pending = (async () => {
                    const base = (this.owner ?? this).bases.get(scope);
                    const delta = !variant && base && base.digest !== ref.digest && ref.size >= 4096 && ref.size <= 64*1024*1024 && globalThis.crypto?.subtle && path.startsWith(`/api/documents/${encodeURIComponent(view.document.id)}/representations/`);
                    const requestPath = delta ? `${path}${path.includes('?') ? '&' : '?'}base=${encodeURIComponent(base.path)}` : path;
                    let response = await fetch(requestPath.startsWith("/") ? `${apiBaseURL}${requestPath}` : requestPath, { credentials: "include", signal: controller.signal, headers: delta ? {Accept: `${VISUAL_DELTA_TYPE}, model/gltf-binary`} : undefined });
                    // The optional base may have expired or lost authorization
                    // while the target remains valid. Retry only the full target.
                    if (delta && [400,403,404,409,410].includes(response.status)) response = await fetch(path.startsWith("/") ? `${apiBaseURL}${path}` : path, {credentials: "include", signal: controller.signal});
                    if (!response.ok)
                        throw new Error(`Display artifact download failed (${response.status})`);
                    const digest = variant ? /^"([a-f0-9]{64})"$/.exec(response.headers.get("ETag") ?? "")?.[1] : ref.digest;
                    if (variant && !digest) throw new Error("Missing display variant digest");
                    const size = variant ? Number(response.headers.get("Content-Length")) : ref.size;
                    let buffer = await response.arrayBuffer();
                    if (response.headers.get('Content-Type')?.split(';')[0] === VISUAL_DELTA_TYPE) {
                        if (!delta || !base) throw new Error('Unrequested visual delta');
                        buffer = applyVisualDelta(base.buffer, buffer, base.digest, ref.digest, ref.size);
                    }
                    if (buffer.byteLength !== size)
                        throw new Error("Display artifact size mismatch");
                    // Mock URLs are local authored fixtures; persistent references always carry SHA-256.
                    if (digest && /^[a-f0-9]{64}$/.test(digest) && globalThis.crypto?.subtle) {
                        const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", buffer)), b => b.toString(16).padStart(2, "0")).join("");
                        if (hash !== digest)
                            throw new Error("Display artifact digest mismatch");
                    }
                    this.counters.decodes++;
                    const result = await (this.owner ?? this).decoder.decode(buffer, !this.owner, controller.signal);
                    if (controller.signal.aborted) throw new DOMException("Preview canceled", "AbortError");
                    return result;
                })();
                this.entries.set(key, pending);
                pending.catch(() => { if (this.entries.get(key) === pending)
                    {this.entries.delete(key);this.loads.delete(key)} });
            }
            const loaded = await pending, decoded = loaded.decoded;
            if (this.abort.signal.aborted||this.entries.get(key)!==pending) throw new DOMException("Display canceled", "AbortError");
            this.resident.set(key, loaded);
            if ((a.representations.NAMING || decoded.association?.geometryId) && decoded.association?.geometryId !== a.geometryId) throw new Error("Visual geometry identity mismatch");
            if ((a.visualNamingDigest || a.representations.NAMING?.digest || decoded.association?.namingDigest) && decoded.association?.namingDigest !== (a.visualNamingDigest ?? a.representations.NAMING?.digest)) throw new Error("Visual Naming digest mismatch");
            if (variant && decoded.visualization?.precision !== variant) throw new Error("Visual precision mismatch");
            let previousSurface:WeakRef<MeshData>|undefined;
            if (!this.owner && this.latest.get(scope) === generation) {
                const previous = this.surfaces.get(scope);
                if (previous && previous.deref() !== decoded.mesh) previousSurface = previous;
                this.surfaces.delete(scope);
                this.surfaces.set(scope, new WeakRef(decoded.mesh));
                if (this.surfaces.size > 512) this.surfaces.delete(this.surfaces.keys().next().value!);
            }
            if(!this.owner && !decoded.mesh.contourIncidence && decoded.mesh.buffers?.indices.length){
                loaded.contours??=this.decoder.prepareContours(decoded.mesh,this.loads.get(key)?.signal??this.abort.signal).then(graph=>{
                    if(graph&&!decoded.mesh.contourIncidence)Object.defineProperty(decoded.mesh,'contourIncidence',{value:graph});
                }).catch(error=>{loaded.contours=undefined;throw error;});
                await loaded.contours;
                if (this.abort.signal.aborted || this.entries.get(key) !== pending) throw new DOMException("Display canceled","AbortError");
            }
            if (this.owner) this.owner.reusablePreview = {key, loaded};
            else if (!variant && this.latest.get(scope) === generation && a.representationKind === 'PERSISTENT' && loaded.buffer && loaded.buffer.byteLength <= 64*1024*1024 && /^[a-f0-9]{64}$/.test(ref.digest)) {
                const basePath = new URL(path, 'http://display.local');
                if (basePath.origin === 'http://display.local' && basePath.searchParams.has('versionId') && !basePath.searchParams.has('previewId')) {
                    this.bases.delete(scope);
                    this.bases.set(scope, {buffer: loaded.buffer, path, digest: ref.digest});
                    let bytes = 0; for (const base of this.bases.values()) bytes += base.buffer.byteLength;
                    while (bytes > 64*1024*1024) {const oldest = this.bases.keys().next().value!; bytes -= this.bases.get(oldest)!.buffer.byteLength; this.bases.delete(oldest);}
                }
            }
            return { ...a, mesh: decoded.mesh,previousSurface, visualization: decoded.visualization ?? a.visualization };
        };
        const artifact = view.artifact ? await load(view.artifact) : undefined;
        const artifacts: Record<string, DisplayArtifact> = {};
        // Bound simultaneous downloads/decodes independently of occurrence count.
        const entries = Object.entries(view.artifacts ?? {});
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(4, entries.length) }, async () => { while (next < entries.length) {
            const [key, a] = entries[next++];
            artifacts[key] = await load(a);
        } }));
        return { ...view, artifact, artifacts };
    }
    // Reserve the entire frame before starting bounded asynchronous loads.
    // A superseded frame may release its claim while another is still decoding.
    acquire(views: DocumentView[], include?: (artifact: Artifact) => boolean): () => void {
        const lease = new Set<string>();
        for (const view of views)
            for (const a of [...(view.artifact ? [view.artifact] : []), ...Object.values(view.artifacts ?? {})])
                if (!include || include(a)) lease.add(this.key(a));
        this.leases.add(lease);
        return () => {
            if (!this.leases.delete(lease)) return;
            const retained = new Set<string>();
            for (const consumer of this.leases) for (const key of consumer) retained.add(key);
            for (const key of this.entries.keys())
                if (!retained.has(key)) {
                    this.loads.get(key)?.abort();
                    this.loads.delete(key);
                    this.entries.delete(key);
                    this.resident.delete(key);
                }
        };
    }
    statistics() {
        const buffers = new Set<ArrayBufferLike>();
        const add = (value: unknown) => {
            if (ArrayBuffer.isView(value)) buffers.add(value.buffer);
            else if (value instanceof ArrayBuffer) buffers.add(value);
        };
        for (const { decoded, buffer } of this.resident.values()) {
            add(buffer);
            Object.values(decoded.mesh.buffers ?? {}).forEach(add);
            Object.values(decoded.mesh.contourIncidence ?? {}).forEach(add);
            Object.values(decoded.mesh.edgeProfile ?? {}).forEach(add);
        }
        for (const base of this.bases.values()) add(base.buffer);
        return {
            ...this.counters,
            leases: this.leases.size,
            entries: this.entries.size,
            buffers: buffers.size,
            bufferBytes: [...buffers].reduce((n, b) => n + b.byteLength, 0),
        };
    }
    dispose(): void {
        this.abort.abort()
        for(const controller of this.loads.values())controller.abort()
        this.loads.clear();this.leases.clear();this.resident.clear()
        this.decoder.dispose(); this.entries.clear(); this.bases.clear(); this.latest.clear(); this.surfaces.clear(); this.clearReusablePreview();
    }
}
