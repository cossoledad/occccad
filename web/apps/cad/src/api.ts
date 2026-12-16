import {contextCommand,contextEditScope,acceptedContextView} from "./api/context-edit-scope";
import {useUIPreferences} from "./state/ui-preferences";
import {documentRegistry} from "./cad/document/document-registry";
import type { Artifact, Feature, FeatureInput, AssemblyGeometryRef, AssemblySolveManifestResult, AuditEvent, CommandPreview, ContextCatalog, DocumentPage, DocumentProperties, DocumentScope, DocumentSummary, DocumentView, FolderSummary, HistoryEntry, InstancePath, Job, ProductDesignSession, ProductUpdatePlan, ShareGrant, SketchOperation, Team, ToolbarCatalog, TopologyElementProperties, User, Vec3 } from "./types";
import { realtime } from "./api/realtime-client";
import { CommandPreviewIdentities } from "./api/command-preview-identity";
const previewIdentities = new CommandPreviewIdentities();
import { randomUUID } from "./utils/random-uuid";
import { clientPerformanceSnapshot, recordClientPerformance, measureClientRequest } from "./utils/performance";
import type { AssemblyInteractionBegin, AssemblyInteractionUpdate } from "./cad/assembly/assembly-interaction";
import type { AssemblyConflictRequest } from "./cad/assembly/assembly-conflict";

const apiBaseURL = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");
export const apiURL = (path: string): string => `${apiBaseURL}${path}`;

const workspaceSessionID = (() => {
  if (typeof sessionStorage === "undefined") return "server-render";
  const created = randomUUID();
  try {
    const key = "occccad.workspace-session-id";
    const existing = sessionStorage.getItem(key);
    if (existing) return existing;
    sessionStorage.setItem(key, created);
  } catch { /* Storage is optional; keep one ID for this loaded page. */ }
  return created;
})();

const cookie = (name: string): string => decodeURIComponent(document.cookie.split("; ")
  .find((item) => item.startsWith(`${name}=`))?.split("=").slice(1).join("=") ?? "");
const workspaceHeaders = (): Record<string, string> => ({ "X-OCCCCAD-Workspace-ID": workspaceSessionID });
const mutationHeaders = (method = "GET"): Record<string, string> =>
  method === "GET" || method === "HEAD" ? {} : { "X-CSRF-Token": cookie("occccad_csrf") };

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string,
    readonly phase?: string, readonly retryable = false, readonly diagnosticId?:string,readonly requestId?:string,readonly dependency?:import("./cad/command/dependency-block").DependencyBlock) {
    super(message);
    this.name = "ApiError";
  }
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const started = performance.now();
  let status = 0, serverTiming = "";
  try {
    const response = await fetch(apiURL(path), {
      ...init, credentials: "include",
      headers: { "Content-Type": "application/json", ...mutationHeaders(init?.method), ...init?.headers },
    });
    status = response.status;
    serverTiming = response.headers.get("Server-Timing") ?? "";
    const body = await response.json().catch(() => ({})) as {
      error?: string; code?: string; phase?: string; retryable?: boolean; diagnosticId?: string; dependency?:import("./cad/command/dependency-block").DependencyBlock;
    };
    if (!response.ok) throw new ApiError(body.error ?? `HTTP ${response.status}`, response.status,
      body.code, body.phase, Boolean(body.retryable), body.diagnosticId, response.headers.get("X-Request-ID") ?? undefined,body.dependency);
    return body as T;
  } finally {
    recordClientPerformance({ name: `${init?.method ?? "GET"} ${path.split("?")[0]}`,
      durationMs: performance.now() - started, status, serverTiming, at: new Date().toISOString() });
  }
}

async function requestDocumentView(path:string,init?:RequestInit):Promise<DocumentView> {
 return documentRegistry.validate(await request<DocumentView>(path,init));
}

const requestId = (): string => randomUUID();

async function downloadDiagnosticBundle(documentId: string, command: Record<string, unknown>, errorMessage: string): Promise<void> {
  return measureClientRequest("HTTP downloadDiagnosticBundle", async () => {
    const response = await fetch(apiURL(`/api/documents/${documentId}/diagnostic-bundles`), {
      method: "POST", credentials: "include",
      headers: { "Content-Type": "application/json", ...mutationHeaders("POST"), "X-Request-ID": requestId() },
      body: JSON.stringify({
        failedCommand: command, error: errorMessage,
        client: { generatedAt: new Date().toISOString(), page: window.location.href,
          userAgent: navigator.userAgent, language: navigator.language,
          performance: clientPerformanceSnapshot() },
      }),
    });
    if (!response.ok) throw new Error(`diagnostic export failed with HTTP ${response.status}`);
    const blob = await response.blob();
    const disposition = response.headers.get("Content-Disposition") ?? "";
    const filename = disposition.match(/filename="([^"]+)"/)?.[1] ?? `occccad-diagnostic-${documentId}.json`;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob); link.download = filename;
    document.body.appendChild(link); link.click(); link.remove();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 0);
  });
}

async function downloadAssemblyDiagnostic(documentId: string): Promise<void> {
  return measureClientRequest("HTTP downloadAssemblyDiagnostic", async () => {
    const response = await fetch(apiURL(`/api/documents/${documentId}/assembly-diagnostic`), { credentials: "include" });
    if (!response.ok) {
      const value = await response.json().catch(() => ({}));
      throw new Error(value.error ?? `3dreplay download failed: HTTP ${response.status}`);
    }
    const blob = await response.blob();
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = response.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "assembly.3dreplay";
    document.body.appendChild(link); link.click(); link.remove();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 0);
  });
}

