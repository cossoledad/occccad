package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/occccad/occccad/internal/observability"
	"log/slog"
	"net"
	"net/http"
	"net/http/httputil"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	workerv1 "github.com/occccad/occccad/gen/worker/v1"
	"github.com/occccad/occccad/internal/config"
	"github.com/occccad/occccad/internal/control"
	"github.com/occccad/occccad/internal/geometryrpc"
	"github.com/occccad/occccad/internal/monitoring"
	"google.golang.org/grpc"
)

type application struct {
	ctx                             context.Context
	root, servicesDirectory         string
	dataDirectory, logDirectory     string
	serverBinary, jobsBinary        string
	routerAddress, managedAPITarget string
	pool                            *control.GeometryPool
	mu                              sync.Mutex
	apiTarget                       string
	apiProcess, jobsProcess         *control.ManagedProcess
	webProcess                      *control.ManagedProcess
	jobsPaused                      bool
	monitoringToken                 string
	processSampler                  *monitoring.ProcSampler
}

func main() {
	if err := run(); err != nil {
		slog.Error("occccad control stopped", "error", err)
		os.Exit(1)
	}
}

func run() error {
	_, err := config.LoadEnvironment()
	if err != nil {
		return err
	}
	root, err := config.ProjectRoot()
	if err != nil {
		return err
	}
	if err := requireLoopback(value("OCCCCAD_CONTROL_LISTEN", "127.0.0.1:19090")); err != nil {
		return err
	}
	if err := requireLoopback(value("OCCCCAD_API_INTERNAL_LISTEN", "127.0.0.1:18080")); err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	servicesDirectory := filepath.Join(root, "services")
	dataDirectory := resolveDataDirectory(servicesDirectory, value("OCCCCAD_DATA_DIR", "./data"))
	logDirectory := resolveDataDirectory(servicesDirectory, value("OCCCCAD_LOG_DIR", "./logs"))
	if err := observability.ConfigureLogging("occccad-control", logDirectory); err != nil {
		return err
	}
	app := &application{
		ctx: ctx, root: root, servicesDirectory: servicesDirectory, dataDirectory: dataDirectory, logDirectory: logDirectory,
		serverBinary:     value("OCCCCAD_SERVER_BIN", filepath.Join(root, "build", "services", value("OCCCCAD_DEV_PROFILE", "release"), "occccad-server")),
		jobsBinary:       value("OCCCCAD_JOBS_BIN", filepath.Join(root, "build", "services", value("OCCCCAD_DEV_PROFILE", "release"), "occccad-jobs")),
		routerAddress:    value("OCCCCAD_GEOMETRY_ROUTER_LISTEN", "127.0.0.1:51001"),
		managedAPITarget: value("OCCCCAD_API_INTERNAL_LISTEN", "127.0.0.1:18080"),
	}
	app.apiTarget = app.managedAPITarget
	app.monitoringToken = randomToken()
	app.processSampler = monitoring.NewProcSampler()
	managementListener, err := net.Listen("tcp", value("OCCCCAD_CONTROL_LISTEN", "127.0.0.1:19090"))
	if err != nil {
		return fmt.Errorf("listen control: %w", err)
	}
	defer managementListener.Close()
	proxyListener, err := net.Listen("tcp", value("OCCCCAD_APP_LISTEN", value("OCCCCAD_SERVER_LISTEN", "0.0.0.0:8080")))
	if err != nil {
		return fmt.Errorf("listen application: %w", err)
	}
	defer proxyListener.Close()
	routerListener, err := net.Listen("tcp", app.routerAddress)
	if err != nil {
		return fmt.Errorf("listen geometry router: %w", err)
	}
	defer routerListener.Close()
	serveFailures := make(chan error, 3)
	workerBinary := value("OCCCCAD_GEOMETRY_WORKER_BIN", filepath.Join(root, "build", "cmake", "linux-gcc15-x86_64",
		strings.ToLower(value("OCCCCAD_BUILD_TYPE", "Release")), "workers", "geometry", "occccad_geometry_worker"))
	memoryBudgetMB := integer("OCCCCAD_GEOMETRY_MEMORY_BUDGET_MB", 4096)
	if memoryBudgetMB < 1 || memoryBudgetMB > 1024*1024 {
		return fmt.Errorf("OCCCCAD_GEOMETRY_MEMORY_BUDGET_MB must be between 1 and 1048576")
	}
	app.pool = control.NewGeometryPool(ctx, control.GeometryPoolConfig{
		WorkerBinary: workerBinary, DataDirectory: dataDirectory, LogDirectory: logDirectory,
		WorkerHost:        "127.0.0.1",
		FirstWorkerPort:   integer("OCCCCAD_GEOMETRY_WORKER_FIRST_PORT", 51100),
		MinimumWorkers:    integer("OCCCCAD_GEOMETRY_WORKER_MIN", 1),
		MaximumWorkers:    integer("OCCCCAD_GEOMETRY_WORKER_MAX", 8),
		GeometryCapacity:  integer("OCCCCAD_GEOMETRY_PER_WORKER", 2),
		IdleTimeout:       duration("OCCCCAD_GEOMETRY_WORKER_IDLE", 5*time.Minute),
		MemoryBudgetBytes: uint64(memoryBudgetMB) * 1024 * 1024,
	})
	defer func() { stop(); app.pool.Close() }()
	if err := app.pool.Start(); err != nil {
		return err
	}
	grpcServer := grpc.NewServer(geometryrpc.ServerOptions()...)
	workerv1.RegisterGeometryWorkerServer(grpcServer, app.pool)
	go func() {
		if err := grpcServer.Serve(routerListener); err != nil {
			slog.Error("geometry router stopped", "error", err)
			serveFailures <- err
			stop()
		}
	}()
	defer grpcServer.GracefulStop()

	defer func() { stop(); app.stopManagedServices() }()
	if err := app.startManagedServices(); err != nil {
		return err
	}
	if value("OCCCCAD_DEV_WEB", "false") == "true" {
		web, err := app.startWeb()
		if err != nil {
			return err
		}
		app.webProcess = web
		defer web.Stop(5 * time.Second)
		go func() {
			<-web.Done()
			if ctx.Err() == nil {
				slog.Error("managed frontend exited", "error", web.Err())
				serveFailures <- fmt.Errorf("managed frontend exited unexpectedly: %v", web.Err())
				stop()
			}
		}()
	}

	management := &http.Server{Addr: value("OCCCCAD_CONTROL_LISTEN", "127.0.0.1:19090"),
		Handler: app.managementHandler(), ReadHeaderTimeout: 5 * time.Second}
	go func() {
		if err := management.Serve(managementListener); err != nil && !errors.Is(err, http.ErrServerClosed) {
			slog.Error("control API stopped", "error", err)
			serveFailures <- err
			stop()
		}
	}()
	defer func() {
		shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = management.Shutdown(shutdown)
	}()

	proxy := &http.Server{
		Addr:    value("OCCCCAD_APP_LISTEN", value("OCCCCAD_SERVER_LISTEN", "0.0.0.0:8080")),
		Handler: app.proxy(), ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout: 2 * time.Hour, WriteTimeout: 2 * time.Hour, IdleTimeout: 60 * time.Second,
	}
	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = proxy.Shutdown(shutdown)
	}()
	slog.Info("occccad application ready", "application", proxy.Addr, "control", management.Addr,
		"geometry_router", app.routerAddress, "api_target", app.managedAPITarget)
	err = proxy.Serve(proxyListener)
	if errors.Is(err, http.ErrServerClosed) {
		select {
		case cause := <-serveFailures:
			return cause
		default:
		}
		return nil
	}
	return err
}

