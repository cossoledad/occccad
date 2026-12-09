package observability

import (
	"encoding/json"
	"log/slog"
	"os"
	"path/filepath"
	"testing"
)

func TestConfiguredLogRecord(t *testing.T) {
	old := slog.Default()
	defer slog.SetDefault(old)
	t.Setenv("OCCCCAD_LOG_OUTPUT", "file")
	dir := t.TempDir()
	if err := ConfigureLogging("api", dir); err != nil {
		t.Fatal(err)
	}
	slog.Info("http request", "request_id", "request", "trace_id", "trace")
	b, err := os.ReadFile(filepath.Join(dir, "api.log"))
	if err != nil {
		t.Fatal(err)
	}
	var fields map[string]any
	if json.Unmarshal(b, &fields) != nil || fields["msg"] != "http request" || fields["request_id"] != "request" || fields["trace_id"] != "trace" || fields["service.name"] != "api" {
		t.Fatal("invalid structured record")
	}
}

func BenchmarkRequestLog(b *testing.B) {
	for _, mode := range []string{"console", "file"} {
		b.Run(mode, func(b *testing.B) {
			prior := slog.Default()
			defer slog.SetDefault(prior)
			// Model a continuously draining console, excluding terminal painting.
			console, err := os.OpenFile(os.DevNull, os.O_WRONLY, 0)
			if err != nil {
				b.Fatal(err)
			}
			defer console.Close()
			saved := os.Stdout
			os.Stdout = console
			defer func() { os.Stdout = saved }()
			b.Setenv("OCCCCAD_LOG_OUTPUT", mode)
			if err := ConfigureLogging("api", b.TempDir()); err != nil {
				b.Fatal(err)
			}
			b.ReportAllocs()
			b.ResetTimer()
			for b.Loop() {
				slog.Info("http request", "request_id", "benchmark-request", "trace_id", "benchmark-trace", "status", 200)
			}
		})
	}
}