async function bindingPreview(documentId:string, input:Record<string,unknown>, signal?:AbortSignal):Promise<CommandPreview>{
 const {type:_type,interactionId:_interaction,...body}=input;
 const result=await request<{commandPreview:CommandPreview}>(`/api/documents/${documentId}/context-bindings?preview=true`,{method:'POST',body:JSON.stringify(body),signal});
 const preview=result.commandPreview;
 for(const representation of Object.values(preview.artifact?.representations??{})) representation.url=apiURL(`/api/documents/${documentId}/representations/${representation.objectId}?previewId=${encodeURIComponent(preview.previewId)}&versionId=${encodeURIComponent(preview.baseVersionId)}`);
 return preview;
}
async function executeDocumentCommand(documentId: string, command: Record<string, unknown>): Promise<DocumentView> {
	const commandWithID: Record<string, unknown> = { requestId: previewIdentities.requestFor(documentId, command.previewId) ?? requestId(), ...contextCommand(documentId,command) };
	try {
        if(command.type==='CREATE_PRODUCT_CONTEXT_BINDING'){
         const {type:_type,interactionId:_interaction,...body}=commandWithID;
         return await requestDocumentView(`/api/documents/${documentId}/context-bindings`,{method:'POST',body:JSON.stringify(body)});
        }
        const scope=commandWithID.rootProductDocumentId&&commandWithID.instancePath?{rootProductDocumentId:String(commandWithID.rootProductDocumentId),instancePath:commandWithID.instancePath as import("./types").InstancePath}:undefined;
        const updated=documentRegistry.validate(await realtime.executeCommand(documentId, commandWithID));
        return scope?acceptedContextView(updated,await restApi.getDocument(scope.rootProductDocumentId),scope.instancePath.canonical):updated;
	} catch (cause) {
		const error = cause instanceof Error ? cause : new Error(String(cause));
 Object.assign(error,{requestId:String(commandWithID.requestId)});
		if (error.message.includes("sketch solve")) void downloadDiagnosticBundle(documentId, commandWithID, error.message).catch(() => undefined);
		throw error;
	}
}