func resolveDataDirectory(servicesDirectory, configured string) string {
	if !filepath.IsAbs(configured) {
		configured = filepath.Join(servicesDirectory, configured)
	}
	return filepath.Clean(configured)
}

func (app *application) startManagedServices() error {
	if err := app.startAPI(); err != nil {
		return err
	}
	if err := waitTCP(app.ctx, app.managedAPITarget, 20*time.Second); err != nil {
		return err
	}
	return app.startJobs()
}

func (app *application) startAPI() error {
	if err := available(app.managedAPITarget); err != nil {
		return err
	}
	api, err := control.StartManagedProcessPassthrough(app.ctx, "api", app.serverBinary, app.servicesDirectory, nil,
		withEnvironment("OCCCCAD_SERVER_LISTEN", app.managedAPITarget,
			"OCCCCAD_GEOMETRY_WORKER_ADDRESS", app.routerAddress,
			"OCCCCAD_DATA_DIR", app.dataDirectory,
			"OCCCCAD_LOG_DIR", app.logDirectory,
			"OCCCCAD_MONITORING_TOKEN", app.monitoringToken))
	if err != nil {
		return err
	}
	app.mu.Lock()
	app.apiProcess = api
	app.mu.Unlock()
	go app.monitorAPI(api)
	return nil
}

