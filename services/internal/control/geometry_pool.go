package control

import (
	"context"
	"crypto/rand"
	"fmt"
	"log/slog"
	"net"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	workerv1 "github.com/occccad/occccad/gen/worker/v1"
	"github.com/occccad/occccad/internal/geometryrpc"
	"github.com/occccad/occccad/internal/monitoring"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
)

type GeometryPoolConfig struct {
	WorkerBinary      string
	DataDirectory     string
	LogDirectory      string
	WorkerHost        string
	FirstWorkerPort   int
	MinimumWorkers    int
	MaximumWorkers    int
	GeometryCapacity  int
	IdleTimeout       time.Duration
	MemoryBudgetBytes uint64
}

func (pool *GeometryPool) MonitoringProcesses() ([]monitoring.Process, monitoring.Geometry, string) {
	pool.mu.Lock()
	defer pool.mu.Unlock()
	processes := make([]monitoring.Process, 0, len(pool.workers))
	resident, inFlight := 0, 0
	for _, worker := range pool.workers {
		resident += worker.resident
		inFlight += worker.inFlight
		known := make([]string, 0, len(worker.known))
		for key := range worker.known {
			known = append(known, key)
		}
		sort.Strings(known)
		processes = append(processes, monitoring.Process{ID: worker.id, Kind: "geometry",
			PID: worker.process.PID(), Running: worker.process.Running(), Address: worker.address,
			ResidentItems: worker.resident, InFlight: worker.inFlight, ResidentKeys: known})
	}
	return processes, monitoring.Geometry{Workers: len(pool.workers), Minimum: pool.config.MinimumWorkers,
		Maximum: pool.config.MaximumWorkers, ResidentGeometry: resident, InFlight: inFlight,
		CapacityPerWorker: pool.config.GeometryCapacity}, pool.debugAddress
}

type workerInstance struct {
	healthMu      sync.Mutex
	failedProbes  int
	id            string
	address       string
	process       *ManagedProcess
	connection    *grpc.ClientConn
	client        workerv1.GeometryWorkerClient
	resident      int
	residentBytes uint64
	inFlight      int
	known         map[string]bool
	lastUsed      time.Time
}

type GeometryPool struct {
	workerv1.UnimplementedGeometryWorkerServer
	ctx             context.Context
	config          GeometryPoolConfig
	mu              sync.Mutex
	workers         []*workerInstance
	affinity        map[string]*workerInstance
	nextPort        int
	debugAddress    string
	debugConnection *grpc.ClientConn
	debugClient     workerv1.GeometryWorkerClient
}

func NewGeometryPool(ctx context.Context, configuration GeometryPoolConfig) *GeometryPool {
	if configuration.MinimumWorkers < 1 {
		configuration.MinimumWorkers = 1
	}
	if configuration.MaximumWorkers < configuration.MinimumWorkers {
		configuration.MaximumWorkers = configuration.MinimumWorkers
	}
	if configuration.GeometryCapacity < 1 {
		configuration.GeometryCapacity = 2
	}
	if configuration.IdleTimeout <= 0 {
		configuration.IdleTimeout = 5 * time.Minute
	}
	if configuration.MemoryBudgetBytes == 0 {
		configuration.MemoryBudgetBytes = 4 * 1024 * 1024 * 1024
	}
	return &GeometryPool{ctx: ctx, config: configuration, nextPort: configuration.FirstWorkerPort,
		affinity: map[string]*workerInstance{}}
}

func (pool *GeometryPool) Start() error {
	pool.mu.Lock()
	defer pool.mu.Unlock()
	for len(pool.workers) < pool.config.MinimumWorkers {
		if _, err := pool.spawnLocked(); err != nil {
			return err
		}
	}
	go pool.scaleDownLoop()
	return nil
}

func (pool *GeometryPool) Close() {
	pool.mu.Lock()
	workers := append([]*workerInstance{}, pool.workers...)
	pool.workers = nil
	pool.affinity = map[string]*workerInstance{}
	debugConnection := pool.debugConnection
	pool.debugConnection = nil
	pool.mu.Unlock()
	if debugConnection != nil {
		_ = debugConnection.Close()
	}
	for _, worker := range workers {
		pool.stopWorker(worker)
	}
}

