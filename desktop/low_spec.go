package desktop

import (
	"context"
	"runtime/debug"
	"strconv"
	"sync"
	"time"
)

const (
	lowSpecPreferenceKey           = "appearance.low_spec_mode"
	diskCachePreferenceKey         = "storage.disk_cache_mode"
	lowSpecGCPercent               = 50
	diskCacheGCPercent             = 25
	lowSpecInitialHistoryLimit     = 50
	diskCacheInitialHistoryLimit   = 30
	lowSpecEventBatchFlushInterval = 250 * time.Millisecond
	diskCacheReleaseCooldown       = 30 * time.Second
)

var (
	lowSpecRuntimeMu   sync.Mutex
	lowSpecBaselineGC  int
	lowSpecBaselineSet bool
)

func lowSpecModeEnabled(preferences map[string]any) bool {
	lowSpec, _ := preferences[lowSpecPreferenceKey].(bool)
	return lowSpec
}

func diskCacheModeEnabled(preferences map[string]any) bool {
	diskCache, _ := preferences[diskCachePreferenceKey].(bool)
	return diskCache
}

func eventBatchFlushIntervalFor(preferences map[string]any) time.Duration {
	if lowSpecModeEnabled(preferences) || diskCacheModeEnabled(preferences) {
		return lowSpecEventBatchFlushInterval
	}
	return defaultEventBatchFlushInterval
}

func initialHistoryLimitFor(preferences map[string]any) int {
	limit := 100
	if configured, ok := preferences["history.initial_messages"].(string); ok {
		if value, err := strconv.Atoi(configured); err == nil && value > 0 {
			limit = value
		}
	}
	if diskCacheModeEnabled(preferences) && limit > diskCacheInitialHistoryLimit {
		return diskCacheInitialHistoryLimit
	}
	if lowSpecModeEnabled(preferences) && limit > lowSpecInitialHistoryLimit {
		return lowSpecInitialHistoryLimit
	}
	return limit
}

// applyMemoryProfile adjusts Go GC headroom for low-spec / disk-cache modes and returns unused
// heap pages to the OS, restoring the original GOGC target when both modes are off.
func applyMemoryProfile(lowSpec, diskCache bool) {
	lowSpecRuntimeMu.Lock()
	defer lowSpecRuntimeMu.Unlock()
	target := -1
	switch {
	case diskCache:
		target = diskCacheGCPercent
	case lowSpec:
		target = lowSpecGCPercent
	}
	if !lowSpecBaselineSet {
		probe := target
		if probe < 0 {
			probe = lowSpecGCPercent
		}
		previous := debug.SetGCPercent(probe)
		lowSpecBaselineGC = previous
		lowSpecBaselineSet = true
		if target < 0 {
			debug.SetGCPercent(previous)
			return
		}
		debug.FreeOSMemory()
		return
	}
	if target >= 0 {
		debug.SetGCPercent(target)
		debug.FreeOSMemory()
		return
	}
	debug.SetGCPercent(lowSpecBaselineGC)
}

func applyLowSpecRuntime(enabled bool) {
	applyMemoryProfile(enabled, false)
}

func (s *AppService) applyPerformancePreferences(preferences map[string]any) {
	lowSpec := lowSpecModeEnabled(preferences)
	diskCache := diskCacheModeEnabled(preferences)
	s.diskCacheEnabled.Store(diskCache)
	applyMemoryProfile(lowSpec, diskCache)

	if s.sharedPreferences != nil {
		s.sharedPreferences.SetDiskCacheMode(diskCache)
	}
	s.localAIChatMu.Lock()
	localStore := s.localAIChats
	s.localAIChatMu.Unlock()
	if localStore != nil {
		localStore.setDiskCacheMode(diskCache)
	}

	client := s.currentClient()
	if client == nil {
		return
	}
	ctx := s.ctx
	if ctx == nil {
		ctx = context.Background()
	}
	client.SetDiskCacheMode(ctx, diskCache)
	if lowSpec && !diskCache {
		client.ReleaseMemory(ctx)
	}
}

// releaseMemoryOnRoomSwitch frees departing-room caches and returns heap pages to the OS when
// disk-cache mode is active, throttled so rapid room navigation does not thrash a spinning HDD.
func (s *AppService) releaseMemoryOnRoomSwitch() {
	if !s.diskCacheEnabled.Load() {
		return
	}
	now := time.Now().Unix()
	previous := s.lastMemoryReleaseUnix.Load()
	if previous > 0 && now-previous < int64(diskCacheReleaseCooldown/time.Second) {
		return
	}
	if !s.lastMemoryReleaseUnix.CompareAndSwap(previous, now) {
		return
	}
	if client := s.currentClient(); client != nil {
		ctx := s.ctx
		if ctx == nil {
			ctx = context.Background()
		}
		client.ReleaseMemory(ctx)
	}
	debug.FreeOSMemory()
}