func (app *application) startJobs() error {
	jobs, err := control.StartManagedProcessPassthrough(app.ctx, "jobs", app.jobsBinary, app.servicesDirectory, nil,
		withEnvironment("OCCCCAD_GEOMETRY_WORKER_ADDRESS", app.routerAddress,
			"OCCCCAD_DATA_DIR", app.dataDirectory))
	if err != nil {
		return err
	}
	app.mu.Lock()
	app.jobsProcess = jobs
	app.mu.Unlock()
	go app.monitorJobs(jobs)
	return nil
}

func (app *application) monitorAPI(process *control.ManagedProcess) {
	<-process.Done()
	if app.ctx.Err() != nil {
		return
	}
	app.mu.Lock()
	current := app.apiProcess == process
	if current {
		app.apiProcess = nil
	}
	app.mu.Unlock()
	if !current {
		return
	}
	slog.Error("managed API exited; restarting", "error", process.Err())
	select {
	case <-app.ctx.Done():
		return
	case <-time.After(time.Second):
	}
	if err := app.startAPI(); err != nil {
		slog.Error("restart managed API", "error", err)
	}
}

func (app *application) monitorJobs(process *control.ManagedProcess) {
	<-process.Done()
	if app.ctx.Err() != nil {
		return
	}
	app.mu.Lock()
	current, paused := app.jobsProcess == process, app.jobsPaused
	if current {
		app.jobsProcess = nil
	}
	app.mu.Unlock()
	if !current || paused {
		return
	}
	slog.Error("managed Jobs exited; restarting", "error", process.Err())
	select {
	case <-app.ctx.Done():
		return
	case <-time.After(time.Second):
	}
	if err := app.startJobs(); err != nil {
		slog.Error("restart managed Jobs", "error", err)
	}
}

func (app *application) stopManagedServices() {
	app.mu.Lock()
	jobs, api := app.jobsProcess, app.apiProcess
	app.jobsProcess, app.apiProcess = nil, nil
	app.mu.Unlock()
	if jobs != nil {
		_ = jobs.Stop(5 * time.Second)
	}
	if api != nil {
		_ = api.Stop(5 * time.Second)
	}
}

func (app *application) proxy() http.Handler {
	return &httputil.ReverseProxy{
		Director: func(request *http.Request) {
			app.mu.Lock()
			target := app.apiTarget
			app.mu.Unlock()
			request.URL.Scheme = "http"
			request.URL.Host = target
			// Preserve the browser-facing Host header. The API compares it with
			// Origin during WebSocket Upgrade; replacing it with the internal
			// target would reject a legitimate same-origin connection.
		},
		ErrorHandler: func(writer http.ResponseWriter, _ *http.Request, err error) {
			writeJSON(writer, http.StatusBadGateway, map[string]any{
				"error": "selected API service is unavailable", "detail": err.Error()})
		},
	}
}