func (pool *GeometryPool) SetDebugAddress(address string) error {
	pool.mu.Lock()
	defer pool.mu.Unlock()
	if pool.debugConnection != nil {
		_ = pool.debugConnection.Close()
	}
	pool.debugAddress, pool.debugConnection, pool.debugClient = "", nil, nil
	if address == "" {
		return nil
	}
	connection, err := grpc.NewClient(address, grpc.WithTransportCredentials(insecure.NewCredentials()), geometryrpc.ClientOptions())
	if err != nil {
		return err
	}
	client := workerv1.NewGeometryWorkerClient(connection)
	pool.debugAddress, pool.debugConnection, pool.debugClient = address, connection, client
	slog.Info("geometry debug override enabled", "target", address)
	return nil
}

func (pool *GeometryPool) Status() map[string]any {
	pool.mu.Lock()
	defer pool.mu.Unlock()
	workers := make([]map[string]any, 0, len(pool.workers))
	for _, worker := range pool.workers {
		workers = append(workers, map[string]any{"id": worker.id, "address": worker.address,
			"residentGeometry": worker.resident, "inFlight": worker.inFlight,
			"capacity": pool.config.GeometryCapacity, "lastUsed": worker.lastUsed})
	}
	return map[string]any{"workers": workers, "minimum": pool.config.MinimumWorkers,
		"maximum": pool.config.MaximumWorkers, "geometryCapacity": pool.config.GeometryCapacity,
		"debugOverride": pool.debugAddress}
}

func (pool *GeometryPool) spawnLocked() (*workerInstance, error) {
	// A stale Worker must never satisfy readiness for a new managed process.
	var port int
	var address string
	for attempt := 0; ; attempt++ {
		if attempt >= 128 {
			return nil, fmt.Errorf("no free geometry worker port")
		}
		port = pool.nextPort
		pool.nextPort++
		address = net.JoinHostPort(pool.config.WorkerHost, strconv.Itoa(port))
		probe, err := net.Listen("tcp", address)
		if err != nil {
			continue
		}
		_ = probe.Close()
		break
	}
	identity := "geometry-" + rand.Text()
	environment := make([]string, 0, len(os.Environ())+1)
	for _, entry := range os.Environ() {
		if !strings.HasPrefix(entry, "OCCCCAD_GEOMETRY_WORKER_ID=") &&
			!strings.HasPrefix(entry, "OCCCCAD_GEOMETRY_WORKER_LISTEN=") &&
			!strings.HasPrefix(entry, "OCCCCAD_DATA_DIR=") &&
			!strings.HasPrefix(entry, "OCCCCAD_LOG_DIR=") {
			environment = append(environment, entry)
		}
	}
	environment = append(environment, "OCCCCAD_GEOMETRY_WORKER_LISTEN="+address, "OCCCCAD_GEOMETRY_WORKER_ID="+identity)
	if pool.config.DataDirectory != "" {
		environment = append(environment, "OCCCCAD_DATA_DIR="+pool.config.DataDirectory)
	}
	if pool.config.LogDirectory != "" {
		environment = append(environment, "OCCCCAD_LOG_DIR="+pool.config.LogDirectory)
	}
	process, err := StartManagedProcessPassthrough(pool.ctx, fmt.Sprintf("geometry-%d", port), pool.config.WorkerBinary, "", nil, environment)
	if err != nil {
		return nil, err
	}
	connection, err := grpc.NewClient(address, grpc.WithTransportCredentials(insecure.NewCredentials()), geometryrpc.ClientOptions())
	if err != nil {
		_ = process.Stop(2 * time.Second)
		return nil, err
	}
	client := workerv1.NewGeometryWorkerClient(connection)
	deadline := time.Now().Add(15 * time.Second)
	for {
		select {
		case <-process.Done():
			_ = connection.Close()
			return nil, fmt.Errorf("geometry worker %s exited before readiness", address)
		default:
		}
		ctx, cancel := context.WithTimeout(pool.ctx, 500*time.Millisecond)
		pong, pingErr := client.Ping(ctx, &workerv1.PingRequest{})
		cancel()
		if pingErr == nil && pong.GetWorkerId() != identity {
			_ = connection.Close()
			_ = process.Stop(2 * time.Second)
			return nil, fmt.Errorf("geometry worker %s ownership mismatch", address)
		}
		if pingErr == nil {
			break
		}
		if time.Now().After(deadline) {
			_ = connection.Close()
			_ = process.Stop(2 * time.Second)
			return nil, fmt.Errorf("geometry worker %s did not become ready: %w", address, pingErr)
		}
		time.Sleep(100 * time.Millisecond)
	}
	worker := &workerInstance{id: fmt.Sprintf("geometry-%d", port), address: address,
		process: process, connection: connection, client: client, known: map[string]bool{}, lastUsed: time.Now()}
	pool.workers = append(pool.workers, worker)
	slog.Info("geometry worker added", "worker", worker.id, "address", address,
		"workers", len(pool.workers), "capacity", pool.config.GeometryCapacity)
	return worker, nil
}

