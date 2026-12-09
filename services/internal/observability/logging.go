package observability

import (
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
)

// ConfigureLogging chooses a single destination before the service starts its
// goroutines. Native and supervised Go services use the same environment knobs.
func ConfigureLogging(service, directory string) error {
	output := os.Stdout
	switch mode := os.Getenv("OCCCCAD_LOG_OUTPUT"); mode {
	case "", "console":
	case "file":
		if directory == "" {
			directory = "./logs"
		}
		if err := os.MkdirAll(directory, 0750); err != nil {
			return err
		}
		file, err := os.OpenFile(filepath.Join(directory, service+".log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0640)
		if err != nil {
			return err
		}
		output = file // process lifetime
	default:
		return fmt.Errorf("unknown OCCCCAD_LOG_OUTPUT %q", mode)
	}
	level := slog.LevelInfo
	if strings.EqualFold(os.Getenv("OCCCCAD_LOG_LEVEL"), "debug") {
		level = slog.LevelDebug
	}
	slog.SetDefault(slog.New(slog.NewJSONHandler(output, &slog.HandlerOptions{Level: level, AddSource: level == slog.LevelDebug})).With("service.name", service))
	return nil
}