func (app *application) managementHandler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /control/status", func(writer http.ResponseWriter, _ *http.Request) {
		app.mu.Lock()
		target, paused, apiProcess, jobsProcess := app.apiTarget, app.jobsPaused, app.apiProcess, app.jobsProcess
		app.mu.Unlock()
		writeJSON(writer, http.StatusOK, map[string]any{"apiTarget": target,
			"managedApiTarget": app.managedAPITarget, "jobsPausedForDebug": paused,
			"services": map[string]any{"api": processStatus(apiProcess), "jobs": processStatus(jobsProcess)},
			"geometry": app.pool.Status(), "web": processStatus(app.webProcess), "runtimeId": os.Getenv("OCCCCAD_RUNTIME_ID"), "workspace": app.root, "profile": os.Getenv("OCCCCAD_DEV_PROFILE")})
	})
	mux.HandleFunc("GET /control/monitoring/snapshot", app.monitoringSnapshot)
	mux.HandleFunc("POST /control/debug/api", func(writer http.ResponseWriter, request *http.Request) {
		target, ok := decodeTarget(writer, request)
		if !ok {
			return
		}
		app.mu.Lock()
		app.apiTarget = target
		app.mu.Unlock()
		slog.Info("API debug override enabled", "target", target)
		writeJSON(writer, http.StatusOK, map[string]string{"target": target})
	})
	mux.HandleFunc("DELETE /control/debug/api", func(writer http.ResponseWriter, _ *http.Request) {
		app.mu.Lock()
		app.apiTarget = app.managedAPITarget
		app.mu.Unlock()
		writer.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("POST /control/debug/geometry", func(writer http.ResponseWriter, request *http.Request) {
		target, ok := decodeTarget(writer, request)
		if !ok {
			return
		}
		if err := app.pool.SetDebugAddress(target); err != nil {
			writeJSON(writer, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(writer, http.StatusOK, map[string]string{"target": target})
	})
	mux.HandleFunc("DELETE /control/debug/geometry", func(writer http.ResponseWriter, _ *http.Request) {
		_ = app.pool.SetDebugAddress("")
		writer.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("POST /control/debug/jobs", func(writer http.ResponseWriter, _ *http.Request) {
		app.mu.Lock()
		if app.jobsPaused {
			app.mu.Unlock()
			writer.WriteHeader(http.StatusNoContent)
			return
		}
		process := app.jobsProcess
		app.jobsProcess, app.jobsPaused = nil, true
		app.mu.Unlock()
		if process != nil {
			_ = process.Stop(5 * time.Second)
		}
		writer.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("DELETE /control/debug/jobs", func(writer http.ResponseWriter, _ *http.Request) {
		app.mu.Lock()
		if !app.jobsPaused {
			app.mu.Unlock()
			writer.WriteHeader(http.StatusNoContent)
			return
		}
		app.jobsPaused = false
		app.mu.Unlock()
		if err := app.startJobs(); err != nil {
			writeJSON(writer, http.StatusInternalServerError, map[string]string{"error": err.Error()})
			return
		}
		writer.WriteHeader(http.StatusNoContent)
	})
	return mux
}

func (app *application) monitoringSnapshot(writer http.ResponseWriter, request *http.Request) {
	host, _, err := net.SplitHostPort(request.RemoteAddr)
	if err != nil || net.ParseIP(host) == nil || !net.ParseIP(host).IsLoopback() {
		writeJSON(writer, http.StatusForbidden, map[string]string{"error": "monitoring is only available on loopback"})
		return
	}
	app.mu.Lock()
	apiProcess, jobsProcess := app.apiProcess, app.jobsProcess
	app.mu.Unlock()
	processes := []monitoring.Process{{ID: "control", Kind: "control", PID: os.Getpid(), Running: true},
		{ID: "api", Kind: "api", PID: processPID(apiProcess), Running: processRunning(apiProcess)},
		{ID: "jobs", Kind: "jobs", PID: processPID(jobsProcess), Running: processRunning(jobsProcess)}}
	geometryProcesses, geometryStatus, geometryDebug := app.pool.MonitoringProcesses()
	processes = append(processes, geometryProcesses...)
	warnings := []string{}
	for index := range processes {
		sampled, err := app.processSampler.Sample(processes[index])
		processes[index] = sampled
		if err != nil && processes[index].Running {
			warnings = append(warnings, err.Error())
		}
	}
	business := monitoring.Business{Counts: map[string]int{}}
	internalRequest, _ := http.NewRequestWithContext(request.Context(), http.MethodGet,
		"http://"+app.managedAPITarget+"/internal/monitoring/snapshot", nil)
	internalRequest.Header.Set("X-Occccad-Monitoring-Token", app.monitoringToken)
	response, err := (&http.Client{Timeout: 750 * time.Millisecond}).Do(internalRequest)
	if err != nil {
		warnings = append(warnings, "API business metrics unavailable: "+err.Error())
	} else {
		defer response.Body.Close()
		if response.StatusCode != http.StatusOK || json.NewDecoder(response.Body).Decode(&business) != nil {
			warnings = append(warnings, "API business metrics unavailable")
		}
	}
	parameters := map[string]string{
		"application": value("OCCCCAD_APP_LISTEN", value("OCCCCAD_SERVER_LISTEN", "0.0.0.0:8080")),
		"control":     value("OCCCCAD_CONTROL_LISTEN", "127.0.0.1:19090"), "api": app.managedAPITarget,
		"geometryRouter": app.routerAddress, "dataDirectory": app.dataDirectory,
		"geometryDebugOverride": geometryDebug,
	}
	writeJSON(writer, http.StatusOK, monitoring.Snapshot{Schema: monitoring.Schema, GeneratedAt: time.Now().UTC(),
		Host:      monitoring.Host{GoVersion: runtime.Version(), GOOS: runtime.GOOS, GOARCH: runtime.GOARCH, CPUs: runtime.NumCPU()},
		Processes: processes, Geometry: geometryStatus, Business: business, Parameters: parameters, Warnings: warnings})
}

func processPID(process *control.ManagedProcess) int {
	if process == nil {
		return 0
	}
	return process.PID()
}
func processRunning(process *control.ManagedProcess) bool { return process != nil && process.Running() }

func randomToken() string {
	buffer := make([]byte, 32)
	if _, err := rand.Read(buffer); err != nil {
		panic("cannot create monitoring token: " + err.Error())
	}
	return hex.EncodeToString(buffer)
}

func processStatus(process *control.ManagedProcess) map[string]any {
	if process == nil {
		return map[string]any{"running": false, "pid": 0}
	}
	return map[string]any{"running": process.Running(), "pid": process.PID()}
}

func decodeTarget(writer http.ResponseWriter, request *http.Request) (string, bool) {
	var input struct {
		Target string `json:"target"`
	}
	if json.NewDecoder(request.Body).Decode(&input) != nil || strings.TrimSpace(input.Target) == "" {
		writeJSON(writer, http.StatusBadRequest, map[string]string{"error": "target is required"})
		return "", false
	}
	if err := requireLoopback(input.Target); err != nil {
		writeJSON(writer, http.StatusBadRequest, map[string]string{"error": "target must be numeric loopback host:port"})
		return "", false
	}
	return input.Target, true
}

func writeJSON(writer http.ResponseWriter, status int, value any) {
	writer.Header().Set("Content-Type", "application/json")
	writer.WriteHeader(status)
	_ = json.NewEncoder(writer).Encode(value)
}

func withEnvironment(values ...string) []string {
	overrides := map[string]string{}
	for index := 0; index < len(values); index += 2 {
		overrides[values[index]] = values[index+1]
	}
	result := make([]string, 0, len(os.Environ())+len(overrides))
	for _, entry := range os.Environ() {
		key, _, _ := strings.Cut(entry, "=")
		if _, replaced := overrides[key]; !replaced {
			result = append(result, entry)
		}
	}
	for key, value := range overrides {
		result = append(result, key+"="+value)
	}
	return result
}

func waitTCP(ctx context.Context, address string, timeout time.Duration) error {
	deadline := time.Now().Add(timeout)
	for {
		connection, err := net.DialTimeout("tcp", address, 300*time.Millisecond)
		if err == nil {
			_ = connection.Close()
			return nil
		}
		if time.Now().After(deadline) {
			return fmt.Errorf("service %s did not become ready: %w", address, err)
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(100 * time.Millisecond):
		}
	}
}

func value(name, fallback string) string {
	if result := strings.TrimSpace(os.Getenv(name)); result != "" {
		return result
	}
	return fallback
}
func integer(name string, fallback int) int {
	result, err := strconv.Atoi(value(name, ""))
	if err != nil || result < 1 {
		return fallback
	}
	return result
}
func duration(name string, fallback time.Duration) time.Duration {
	result, err := time.ParseDuration(value(name, ""))
	if err != nil || result <= 0 {
		return fallback
	}
	return result
}

// Control owns the optional frontend and only the processes it starts.
func (app *application) startWeb() (*control.ManagedProcess, error) {
	address := value("OCCCCAD_WEB_LISTEN", "0.0.0.0:5173")
	if err := available(address); err != nil {
		return nil, err
	}
	host, port, _ := net.SplitHostPort(address)
	p, err := control.StartManagedProcess(app.ctx, "web", "pnpm", filepath.Join(app.root, "web/apps/cad"), []string{"dev", "--host", host, "--port", port, "--strictPort"}, os.Environ())
	if err != nil {
		return nil, err
	}
	if err = waitTCP(app.ctx, address, 20*time.Second); err != nil {
		p.Stop(5 * time.Second)
		return nil, err
	}
	if !p.Running() {
		p.Stop(5 * time.Second)
		return nil, fmt.Errorf("frontend exited during startup")
	}
	return p, nil
}
func requireLoopback(address string) error {
	host, _, err := net.SplitHostPort(address)
	if err != nil {
		return err
	}
	ip := net.ParseIP(host)
	if ip == nil || !ip.IsLoopback() {
		return fmt.Errorf("management/debug listener must be numeric loopback: %s", address)
	}
	return nil
}
func available(address string) error {
	listener, err := net.Listen("tcp", address)
	if err != nil {
		return fmt.Errorf("configured port unavailable (no process was killed): %s: %w", address, err)
	}
	return listener.Close()
}