func (pool *GeometryPool) stopWorker(worker *workerInstance) {
	_ = worker.connection.Close()
	_ = worker.process.Stop(5 * time.Second)
}

func (pool *GeometryPool) selectClient(geometryKey string, residentAliases ...string) (workerv1.GeometryWorkerClient, *workerInstance, error) {
	pool.mu.Lock()
	defer pool.mu.Unlock()
	if pool.debugClient != nil {
		return pool.debugClient, nil, nil
	}
	var selected *workerInstance
	if geometryKey != "" {
		selected = pool.affinity[geometryKey]
	}
	if selected == nil && geometryKey != "" {
		for _, worker := range pool.workers {
			if worker.known[geometryKey] {
				selected = worker
				break
			}
		}
	}
	if selected == nil {
		for _, alias := range residentAliases {
			if owner := pool.affinity[alias]; owner != nil {
				selected = owner
				break
			}
		}
	}
	if selected == nil {
		var available *workerInstance
		for _, worker := range pool.workers {
			if worker.resident+worker.inFlight < pool.config.GeometryCapacity &&
				(available == nil || worker.inFlight < available.inFlight) {
				available = worker
			}
		}
		// OCCT work is serialized inside each process. Cache capacity (e.g.
		// 100 resident geometries) is not a concurrency budget of 100 RPCs.
		if (available == nil || available.inFlight > 0) && len(pool.workers) < pool.config.MaximumWorkers && !pool.memoryPressureLocked() {
			worker, err := pool.spawnLocked()
			if err != nil {
				return nil, nil, err
			}
			selected = worker
		} else {
			selected = available
		}
	}
	if selected == nil {
		for _, worker := range pool.workers {
			if selected == nil || worker.inFlight < selected.inFlight {
				selected = worker
			}
		}
	}
	if selected == nil {
		return nil, nil, fmt.Errorf("no geometry worker is available")
	}
	selected.inFlight++
	selected.lastUsed = time.Now()
	if geometryKey != "" {
		// Reserve the immutable Body geometry before the RPC starts. Concurrent
		// cold requests must not load the same B-Rep into different workers.
		pool.affinity[geometryKey] = selected
	}
	return selected.client, selected, nil
}

func (pool *GeometryPool) release(worker *workerInstance, geometryKey string, successful bool) {
	if worker == nil {
		return
	}
	pool.mu.Lock()
	worker.inFlight--
	if !pool.registeredLocked(worker) {
		pool.mu.Unlock()
		return
	}
	if successful && geometryKey != "" {
		worker.known[geometryKey] = true
		pool.affinity[geometryKey] = worker
	}
	pool.mu.Unlock()
	// Keep probe results ordered and refresh residency after the last completion.
	// Telemetry must not extend the completed user's RPC or accumulate one
	// blocked health probe per sketch operation. At most one probe per Worker.
	if !worker.healthMu.TryLock() {
		return
	}
	go func() {
		defer worker.healthMu.Unlock()
		pool.refreshWorkerHealth(worker)
	}()
}

func (pool *GeometryPool) refreshWorkerHealth(worker *workerInstance) {
	ctx, cancel := context.WithTimeout(pool.ctx, time.Second)
	response, err := worker.client.Ping(ctx, &workerv1.PingRequest{})
	cancel()
	pool.mu.Lock()
	if !pool.registeredLocked(worker) || pool.ctx.Err() != nil {
		pool.mu.Unlock()
		return
	}
	if err == nil {
		worker.resident = int(response.GetResidentGeometryCount())
		worker.residentBytes = response.GetResidentMemoryBytes()
		worker.failedProbes = 0
		pool.mu.Unlock()
		return
	}
	worker.failedProbes++
	failures := worker.failedProbes
	dead := worker.process != nil && !worker.process.Running()
	pool.mu.Unlock()
	if !dead && failures < 3 {
		slog.Warn("geometry worker probe failed", "worker", worker.id, "consecutive_failures", failures, "error", err)
		return
	}
	pool.removeFailedWorker(worker, err)
}

