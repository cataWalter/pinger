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
	defaultGCPercent               = 50
	lowSpecGCPercent               = 50
	diskCacheGCPercent             = 25
	lowSpecInitialHistoryLimit     = 50
	diskCacheInitialHistoryLimit   = 30
	lowSpecEventBatchFlushInterval = 250 * time.Millisecond
	diskCacheReleaseCooldown       = 30 * time.Second
)

var lowSpecRuntimeMu sync.Mutex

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

// applyMemoryProfile sets the Go GC target for the active profile and optionally returns unused
// heap pages to the OS. Startup skips the immediate sweep to avoid stalling window creation.
func applyMemoryProfile(lowSpec, diskCache bool) {
	applyMemoryProfileWithRelease(lowSpec, diskCache, true)
}

func applyMemoryProfileWithRelease(lowSpec, diskCache, freeMemory bool) {
	lowSpecRuntimeMu.Lock()
	defer lowSpecRuntimeMu.Unlock()
	target := defaultGCPercent
	switch {
	case diskCache:
		target = diskCacheGCPercent
	case lowSpec:
		target = lowSpecGCPercent
	}
	debug.SetGCPercent(target)
	if freeMemory {
		debug.FreeOSMemory()
	}
}

func applyLowSpecRuntime(enabled bool) {
	applyMemoryProfile(enabled, false)
}

func (s *AppService) applyPerformancePreferences(preferences map[string]any) {
	s.applyPerformancePreferencesWithRelease(preferences, true)
}

func (s *AppService) applyPerformancePreferencesWithRelease(preferences map[string]any, freeMemory bool) {
	lowSpec := lowSpecModeEnabled(preferences)
	diskCache := diskCacheModeEnabled(preferences)
	s.diskCacheEnabled.Store(diskCache)
	applyMemoryProfileWithRelease(lowSpec, diskCache, freeMemory)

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