export type ExportFormat = "STEP" | "BREP" | "PDF" | "DXF";
export const restApi = {
 surfaceSupports:(id:string,revisionId:string,inputs:import("./types").GeometricInput[],signal?:AbortSignal)=>request<{input:import("./types").GeometricInput;geometryKey?:string;localId?:number}[][]>(`/api/documents/${id}/surface-supports`,{method:"POST",body:JSON.stringify({revisionId,inputs}),signal}),
 bindTopologySelection:(id:string,input:{sourceVersionId:string;geometryKey:string;kind:"EDGE"|"FACE"|"VERTEX";localId:number})=>request<import("./types").PersistentSelection>(`/api/documents/${id}/persistent-selections/bind`,{method:"POST",body:JSON.stringify(input)}),
  session: () => request<{ user: User; authenticationMode: string }>("/api/session"),
	toolbarCatalog: () => request<ToolbarCatalog>("/api/ui/toolbars"),
  login: (email: string, password: string) => request<{ user: User }>("/api/auth/login", {
    method: "POST", body: JSON.stringify({ email, password }),
  }),
  register: (email: string, displayName: string, password: string) => request<{ user: User; message: string }>("/api/auth/register", {
    method: "POST", body: JSON.stringify({ email, displayName, password }),
  }),
  logout: () => request<void>("/api/auth/logout", { method: "POST" }),
  changePassword: (currentPassword: string, newPassword: string) => request<{ message: string }>("/api/auth/change-password", {
    method: "POST", body: JSON.stringify({ currentPassword, newPassword }),
  }),
  adminUsers: async (query = "", status = ""): Promise<User[]> => {
    const parameters = new URLSearchParams(); if (query) parameters.set("q", query); if (status) parameters.set("status", status);
    return (await request<{ users: User[] }>(`/api/admin/users?${parameters}`)).users;
  },
  adminStats: () => request<{ users: number; pending: number; activeSessions: number; documents: number }>("/api/admin/stats"),
  adminCreateUser: (input: { email: string; displayName: string; password: string; platformRole: string; status: string }) =>
    request<User>("/api/admin/users", { method: "POST", body: JSON.stringify(input) }),
  adminUpdateUser: (id: string, input: { displayName: string; platformRole: string; status: string }) =>
    request<User>(`/api/admin/users/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
  adminDisableUser: async (id: string): Promise<void> => { await request<void>(`/api/admin/users/${id}`, { method: "DELETE" }); },
  adminResetPassword: (id: string, password: string) => request<{ message: string }>(`/api/admin/users/${id}/reset-password`, {
    method: "POST", body: JSON.stringify({ password }),
  }),
  listUsers: async (): Promise<User[]> => (await request<{ users: User[] }>("/api/users")).users,
  listTeams: async (): Promise<Team[]> => (await request<{ teams: Team[] }>("/api/teams")).teams,
  listShares: async (type: "documents" | "folders", id: string): Promise<ShareGrant[]> =>
    (await request<{ grants: ShareGrant[] }>(`/api/${type}/${id}/shares`)).grants,
  share: (type: "documents" | "folders", id: string, subjectType: "USER" | "TEAM", subjectId: string, role: "VIEWER" | "EDITOR") =>
    request<ShareGrant>(`/api/${type}/${id}/shares`, { method: "POST", body: JSON.stringify({ subjectType, subjectId, role }) }),
  unshare: async (type: "documents" | "folders", id: string, grantId: string): Promise<void> => {
    return measureClientRequest("HTTP unshare", async () => {
      const response = await fetch(apiURL(`/api/${type}/${id}/shares/${grantId}`), { method: "DELETE", credentials: "include", headers: mutationHeaders("DELETE") });
      if (!response.ok) throw new Error((await response.json().catch(() => ({})) as { error?: string }).error ?? `HTTP ${response.status}`);
    });
  },
  listAudit: async (documentId: string): Promise<AuditEvent[]> =>
    (await request<{ events: AuditEvent[] }>(`/api/audit?documentId=${encodeURIComponent(documentId)}`)).events,
  health: () => request<{ status: string; occtVersion: string }>("/api/health"),
  listDocuments: async (options: {
    scope?: DocumentScope; query?: string; type?: string; folderId?: string;
    recent?: boolean; shared?: boolean; allFolders?: boolean; sort?: "updated" | "name" | "created" | "recent"; limit?: number; offset?: number;
    includeHistory?: boolean;
  } = {}, signal?: AbortSignal): Promise<DocumentPage> => {
    const parameters = new URLSearchParams({ scope: options.scope ?? "active" });
    const { query = "", type = "", folderId = "" } = options;
    if (query) parameters.set("q", query);
    if (type) parameters.set("type", type);
    if (folderId) parameters.set("folderId", folderId);
    if (options.recent) parameters.set("recent", "true");
    if (options.shared) parameters.set("shared", "true");
    if (options.allFolders) parameters.set("allFolders", "true");
    if (options.sort) parameters.set("sort", options.sort);
    parameters.set("limit", String(options.limit ?? 50));
    parameters.set("offset", String(options.offset ?? 0));
    parameters.set("includeHistory", String(options.includeHistory ?? false));
    return request<DocumentPage>(`/api/documents?${parameters}`, { signal });
  },
  listOpenDocuments: async (): Promise<DocumentSummary[]> =>
    (await request<{ documents: DocumentSummary[] }>("/api/open-documents", { headers: workspaceHeaders() })).documents,
  openDocument: (id: string) => requestDocumentView(`/api/open-documents/${id}`, {
    method: "POST", headers: workspaceHeaders(),
  }),
  closeOpenDocument: async (id: string): Promise<void> => {
    return measureClientRequest("HTTP closeOpenDocument", async () => {
      const response = await fetch(apiURL(`/api/open-documents/${id}`), {
        method: "DELETE", credentials: "include", headers: { ...mutationHeaders("DELETE"), ...workspaceHeaders() },
    });
    if (!response.ok) {
      const value = await response.json().catch(() => ({})) as { error?: string };
      throw new Error(value.error ?? `HTTP ${response.status}`);
    }
    });
  },
  listFolders: async (parentId = "", shared = false): Promise<FolderSummary[]> => {
    const parameters = new URLSearchParams();
    if (parentId) parameters.set("parentId", parentId);
    if (shared) parameters.set("shared", "true");
    return (await request<{ folders: FolderSummary[] }>(`/api/folders?${parameters}`)).folders;
  },
  listTrashedFolders: async (): Promise<FolderSummary[]> =>
    (await request<{ folders: FolderSummary[] }>("/api/folders?scope=trash")).folders,
  folderBreadcrumbs: async (id: string): Promise<FolderSummary[]> =>
    (await request<{ folders: FolderSummary[] }>(`/api/folders/${id}/breadcrumbs`)).folders,
  createFolder: (name: string, description: string, parentId?: string) =>
    request<FolderSummary>("/api/folders", {
      method: "POST", body: JSON.stringify({ name, description, parentId: parentId || null }),
    }),
  updateFolder: (id: string, name: string, description: string) =>
    request<FolderSummary>(`/api/folders/${id}`, {
      method: "PATCH", body: JSON.stringify({ name, description }),
    }),
  deleteFolder: async (id: string): Promise<void> => {
    return measureClientRequest("HTTP deleteFolder", async () => {
      const response = await fetch(apiURL(`/api/folders/${id}`), { method: "DELETE", credentials: "include", headers: mutationHeaders("DELETE") });
      if (!response.ok) {
        const value = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(value.error ?? `HTTP ${response.status}`);
      }
    });
  },
  restoreFolder: async (id: string): Promise<void> => {
    return measureClientRequest("HTTP restoreFolder", async () => {
      const response = await fetch(apiURL(`/api/folders/${id}/restore`), { method: "POST", credentials: "include", headers: mutationHeaders("POST") });
      if (!response.ok) {
        const value = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(value.error ?? `HTTP ${response.status}`);
      }
    });
  },
  getDocument: (id: string) => requestDocumentView(`/api/documents/${id}`),
  getProductDesignSession: (id:string, activePath="") => request<ProductDesignSession>(`/api/documents/${id}/design-session?activePath=${encodeURIComponent(activePath)}`),
  getContextCatalog: (id:string, activePath:string, expectedType="") => request<ContextCatalog>(`/api/documents/${id}/context-catalog?activePath=${encodeURIComponent(activePath)}&expectedType=${encodeURIComponent(expectedType)}`),
  createProductContextBinding: (id:string, input:{name?:string;contextInputName?:string;contextInputId?:string;owningInstancePath:InstancePath;
      sourceInstancePath:InstancePath;publicationId:string;publicationType?:string;targetKind:string;targetId:string;
      required?:boolean;referenceMode?:"FOLLOW_HEAD"|"FOLLOW_WORKSPACE_WITH_ACCEPT"|"PINNED"}) =>
    requestDocumentView(`/api/documents/${id}/context-bindings`, {method:"POST", body:JSON.stringify({requestId:requestId(),...input})}),
  createPartComponent: (id:string, input:{name?:string;description?:string;targetProductInstancePath?:InstancePath}) =>
    requestDocumentView(`/api/documents/${id}/part-components`, {method:"POST",
      body:JSON.stringify({requestId:requestId(),placementMode:"PRODUCT_ORIGIN",defaultAppearance:{...useUIPreferences.getState().creationDefaults.solid},...input})}),
  getProductUpdatePlan: (id:string) => request<ProductUpdatePlan>(`/api/documents/${id}/product-update-plan`),
  acceptProductUpdatePlan: (id:string,digest:string) => requestDocumentView(`/api/documents/${id}/product-update-plan/accept`,
    {method:"POST",body:JSON.stringify({requestId:requestId(),digest})}),
  replayProductSolveManifest: (id:string,digest:string) => request<unknown>(`/api/documents/${id}/solve-manifests/${encodeURIComponent(digest)}/replay`,
    {method:"POST",body:JSON.stringify({requestId:requestId()})}),
  getProductSolveResult: (id:string,solveRequestId:string) => request<AssemblySolveManifestResult>(
    `/api/documents/${id}/solve-results?requestId=${encodeURIComponent(solveRequestId)}`),
  shapeQuality:(id:string,input:{revisionId:string;input:import('./types').GeometricInput;sampleCount:number},signal?:AbortSignal)=>request<import('./cad/analysis/shape-quality').ShapeQualityReport>(`/api/documents/${id}/shape-quality`,{method:'POST',body:JSON.stringify(input),signal}),
  drawingSource: (id:string,signal?:AbortSignal) => request<Pick<DocumentSummary,"id"|"name"|"type"|"versionId">>(`/api/documents/${id}/drawing-source`,{signal}),
  drawingMounts: (id:string,signal?:AbortSignal) => request<Pick<DocumentSummary,"id"|"name"|"type"|"versionId">[]>(`/api/documents/${id}/drawing-mounts`,{signal}),
  editDrawingMount: (partId:string,drawingId:string,mounted:boolean) => request<{mounted:boolean}>(`/api/documents/${partId}/drawing-mounts`,{method:"POST", body:JSON.stringify({requestId: requestId(),drawingId,mounted})}),
  drawingSuggestions:(id:string,revisionId:string,direction:string,suggestions:number,signal?:AbortSignal)=>request<import("./features/drawing/projection").SuggestionPage>(`/api/documents/${id}/drawing-projection`,{method:"POST",body:JSON.stringify({revisionId,direction,suggestions}),signal}),
  previewPartProjection:(id:string,revisionId:string,direction:string,signal?:AbortSignal)=>request<import("./features/drawing/projection").Projection>(`/api/documents/${id}/drawing-projection`,{method:"POST",body:JSON.stringify({revisionId,direction}),signal}),
  measure:(id:string,input:{revisionId:string;definition:import('./cad/measurement/measurement').Measurement},signal?:AbortSignal)=>request<import('./cad/measurement/measurement').MeasurementReport>(`/api/documents/${id}/measure`,{method:'POST',body:JSON.stringify(input),signal}),
  analyzeSpatial:(id:string,input:{revisionId:string;definition:import("./cad/assembly/spatial-analysis").SpatialAnalysis},signal?:AbortSignal)=>request<import("./cad/assembly/spatial-analysis").SpatialReport>(`/api/documents/${id}/spatial-analysis`,{method:"POST",body:JSON.stringify(input),signal}),
  getSpatialResult:(id:string,rev:string,analysisId:string,signal?:AbortSignal)=>request<import("./cad/assembly/spatial-analysis").SpatialReport>(`/api/documents/${id}/spatial-analyses/${analysisId}/result?revisionId=${encodeURIComponent(rev)}`,{signal}),
  analyzeStaticInterference:(id:string,input:import("./cad/assembly/static-interference").StaticInterferenceInput,signal?:AbortSignal)=>request<import("./cad/assembly/static-interference").StaticInterferenceReport>(`/api/documents/${id}/static-interference`,{method:"POST",body:JSON.stringify(input),signal}),
  analyzeMechanism:(id:string,revisionId:string,mechanismId:string,numerical:boolean,signal?:AbortSignal)=>request<import("./cad/assembly/mechanism-analysis").MechanismAnalysis>(`/api/documents/${id}/mechanism-analysis`,{method:"POST",body:JSON.stringify({revisionId,mechanismId,numerical}),signal}),
  getAssemblyEngineeringEvidence:(id:string,revisionId:string,signal?:AbortSignal)=>request<import("./cad/assembly/assembly-engineering-state").AssemblyEngineeringEvidence>(`/api/documents/${id}/assembly-engineering-evidence?revisionId=${encodeURIComponent(revisionId)}`,{signal}),
  refreshAssemblyEngineeringEvidence:(id:string,revisionId:string,signal?:AbortSignal)=>request<import("./cad/assembly/assembly-engineering-state").AssemblyEngineeringEvidence>(`/api/documents/${id}/assembly-engineering-evidence/refresh`,{method:"POST",body:JSON.stringify({revisionId}),signal}),
  getDocumentProperties: (id: string) => request<DocumentProperties>(`/api/documents/${id}/properties`),
  assemblyCapabilities: () => request<{contractVersion:string;capabilities:Array<{capabilityId:string;family:string;subtype:string;roles:Array<{role:string;descriptor:string}>}>}>("/api/assembly/capabilities"),
  inspectAssemblySupports: (id:string,references:AssemblyGeometryRef[],signal?:AbortSignal) => request<import("./cad/interaction/manipulator-snap").SupportInspection>(`/api/documents/${id}/assembly-supports/inspect`,{method:"POST",body:JSON.stringify({references}),signal}),
  analyzeBooleanRegions:async(id:string,input:{versionId:string;featureId?:string;bodyId:string;tool:{bodyId:string;featureId:string};operation:string},signal?:AbortSignal)=>{
    const result=await request<import('./features/workbench/boolean-region-model').BooleanRegionsAnalysis>(`/api/documents/${id}/boolean-regions`,{method:'POST',body:JSON.stringify(input),signal});
    const query=new URLSearchParams({booleanAnalysisId:result.analysisId,booleanManifestDigest:result.manifestDigest,versionId:input.versionId,featureId:input.featureId??'',bodyId:input.bodyId,booleanToolFeatureId:input.tool.featureId,booleanToolBodyId:input.tool.bodyId,booleanOperation:input.operation});
    for(const artifact of [...result.inputs,...result.regions.map(c=>c.artifact)])for(const rep of Object.values(artifact.representations))
      rep.url=apiURL(`/api/documents/${id}/representations/${rep.objectId}?${query}`);
    return result;
  },
  sketchIntersections:(id:string,input:{versionId:string;sketchId:string;entityIds:string[]},signal?:AbortSignal)=>request<import('./cad/interaction/sketch-intersections').SketchIntersections>(`/api/documents/${id}/sketch-intersections`,{method:'POST',body:JSON.stringify(contextCommand(id,input)),signal}),
  getPartDependencies:(id:string,input:{versionId:string}&Partial<import('./api/context-edit-scope').ContextEditScope>,signal?:AbortSignal)=>request<import('./cad/part/part-dependency-graph').PartDependencies>(`/api/documents/${id}/part-dependencies`,{method:'POST',body:JSON.stringify(contextCommand(id,input)),signal}),
  getFeatureRepairContext:async(id:string,input:{versionId:string;featureId:string;compareVersionId?:string;maxRevisions?:number}&Partial<import('./api/context-edit-scope').ContextEditScope>,signal?:AbortSignal)=>{
    const result=await request<import('./cad/part/feature-repair-context').FeatureRepairContext>(`/api/documents/${id}/feature-repair-context`,{method:'POST',body:JSON.stringify(contextCommand(id,input)),signal});
    for(const a of result.snapshot?.artifacts??[])for(const rep of Object.values(a.representations))if(rep.url)rep.url=apiURL(rep.url);
    return result;
  },
  discardFeatureRepairContext:(id:string,displayId:string)=>request<void>(`/api/documents/${id}/feature-repair-context/${encodeURIComponent(displayId)}`,{method:'DELETE'}),
  getFeatureInput: async (id: string, input: {edgeScope?:string;includeProperties?:boolean;versionId:string;featureId?:string;afterFeatureId?:string;resultStage?:boolean;bodyId?:string;referenceBodyId?:string;geometryKey?:string;kind?:string;localId?:number}&Partial<import('./api/context-edit-scope').ContextEditScope>, signal?:AbortSignal) => {
    const scopedInput=contextCommand(id,input);
    const result=await request<FeatureInput>(`/api/documents/${id}/feature-input`,{method:"POST",body:JSON.stringify(scopedInput),signal});
    // A sketch before the first solid has no upstream artifact. This is a
    // valid empty pick context, so only decorate artifacts with actual geometry.
    const artifacts=[result.artifact,...(result.artifacts??[])].filter(artifact=>artifact?.geometryKey);
    for(const artifact of artifacts){
      for(const representation of Object.values(artifact.representations))
        representation.url=apiURL(`/api/documents/${id}/representations/${representation.objectId}?${new URLSearchParams({versionId:input.versionId,featureId:input.featureId??"",afterFeatureId:input.afterFeatureId??"",bodyId:(input.afterFeatureId?input.bodyId:artifact.bodyId)??"",referenceBodyId:input.referenceBodyId??"",resultStage:String(!!input.resultStage),...(scopedInput.rootProductDocumentId?{rootProductDocumentId:scopedInput.rootProductDocumentId,rootProductRevisionId:scopedInput.rootProductRevisionId!,contextVariantId:scopedInput.contextVariantId!,instancePath:JSON.stringify(scopedInput.instancePath)}:{})})}`);
      artifact.historicalPreview=!!input.resultStage;
    }
    return result;
  },
  getTopologyProperties: (id: string, geometryKey: string, kind: "BODY" | "FACE" | "EDGE" | "VERTEX", localId: number, versionId?: string, signal?:AbortSignal, speculative=false) => {
    const query = new URLSearchParams({ geometryKey, kind, localId: String(localId) });
    if (versionId) query.set("versionId", versionId);
    if(speculative)query.set('prepare','true');
    return request<TopologyElementProperties>(`/api/documents/${id}/topology-properties?${query}`,{signal});
  },
  getHistory: async (id: string): Promise<HistoryEntry[]> =>
    (await request<{ workspace: string; history: HistoryEntry[] }>(`/api/documents/${id}/history`)).history,
  createVersion: async (id: string, name: string, description = ""): Promise<HistoryEntry[]> =>
    (await request<{ history: HistoryEntry[] }>(`/api/documents/${id}/versions`, {
      method: "POST", body: JSON.stringify({ requestId: requestId(), name, description }),
    })).history,
  createDocument: (type: "PART" | "PRODUCT" | "DRAWING", name: string, description = "", folderId?: string, mountPartId?:string) =>
    requestDocumentView("/api/documents", {
      method: "POST", headers: workspaceHeaders(),
      body: JSON.stringify({ requestId: requestId(), type, name, description, mountPartId, folderId: folderId || null,...(type==="PART"?{defaultAppearance:{...useUIPreferences.getState().creationDefaults.solid}}:{}) }),
    }),
  updateDocument: (id: string, name: string, description: string, versionId: string) =>
    requestDocumentView(`/api/documents/${id}`, {
      method: "PATCH", body: JSON.stringify({ requestId: requestId(), name, description, versionId }),
    }),
  deleteDocument: async (id: string): Promise<void> => {
    return measureClientRequest("HTTP deleteDocument", async () => {
      const response = await fetch(apiURL(`/api/documents/${id}`), {
        method: "DELETE", credentials: "include", headers: { ...mutationHeaders("DELETE"), "X-Request-ID": requestId() },
    });
    if (!response.ok) {
      const value = await response.json().catch(() => ({})) as { error?: string };
      throw new Error(value.error ?? `HTTP ${response.status}`);
    }
    });
  },
  restoreDocument: (id: string) => requestDocumentView(`/api/documents/${id}/restore`, {
    method: "POST", headers: { "X-Request-ID": requestId() },
  }),
  purgeDocument: async (id: string): Promise<void> => {
    return measureClientRequest("HTTP purgeDocument", async () => {
      const response = await fetch(apiURL(`/api/documents/${id}/trash`), {
        method: "DELETE", credentials: "include", headers: mutationHeaders("DELETE"),
    });
    if (!response.ok) {
      const value = await response.json().catch(() => ({})) as { error?: string };
      throw new Error(value.error ?? `HTTP ${response.status}`);
    }
    });
  },
  moveDocument: (id: string, folderId?: string) => requestDocumentView(`/api/documents/${id}/move`, {
    method: "POST", headers: { "X-Request-ID": requestId() },
    body: JSON.stringify({ folderId: folderId || null }),
  }),
  copyDocument: (id: string, name: string, folderId?: string) => requestDocumentView(`/api/documents/${id}/copy`, {
    method: "POST", body: JSON.stringify({ requestId: requestId(), name, folderId: folderId ?? null }),
  }),
	command: executeDocumentCommand,
	downloadDiagnosticBundle: (documentId: string) => downloadDiagnosticBundle(documentId,
		{ type: "MANUAL_DIAGNOSTIC_EXPORT", requestId: requestId() }, "manual diagnostic export"),
  downloadAssemblyDiagnostic,
  previewCommand: async (documentId: string, command: Record<string, unknown>, signal?: AbortSignal) => {
    const input = { requestId: requestId(), ...contextCommand(documentId,command) };
    let result;
    try {result=command.type==='CREATE_PRODUCT_CONTEXT_BINDING'?await bindingPreview(documentId,input,signal):await realtime.previewCommand(documentId,input,signal);}
    catch(cause){if(cause instanceof Error)Object.assign(cause,{requestId:String(input.requestId)});throw cause;}
    previewIdentities.remember(documentId, result.previewId, String(input.requestId));
    return result;
  },
  beginAssemblyInteraction: (documentId: string, input: AssemblyInteractionBegin, signal?: AbortSignal) => realtime.beginAssemblyInteraction(documentId, input, signal),
  updateAssemblyInteraction: async (documentId: string, input: AssemblyInteractionUpdate, signal?: AbortSignal) => {
    const result = await realtime.updateAssemblyInteraction(documentId, input, signal);
    if (result.previewId) previewIdentities.remember(documentId, result.previewId, result.requestId);
    return result;
  },
  cancelAssemblyInteraction: (documentId: string, sessionId: string) => realtime.cancelAssemblyInteraction(documentId, sessionId),
  analyzeAssemblyConflicts:(documentId:string,input:AssemblyConflictRequest,signal?:AbortSignal)=>realtime.analyzeAssemblyConflicts(documentId,input,signal),
  cancelAssemblyConflicts:(documentId:string,analysisId:string)=>realtime.cancelAssemblyConflicts(documentId,analysisId),
  createSketch: (documentId: string, support: { bodyId?: string;geometricalSetId?:string;sketchOwnerKind?:"GEOMETRICAL_SET"; afterFeatureId?:string; plane?: string; datumPlaneId?: string; targetKind?: "FACE";
      geometryKey?: string; topologyId?: number; versionId?: string }) =>
    restApi.command(documentId, { type: "CREATE_SKETCH", ...support }),
  editSketch: (documentId: string, sketchId: string, operations: SketchOperation[]) =>
    restApi.command(documentId, { type: "EDIT_SKETCH", sketchId, operations }),
  setParameterValue: (documentId: string, parameterId: string, value: number, unit: string) =>
    restApi.command(documentId, { type: "SET_PARAMETER_VALUE", parameterId, value, unit }),
  setParameterExpression: (documentId: string, parameterId: string, expression: string) =>
    restApi.command(documentId, { type: "SET_PARAMETER_EXPRESSION", parameterId, expression }),
  renameParameter: (documentId: string, parameterId: string, name: string) =>
    restApi.command(documentId, { type: "RENAME_PARAMETER", parameterId, name }),
  setParameterExternal: (documentId: string, parameterId: string, sourceDocumentId: string, publicationId: string, versionId?: string,
      referenceMode:"FOLLOW_HEAD"|"FOLLOW_WORKSPACE_WITH_ACCEPT"|"PINNED"="FOLLOW_HEAD") =>
    restApi.command(documentId, { type: "SET_PARAMETER_EXTERNAL", parameterId, sourceDocumentId, publicationId, sourceVersionId:versionId, referenceMode }),
  createPublication: (documentId: string, input: { name?: string; publicationType: string; semanticPurpose?: string;
      compatibilityVersion?: string; sourceDocumentId?:string;instancePath?:import("./types").InstancePath;targetKind: string; sketchId?:string;targetId?: string; axis?: string; geometryKey?: string;
      topologyId?: number; versionId?: string }) =>
    restApi.command(documentId, { type: "CREATE_PUBLICATION", ...input }),
  editPublication: (documentId: string, publicationId: string, input: { name: string; semanticPurpose?: string; compatibilityVersion?: string }) =>
    restApi.command(documentId, { type: "EDIT_PUBLICATION", publicationId, ...input }),
  redirectPublication: (documentId: string, publicationId: string, input: { sourceDocumentId?:string;instancePath?:import("./types").InstancePath;publicationType: string; targetKind: string;
      sketchId?:string;targetId?: string; axis?: string; geometryKey?: string; topologyId?: number; versionId?: string }) =>
    restApi.command(documentId, { type: "REDIRECT_PUBLICATION", publicationId, ...input }),
  deletePublication: (documentId: string, publicationId: string) =>
    restApi.command(documentId, { type: "DELETE_PUBLICATION", publicationId }),
  deleteNode: (documentId: string, targetKind: string, targetId: string, ownerEntityId?: string) =>
    restApi.command(documentId, { type: "DELETE_NODE", targetKind, targetId, ownerEntityId }),
  getPartDeletePlan:(documentId:string,input:{versionId:string;targets:import('./features/workbench/object-operations').ObjectDeleteTarget[];options:import('./types').DeleteOptions},signal?:AbortSignal)=>request<import('./types').PartDeletePlan>(`/api/documents/${documentId}/delete-plan`,{method:'POST',body:JSON.stringify(input),signal}),
  deleteNodes: (documentId: string, targets: Array<{ targetKind: string; targetId: string; ownerEntityId?: string }>,options?:{versionId:string;deleteOptions:import('./types').DeleteOptions;deletePlanDigest:string}) =>
    restApi.command(documentId, { type: "DELETE_NODES", targets,...options }),
  pad: (documentId: string, sketchId: string, length: number, intentRequestId?: string) =>
    restApi.command(documentId, { type: "PAD_SKETCH", sketchId, length,
      ...(intentRequestId ? { requestId: intentRequestId } : {}) }),
  createSolidFeature: (documentId: string, input: { sketchId: string; generator: "LINEAR_EXTRUDE" | "REVOLVE";
	operation: "NEW_BODY" | "ADD" | "REMOVE" | "INTERSECT"; bodyId?: string; length?: number; angle?: number;
	lengthExpression?: string; extent?: Feature["extent"]; length2?:number; parameterExpressions?:Record<string,string>; axisEntityId?: string; axisReference?:Feature["axisReference"]; reversed?: boolean; previewId?: string }, intentRequestId?: string) =>
    restApi.command(documentId, { type: "CREATE_SOLID_FEATURE", ...input,
      ...(intentRequestId ? { requestId: intentRequestId } : {}) }),
	editFeature: (documentId: string, input: { featureId: string; expectedFeatureDigest: string; length?: number; lengthExpression?: string; previewId?: string }) =>
		restApi.command(documentId, {type:"EDIT_FEATURE",targetId:input.featureId,expectedFeatureDigest:input.expectedFeatureDigest,
			length:input.length,unit:input.length === undefined ? undefined : "mm",lengthExpression:input.lengthExpression,previewId:input.previewId}),
  createDatumPlane: (documentId: string, input: { name: string; origin: Vec3; normal: Vec3; uDirection: Vec3 }) =>
    restApi.command(documentId, { type: "CREATE_DATUM_PLANE", ...input }),
  createDatumAxis: (documentId: string, input: { name: string; origin: Vec3; direction: Vec3 }) =>
    restApi.command(documentId, { type: "CREATE_DATUM_AXIS", ...input }),
  insert: (documentId: string, referencedDocumentId: string) =>
    restApi.command(documentId, {
      type: "INSERT_INSTANCE", referencedDocumentId, translation: [0, 0, 0],
    }),
  insertMany: (documentId: string, referencedDocumentIds: string[]) =>
    restApi.command(documentId, { type: "INSERT_INSTANCES", referencedDocumentIds }),
  patternInstances: (documentId: string, input: { sourceInstanceId: string; axis: "X" | "Y" | "Z";
    count: number; spacing: number; reversed: boolean }) =>
    restApi.command(documentId, { type: "INSERT_INSTANCES", instanceId: input.sourceInstanceId,
      patternAxis: input.axis, patternCount: input.count, patternSpacing: input.spacing,
      patternReversed: input.reversed }),
  renameInstance: (documentId:string, instanceId:string, name:string) =>
    restApi.command(documentId, {type:"RENAME_INSTANCE", instanceId, name}),
  createProductPublication: (documentId:string, instanceId:string, publicationId:string, name:string, semanticPurpose="", instancePath?:InstancePath) =>
    restApi.command(documentId, {type:"CREATE_PRODUCT_PUBLICATION", instanceId, instancePath, publicationId, name, semanticPurpose}),
  editProductPublication: (documentId:string, publicationId:string, name:string, semanticPurpose="") =>
    restApi.command(documentId, {type:"EDIT_PRODUCT_PUBLICATION", publicationId, name, semanticPurpose}),
  deleteProductPublication: (documentId:string, publicationId:string) =>
    restApi.command(documentId, {type:"DELETE_PRODUCT_PUBLICATION", publicationId}),
  createContextReference: (documentId:string, input:{name:string;sourceDocumentId:string;publicationId:string;publicationType?:string;
      compatibilityVersion?:string;referenceMode?:"FOLLOW_HEAD"|"FOLLOW_WORKSPACE_WITH_ACCEPT"|"PINNED";parameterId?:string;
      sketchId?:string;rootProductDocumentId?:string;instancePath?:unknown;owningInstancePath?:unknown;contextVariantId?:string}) =>
    restApi.command(documentId, {type:"CREATE_CONTEXT_REFERENCE", ...input}),
  createContextInput: (documentId:string,input:{name?:string;targetKind:string;targetId:string;publicationType?:string;required?:boolean}) =>
    restApi.command(documentId,{type:"CREATE_CONTEXT_INPUT",...input}),
  editContextInput: (documentId:string, contextInputId:string, name:string, required=false) =>
    restApi.command(documentId,{type:"EDIT_CONTEXT_INPUT",contextInputId,name,required}),
  deleteContextInput: (documentId:string, contextInputId:string) =>
    restApi.command(documentId,{type:"DELETE_CONTEXT_INPUT",contextInputId}),
  deleteContextBinding: (documentId:string, contextBindingId:string, versionId:string) =>
    restApi.command(documentId,{type:"DELETE_CONTEXT_BINDING",contextBindingId,versionId}),
  detachContextReference: (documentId:string, contextReferenceId:string) =>
    restApi.command(documentId, {type:"DETACH_CONTEXT_REFERENCE", contextReferenceId}),
  move: (documentId: string, instanceId: string, translation: Vec3, rotation: [number,number,number,number], previewId?: string) =>
	restApi.command(documentId, { type: "MOVE_INSTANCE", instanceId, translation, rotation, previewId }),
  addAssemblyConstraint: (documentId: string, input: { constraintKind: string; fixMode?:"SPACE"|"RELATIVE"; angleRelation?: string;
	constraintFamily?:string;constraintSubtype?:string;contactKind?:string;contactSide?:string;contactBranch?:number;groupMembers?:Array<{instanceId?:string;instancePath?:import("./types").InstancePath;groupId?:string}>;quantityExpression?:string;quantityKey?:string;
    firstAssemblyRef?: AssemblyGeometryRef; secondAssemblyRef?: AssemblyGeometryRef;
	value?: number; directionRelation?: string; distanceRelation?: string;constraintMode?:string; angleReferenceDirection?: Vec3; angleAxis?:AssemblyGeometryRef; reverseAngleAxis?:boolean; previewId?: string }) =>
    restApi.command(documentId, { type: "ADD_ASSEMBLY_CONSTRAINT", ...input }),
  editAssemblyConstraint: (documentId: string, constraintId: string, input: { value?: number;constraintMode?:string; fixedPose?: {translation:Vec3;rotation:[number,number,number,number]}; fixMode?: string; angleRelation?: string; directionRelation?: string; distanceRelation?: string;
	constraintFamily?:string;constraintSubtype?:string;contactKind?:string;contactSide?:string;contactBranch?:number;groupMembers?:Array<{instanceId?:string;instancePath?:import("./types").InstancePath;groupId?:string}>;quantityExpression?:string;quantityKey?:string;
	firstAssemblyRef?: AssemblyGeometryRef; secondAssemblyRef?: AssemblyGeometryRef; angleReferenceDirection?: Vec3; angleAxis?:AssemblyGeometryRef; reverseAngleAxis?:boolean; previewId?: string }) =>
    restApi.command(documentId, { type: "EDIT_ASSEMBLY_CONSTRAINT", targetId: constraintId, ...input }),
  setReferenceMode: (documentId: string, instanceId: string, referenceMode: "FOLLOW_HEAD" | "FOLLOW_WORKSPACE_WITH_ACCEPT" | "PINNED") =>
    restApi.command(documentId, { type: "SET_REFERENCE_MODE", instanceId, referenceMode }),
  updateReferences: (documentId: string) => restApi.command(documentId, { type: "UPDATE_REFERENCES" }),
  undo: (documentId: string) => restApi.command(documentId, { type: "UNDO" }),
  redo: (documentId: string) => restApi.command(documentId, { type: "REDO" }),
  restore: (documentId: string, versionId: string) =>
    restApi.command(documentId, { type: "RESTORE", versionId }),
  importDocument: async (file: File, folderId = ""): Promise<Job> => {
    const extension = file.name.split(".").pop()?.toUpperCase();
    const format = extension === "STEP" || extension === "STP" ? "STEP"
      : extension === "BREP" || extension === "BRP" ? "BREP" : "";
    if (!format) throw new Error("仅支持 STEP、STP、BREP 或 BRP 文件");
    const parameters = new URLSearchParams({ format, fileName: file.name });
    if (folderId) parameters.set("folderId", folderId);
    return measureClientRequest("HTTP importDocument", async () => {
      const response = await fetch(apiURL(`/api/exchange/imports?${parameters}`), {
        method: "POST", credentials: "include", body: file,
        headers: { ...mutationHeaders("POST"), "X-Request-ID": requestId(), "Content-Type": file.type || "application/octet-stream" },
    });
    const value = await response.json().catch(() => ({})) as Job & { error?: string };
    if (!response.ok) throw new Error(value.error ?? `HTTP ${response.status}`);
    return value;
    });
  },
  exchangeCapabilities: (): Promise<{ maxUploadBytes: number; exportFormats:Record<string,ExportFormat[]> }> => request("/api/exchange/capabilities"),
  startExport: (documentId: string, format: ExportFormat, options: { excludeHidden?: boolean; stepSchema?: "AP242" | "AP214IS" } = {}): Promise<Job> => request<Job>("/api/exchange/exports", {
    method: "POST", headers: { "X-Request-ID": requestId() }, body: JSON.stringify(format === "PDF" || format === "DXF" ? {documentId, format} : { documentId, format, excludeHidden: options.excludeHidden ?? true, stepSchema: options.stepSchema ?? "AP242" }),
  }),
  planMotionApply:(documentId:string,baseRevisionId:string,input:import("./cad/assembly/motion-study").MotionApplyRequest):Promise<import("./cad/assembly/motion-study").MotionApplyPlan>=>request(`/api/documents/${documentId}/motion-apply-plan`,{method:"POST",body:JSON.stringify({baseRevisionId,...input})}),
  prepareMechanismApplication:(documentId:string,input:import("./cad/assembly/motion-study").MechanismApplicationRequest):Promise<import("./cad/assembly/motion-study").MechanismApplication>=>request(`/api/documents/${documentId}/mechanism-application`,{method:"POST",body:JSON.stringify(input)}),
  previewMechanism:(documentId:string,input:{requestId?:string;baseRevisionId:string;mechanism:import("./cad/assembly/motion-study").Mechanism;draftJointId?:string},signal?:AbortSignal):Promise<{baseRevisionId:string;mechanism:import("./cad/assembly/motion-study").Mechanism;instancePoses:Array<import("./cad/assembly/motion-study").MotionPose&{instanceId:string}>}>=>request(`/api/documents/${documentId}/mechanism-preview`,{method:"POST",body:JSON.stringify(input),signal}),
  beginMechanismSession:(documentId:string,input:import('./cad/assembly/motion-study').MechanismSessionBegin,signal?:AbortSignal):Promise<import('./cad/assembly/motion-study').MechanismSessionOpened>=>request(`/api/documents/${documentId}/mechanism-sessions`,{method:'POST',body:JSON.stringify(input),signal}),
  updateMechanismSession:(documentId:string,sessionId:string,input:import('./cad/assembly/motion-study').MechanismSessionUpdate,signal?:AbortSignal):Promise<import('./cad/assembly/motion-study').MechanismSessionFrame>=>request(`/api/documents/${documentId}/mechanism-sessions/${sessionId}/updates`,{method:'POST',body:JSON.stringify(input),signal}),
  recordMechanismKey:(documentId:string,sessionId:string,sequence:number,key:import('./cad/assembly/motion-study').MotionKeyframe,signal?:AbortSignal):Promise<import('./cad/assembly/motion-study').MotionKeyframe>=>request(`/api/documents/${documentId}/mechanism-sessions/${sessionId}/keys`,{method:'POST',body:JSON.stringify({sequence,key}),signal}),
  finalizeMechanismSession:(documentId:string,sessionId:string,sequence:number,study?:import('./cad/assembly/motion-study').MotionStudy,signal?:AbortSignal):Promise<Record<string,unknown>>=>request(`/api/documents/${documentId}/mechanism-sessions/${sessionId}/finalize`,{method:'POST',body:JSON.stringify({sequence,study}),signal}),
  previewMechanismRecording:(documentId:string,sessionId:string,study:import('./cad/assembly/motion-study').MotionStudy,signal?:AbortSignal):Promise<import('./cad/assembly/motion-study').MotionRun>=>request(`/api/documents/${documentId}/mechanism-sessions/${sessionId}/preview`,{method:'POST',body:JSON.stringify(study),signal}),
  touchMechanismSession:(documentId:string,sessionId:string,signal?:AbortSignal):Promise<void>=>request(`/api/documents/${documentId}/mechanism-sessions/${sessionId}/touch`,{method:'POST',signal}),
  cancelMechanismSession:(documentId:string,sessionId:string):Promise<void>=>request(`/api/documents/${documentId}/mechanism-sessions/${sessionId}`,{method:'DELETE',keepalive:true}),
  startMotionRun:(documentId:string,input:import("./cad/assembly/motion-study").MotionRunRequest,signal?:AbortSignal):Promise<Job>=>request<Job>(`/api/documents/${documentId}/motion-runs`,{method:"POST",body:JSON.stringify(input),signal}),
  prepareMotionPose:(documentId:string,baseRevisionId:string,input:import('./cad/assembly/motion-study').MotionApplyRequest):Promise<Record<string,unknown>>=>request(`/api/documents/${documentId}/motion-pose`,{method:'POST',body:JSON.stringify({baseRevisionId,...input})}),
  getMotionRun:(id:string,signal?:AbortSignal):Promise<import("./cad/assembly/motion-study").MotionRun>=>request(`/api/jobs/${id}/motion-run`,{signal}),
  getJob: (id: string): Promise<Job> => request<Job>(`/api/jobs/${id}`),
  listJobs: async (): Promise<Job[]> => (await request<{ jobs: Job[] }>("/api/jobs")).jobs,
  deleteMotionResult: (id:string):Promise<Job>=>request<Job>(`/api/jobs/${id}/motion-run`,{method:"DELETE"}),
  cancelJob: (id: string): Promise<Job> => request<Job>(`/api/jobs/${id}/cancel`, { method: "POST" }),
  recoverImportPart: (jobId: string, definitionId: string): Promise<Job> => request<Job>(`/api/jobs/${jobId}/recover-part`, { method: "POST", body: JSON.stringify({definitionId}) }),
  retryJob: (id: string): Promise<Job> => request<Job>(`/api/jobs/${id}/retry`, { method: "POST" }),
  downloadJob: async (id: string): Promise<void> => {
    const link = document.createElement("a");
    link.href = apiURL(`/api/jobs/${id}/download`);
    link.download = "";
    document.body.appendChild(link);
    link.click();
    link.remove();
  },
};

export type CadApi = typeof restApi;