// pool.mu must be held. Late RPC completions cannot resurrect evicted owners.
func (pool *GeometryPool) registeredLocked(worker *workerInstance) bool {
	for _, candidate := range pool.workers {
		if candidate == worker {
			return true
		}
	}
	return false
}

func (pool *GeometryPool) remember(worker *workerInstance, identifiers ...string) {
	if worker == nil {
		return
	}
	pool.mu.Lock()
	defer pool.mu.Unlock()
	if !pool.registeredLocked(worker) {
		return
	}
	for _, identifier := range identifiers {
		if identifier != "" {
			worker.known[identifier] = true
			pool.affinity[identifier] = worker
		}
	}
}

func (pool *GeometryPool) forget(worker *workerInstance, identifier string) {
	if worker == nil || identifier == "" {
		return
	}
	pool.mu.Lock()
	delete(worker.known, identifier)
	if pool.affinity[identifier] == worker {
		delete(pool.affinity, identifier)
	}
	pool.mu.Unlock()
}

func (pool *GeometryPool) removeFailedWorker(worker *workerInstance, reason error) {
	pool.mu.Lock()
	removed := false
	for index, candidate := range pool.workers {
		if candidate == worker {
			pool.workers = append(pool.workers[:index], pool.workers[index+1:]...)
			removed = true
			break
		}
	}
	if removed {
		for identifier, owner := range pool.affinity {
			if owner == worker {
				delete(pool.affinity, identifier)
			}
		}
	}
	pool.mu.Unlock()
	if !removed {
		return
	}
	slog.Error("geometry worker failed", "worker", worker.id, "error", reason)
	pool.stopWorker(worker)
	pool.mu.Lock()
	defer pool.mu.Unlock()
	for len(pool.workers) < pool.config.MinimumWorkers {
		if _, err := pool.spawnLocked(); err != nil {
			slog.Error("replace geometry worker", "error", err)
			return
		}
	}
}

func outgoing(ctx context.Context) context.Context {
	if values, ok := metadata.FromIncomingContext(ctx); ok {
		return metadata.NewOutgoingContext(ctx, values.Copy())
	}
	return ctx
}

func (pool *GeometryPool) Ping(ctx context.Context, _ *workerv1.PingRequest) (*workerv1.PingResponse, error) {
	pool.mu.Lock()
	defer pool.mu.Unlock()
	total := 0
	for _, worker := range pool.workers {
		total += worker.resident
	}
	return &workerv1.PingResponse{WorkerId: "occccad-geometry-router", OcctVersion: "routed",
		ResidentGeometryCount: uint32(total)}, nil
}

func (pool *GeometryPool) EvaluatePart(ctx context.Context, request *workerv1.EvaluatePartRequest) (*workerv1.EvaluatePartResponse, error) {
	affinity := request.GetGeometryKey()
	if request.GetRuntimeAffinity() != "" {
		affinity = request.GetRuntimeAffinity()
	}
	client, worker, err := pool.selectClient(affinity, request.GetBaseStage().GetGeometryId())
	if err != nil {
		return nil, err
	}
	if worker != nil {
		_ = grpc.SetHeader(ctx, metadata.Pairs("x-occccad-worker-id", worker.id))
	}
	response, err := client.EvaluatePart(outgoing(ctx), request)
	pool.release(worker, affinity, err == nil)
	if err == nil {
		pool.remember(worker, response.GetGeometryId(), request.GetGeometryKey())
	}
	return response, err
}

// SolveSketch is routed through the same coarse-grained worker pool as Part
// evaluation. Sketches do not own resident geometry, so they do not affect
// geometry affinity; request metadata is still propagated for tracing.
func (pool *GeometryPool) SolveSketch(ctx context.Context, request *workerv1.SolveSketchRequest) (*workerv1.SolveSketchResponse, error) {
	client, worker, err := pool.selectClient("")
	if err != nil {
		return nil, err
	}
	if worker != nil {
		_ = grpc.SetHeader(ctx, metadata.Pairs("x-occccad-worker-id", worker.id))
	}
	response, err := client.SolveSketch(outgoing(ctx), request)
	pool.release(worker, "", err == nil)
	return response, err
}

