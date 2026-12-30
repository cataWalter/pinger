package logging

import (
	"fmt"
	"io"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/rs/zerolog"
	"github.com/rs/zerolog/log"
)

var (
	startupProfileOnce    sync.Once
	startupProfileEnabled bool
	startupOrigin         time.Time
)

func startupProfiling() bool {
	startupProfileOnce.Do(func() {
		startupProfileEnabled = strings.TrimSpace(os.Getenv("PINGER_PROFILE_STARTUP")) == "1"
		startupOrigin = time.Now()
	})
	return startupProfileEnabled
}

// StartTiming records the beginning of a named startup phase when
// PINGER_PROFILE_STARTUP=1. It returns a finish function safe to defer.
func StartTiming(stage string) func() {
	if !startupProfiling() {
		return func() {}
	}
	started := time.Now()
	return func() {
		now := time.Now()
		fmt.Fprintf(os.Stderr, "[startup] %-36s %6.1f ms  (t+%7.1f ms)\n",
			stage,
			float64(now.Sub(started))/float64(time.Millisecond),
			float64(now.Sub(startupOrigin))/float64(time.Millisecond),
		)
	}
}

// MarkStartup logs a single timestamped startup milestone when PINGER_PROFILE_STARTUP=1.
func MarkStartup(stage string) {
	if !startupProfiling() {
		return
	}
	fmt.Fprintf(os.Stderr, "[startup] %-36s    ---     (t+%7.1f ms)\n",
		stage,
		float64(time.Since(startupOrigin))/float64(time.Millisecond),
	)
}

func Configure() error {
	level := zerolog.InfoLevel
	if value := strings.TrimSpace(os.Getenv("PINGER_LOG_LEVEL")); value != "" {
		switch strings.ToLower(value) {
		case "trace", "debug", "info", "warn", "error", "fatal":
		default:
			return fmt.Errorf("invalid PINGER_LOG_LEVEL %q (choose trace, debug, info, warn, error, or fatal)", value)
		}
		parsed, err := zerolog.ParseLevel(strings.ToLower(value))
		if err != nil {
			return fmt.Errorf("invalid PINGER_LOG_LEVEL %q (choose trace, debug, info, warn, error, or fatal)", value)
		}
		level = parsed
	}
	zerolog.SetGlobalLevel(level)
	log.Logger = zerolog.New(zerolog.ConsoleWriter{
		Out:        os.Stderr,
		TimeFormat: "15:04:05.000",
	}).
		Level(level).
		With().
		Timestamp().
		Logger()
	return nil
}

func New(output io.Writer, component string) zerolog.Logger {
	writer := zerolog.ConsoleWriter{
		Out:        output,
		TimeFormat: "15:04:05.000",
	}
	return zerolog.New(writer).
		Level(zerolog.GlobalLevel()).
		With().
		Timestamp().
		Str("component", component).
		Logger()
}

func For(component string) *zerolog.Logger {
	logger := log.With().Str("component", component).Logger()
	return &logger
}

func init() {
	zerolog.TimeFieldFormat = time.RFC3339Nano
}