// Exact sketch curve edits are stateless and share the normal Worker route.
func (pool *GeometryPool) ComputeSketchCurves(ctx context.Context, request *workerv1.ComputeSketchCurvesRequest) (*workerv1.ComputeSketchCurvesResponse, error) {
	client, worker, err := pool.selectClient("")
	if err != nil {
		return nil, err
	}
	if worker != nil {
		_ = grpc.SetHeader(ctx, metadata.Pairs("x-occccad-worker-id", worker.id))
	}
	response, err := client.ComputeSketchCurves(outgoing(ctx), request)
	pool.release(worker, "", err == nil)
	return response, err
}

func (pool *GeometryPool) AnalyzeBooleanRegions(ctx context.Context, request *workerv1.AnalyzeBooleanRegionsRequest) (*workerv1.AnalyzeBooleanRegionsResponse, error) {
	// Share the target Body's existing runtime affinity with Preview/Commit,
	// so retaining a different cell set reuses its exact partition.
	affinity := "body-runtime:" + request.GetTarget().GetBodyId()
	client, worker, err := pool.selectClient(affinity)
	if err != nil {
		return nil, err
	}
	if worker != nil {
		_ = grpc.SetHeader(ctx, metadata.Pairs("x-occccad-worker-id", worker.id))
	}
	response, err := client.AnalyzeBooleanRegions(outgoing(ctx), request)
	pool.release(worker, affinity, err == nil)
	return response, err
}

func (pool *GeometryPool) ResolveSweepFrame(ctx context.Context, request *workerv1.ResolveSweepFrameRequest) (*workerv1.ResolveSweepFrameResponse, error) {
	client, worker, err := pool.selectClient("")
	if err != nil {
		return nil, err
	}
	if worker != nil {
		_ = grpc.SetHeader(ctx, metadata.Pairs("x-occccad-worker-id", worker.id))
	}
	response, err := client.ResolveSweepFrame(outgoing(ctx), request)
	pool.release(worker, "", err == nil)
	return response, err
}

func (pool *GeometryPool) ResolveLoftCorrespondence(ctx context.Context, request *workerv1.ResolveLoftCorrespondenceRequest) (*workerv1.ResolveLoftCorrespondenceResponse, error) {
	client, worker, err := pool.selectClient("")
	if err != nil {
		return nil, err
	}
	if worker != nil {
		_ = grpc.SetHeader(ctx, metadata.Pairs("x-occccad-worker-id", worker.id))
	}
	response, err := client.ResolveLoftCorrespondence(outgoing(ctx), request)
	pool.release(worker, "", err == nil)
	return response, err
}

// ProjectExternalGeometry is stateless and follows the same routed Worker
// boundary as sketch solving. PersistentSelection resolution is deliberately
// completed by the control plane before this geometric operation.
func (pool *GeometryPool) ProjectExternalGeometry(ctx context.Context, request *workerv1.ProjectExternalGeometryRequest) (*workerv1.ProjectExternalGeometryResponse, error) {
	client, worker, err := pool.selectClient("")
	if err != nil {
		return nil, err
	}
	if worker != nil {
		_ = grpc.SetHeader(ctx, metadata.Pairs("x-occccad-worker-id", worker.id))
	}
	response, err := client.ProjectExternalGeometry(outgoing(ctx), request)
	pool.release(worker, "", err == nil)
	return response, err
}

// SolveAssembly is stateless and therefore uses the same coarse-grained pool
// path without claiming resident B-Rep affinity.
func (pool *GeometryPool) SolveAssembly(ctx context.Context, request *workerv1.SolveAssemblyRequest) (*workerv1.SolveAssemblyResponse, error) {
	client, worker, err := pool.selectClient("")
	if err != nil {
		return nil, err
	}
	if worker != nil {
		_ = grpc.SetHeader(ctx, metadata.Pairs("x-occccad-worker-id", worker.id))
	}
	response, err := client.SolveAssembly(outgoing(ctx), request)
	pool.release(worker, "", err == nil)
	return response, err
}

func (pool *GeometryPool) InspectExchange(ctx context.Context, request *workerv1.InspectExchangeRequest) (*workerv1.InspectExchangeResponse, error) {
	client, worker, err := pool.selectClient("")
	if err != nil {
		return nil, err
	}
	response, err := client.InspectExchange(outgoing(ctx), request)
	pool.release(worker, "", err == nil)
	return response, err
}

func (pool *GeometryPool) AnalyzeInterference(ctx context.Context, request *workerv1.AnalyzeInterferenceRequest) (*workerv1.AnalyzeInterferenceResponse, error) {
	client, worker, err := pool.selectClient("")
	if err != nil {
		return nil, err
	}
	response, err := client.AnalyzeInterference(outgoing(ctx), request)
	pool.release(worker, "", err == nil)
	return response, err
}

func (pool *GeometryPool) AnalyzeSpatialGeometry(ctx context.Context, request *workerv1.AnalyzeSpatialGeometryRequest) (*workerv1.AnalyzeSpatialGeometryResponse, error) {
	client, worker, err := pool.selectClient("")
	if err != nil {
		return nil, err
	}
	response, err := client.AnalyzeSpatialGeometry(outgoing(ctx), request)
	pool.release(worker, "", err == nil)
	return response, err
}

func (pool *GeometryPool) ProjectDrawing(ctx context.Context, request *workerv1.ProjectDrawingRequest) (*workerv1.ProjectDrawingResponse, error) {
	client, worker, err := pool.selectClient("")
	if err != nil {
		return nil, err
	}
	response, err := client.ProjectDrawing(outgoing(ctx), request)
	pool.release(worker, "", err == nil)
	return response, err
}

func (pool *GeometryPool) MeasureGeometry(ctx context.Context, request *workerv1.MeasureGeometryRequest) (*workerv1.MeasureGeometryResponse, error) {
	client, worker, err := pool.selectClient("")
	if err != nil {
		return nil, err
	}
	response, err := client.MeasureGeometry(outgoing(ctx), request)
	pool.release(worker, "", err == nil)
	return response, err
}

func (pool *GeometryPool) ImportExchange(ctx context.Context, request *workerv1.ImportExchangeRequest) (*workerv1.EvaluatePartResponse, error) {
	client, worker, err := pool.selectClient(request.GetGeometryKey())
	if err != nil {
		return nil, err
	}
	if worker != nil {
		_ = grpc.SetHeader(ctx, metadata.Pairs("x-occccad-worker-id", worker.id))
	}
	response, err := client.ImportExchange(outgoing(ctx), request)
	pool.release(worker, request.GetGeometryKey(), err == nil)
	if err == nil {
		pool.remember(worker, response.GetGeometryId())
	}
	return response, err
}
func (pool *GeometryPool) ExportExchange(ctx context.Context, request *workerv1.ExportExchangeRequest) (*workerv1.ExportExchangeResponse, error) {
	client, worker, err := pool.selectClient("")
	if err != nil {
		return nil, err
	}
	response, err := client.ExportExchange(outgoing(ctx), request)
	pool.release(worker, "", err == nil)
	return response, err
}
func (pool *GeometryPool) LoadGeometry(ctx context.Context, request *workerv1.LoadGeometryRequest) (*workerv1.LoadGeometryResponse, error) {
	client, worker, err := pool.selectClient("")
	if err != nil {
		return nil, err
	}
	response, err := client.LoadGeometry(outgoing(ctx), request)
	pool.release(worker, "", err == nil)
	if err == nil {
		pool.remember(worker, response.GetGeometryId())
	}
	return response, err
}
func (pool *GeometryPool) UnloadGeometry(ctx context.Context, request *workerv1.UnloadGeometryRequest) (*workerv1.UnloadGeometryResponse, error) {
	client, worker, err := pool.selectClient(request.GetGeometryId())
	if err != nil {
		return nil, err
	}
	response, err := client.UnloadGeometry(outgoing(ctx), request)
	pool.release(worker, "", err == nil)
	if err == nil {
		pool.forget(worker, request.GetGeometryId())
	}
	return response, err
}
func (pool *GeometryPool) GetTopology(ctx context.Context, request *workerv1.GetTopologyRequest) (*workerv1.GetTopologyResponse, error) {
	var client workerv1.GeometryWorkerClient
	var worker *workerInstance
	var err error
	if request.GetSpeculative() {
		client, worker, err = pool.selectSupportWarmup(request.GetGeometryId())
	} else {
		client, worker, err = pool.selectClient(request.GetGeometryId())
	}
	if err != nil {
		return nil, err
	}
	if worker != nil {
		_ = grpc.SetHeader(ctx, metadata.Pairs("x-occccad-worker-id", worker.id))
	}
	response, err := client.GetTopology(outgoing(ctx), request)
	pool.release(worker, request.GetGeometryId(), err == nil)
	return response, err
}
func (pool *GeometryPool) Tessellate(ctx context.Context, request *workerv1.TessellateRequest) (*workerv1.TessellateResponse, error) {
	client, worker, err := pool.selectClient(request.GetGeometryId())
	if err != nil {
		return nil, err
	}
	response, err := client.Tessellate(outgoing(ctx), request)
	pool.release(worker, "", err == nil)
	return response, err
}
func (pool *GeometryPool) CreateChamfer(ctx context.Context, request *workerv1.CreateChamferRequest) (*workerv1.CreateChamferResponse, error) {
	client, worker, err := pool.selectClient(request.GetGeometryId())
	if err != nil {
		return nil, err
	}
	response, err := client.CreateChamfer(outgoing(ctx), request)
	pool.release(worker, "", err == nil)
	if err == nil {
		pool.remember(worker, response.GetNewGeometryId())
	}
	return response, err
}
func (pool *GeometryPool) CreateFillet(ctx context.Context, request *workerv1.CreateFilletRequest) (*workerv1.CreateFilletResponse, error) {
	client, worker, err := pool.selectClient(request.GetGeometryId())
	if err != nil {
		return nil, err
	}
	response, err := client.CreateFillet(outgoing(ctx), request)
	pool.release(worker, "", err == nil)
	if err == nil {
		pool.remember(worker, response.GetNewGeometryId())
	}
	return response, err
}

func (pool *GeometryPool) scaleDownLoop() {
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-pool.ctx.Done():
			return
		case <-ticker.C:
			pool.scaleDown()
		}
	}
}
func (pool *GeometryPool) scaleDown() {
	pool.mu.Lock()
	if len(pool.workers) <= pool.config.MinimumWorkers {
		pool.mu.Unlock()
		return
	}
	var removed *workerInstance
	pressure := pool.memoryPressureLocked()
	for index := len(pool.workers) - 1; index >= pool.config.MinimumWorkers; index-- {
		candidate := pool.workers[index]
		if candidate.inFlight == 0 &&
			(pressure || time.Since(candidate.lastUsed) >= pool.config.IdleTimeout) {
			removed = candidate
			pool.workers = append(pool.workers[:index], pool.workers[index+1:]...)
			for identifier, owner := range pool.affinity {
				if owner == candidate {
					delete(pool.affinity, identifier)
				}
			}
			break
		}
	}
	pool.mu.Unlock()
	if removed != nil {
		pool.stopWorker(removed)
		slog.Info("idle geometry worker removed", "worker", removed.id)
	}
}

// Budget controls retained idle working sets and scale-up. One active native
// operation may exceed it; this is not an OS-level RSS limit.
func (pool *GeometryPool) memoryPressureLocked() bool {
	if pool.config.MemoryBudgetBytes == 0 {
		return false
	}
	var bytes uint64
	for _, worker := range pool.workers {
		bytes += worker.residentBytes
	}
	return bytes >= pool.config.MemoryBudgetBytes
}

// Speculation consumes spare existing capacity only. It neither queues behind
// an authoritative operation nor spawns another copy of a large exact model.
func (pool *GeometryPool) selectSupportWarmup(key string) (workerv1.GeometryWorkerClient, *workerInstance, error) {
	pool.mu.Lock()
	defer pool.mu.Unlock()
	if pool.debugClient != nil {
		return pool.debugClient, nil, nil
	}
	if pool.memoryPressureLocked() {
		return nil, nil, status.Error(codes.ResourceExhausted, "support warmup deferred by memory budget")
	}
	owner := pool.affinity[key]
	if owner == nil {
		for _, worker := range pool.workers {
			if worker.inFlight == 0 {
				owner = worker
				break
			}
		}
	}
	if owner == nil || owner.inFlight != 0 {
		return nil, nil, status.Error(codes.ResourceExhausted, "support warmup deferred while geometry is busy")
	}
	owner.inFlight++
	owner.lastUsed = time.Now()
	pool.affinity[key] = owner
	return owner.client, owner, nil
}
