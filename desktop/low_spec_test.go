package desktop

import (
	"context"
	"runtime/debug"
	"testing"
	"time"
)

func TestLowSpecHelpers(t *testing.T) {
	if got := eventBatchFlushIntervalFor(nil); got != defaultEventBatchFlushInterval {
		t.Fatalf("default flush interval = %v, want %v", got, defaultEventBatchFlushInterval)
	}
	if got := eventBatchFlushIntervalFor(map[string]any{lowSpecPreferenceKey: true}); got != lowSpecEventBatchFlushInterval {
		t.Fatalf("low-spec flush interval = %v, want %v", got, lowSpecEventBatchFlushInterval)
	}
	if got := initialHistoryLimitFor(map[string]any{"history.initial_messages": "100"}); got != 100 {
		t.Fatalf("default initial history limit = %d, want 100", got)
	}
	if got := initialHistoryLimitFor(map[string]any{"history.initial_messages": "100", lowSpecPreferenceKey: true}); got != lowSpecInitialHistoryLimit {
		t.Fatalf("low-spec initial history limit = %d, want %d", got, lowSpecInitialHistoryLimit)
	}
	if got := initialHistoryLimitFor(map[string]any{"history.initial_messages": "20", lowSpecPreferenceKey: true}); got != 20 {
		t.Fatalf("low-spec respects smaller user history limit: got %d, want 20", got)
	}
	if got := initialHistoryLimitFor(map[string]any{"history.initial_messages": "100", diskCachePreferenceKey: true}); got != diskCacheInitialHistoryLimit {
		t.Fatalf("disk-cache initial history limit = %d, want %d", got, diskCacheInitialHistoryLimit)
	}
	if got := initialHistoryLimitFor(map[string]any{"history.initial_messages": "15", diskCachePreferenceKey: true}); got != 15 {
		t.Fatalf("disk-cache respects smaller user history limit: got %d, want 15", got)
	}
	if got := eventBatchFlushIntervalFor(map[string]any{diskCachePreferenceKey: true}); got != lowSpecEventBatchFlushInterval {
		t.Fatalf("disk-cache flush interval = %v, want %v", got, lowSpecEventBatchFlushInterval)
	}
}

func TestApplyMemoryProfileSetsGCPercentPerMode(t *testing.T) {
	original := debug.SetGCPercent(100)
	debug.SetGCPercent(original)
	t.Cleanup(func() {
		debug.SetGCPercent(original)
	})

	applyMemoryProfile(false, false)
	if got := debug.SetGCPercent(defaultGCPercent); got != defaultGCPercent {
		t.Fatalf("GC percent in default mode = %d, want %d", got, defaultGCPercent)
	}

	applyLowSpecRuntime(true)
	if got := debug.SetGCPercent(lowSpecGCPercent); got != lowSpecGCPercent {
		t.Fatalf("GC percent in low-spec mode = %d, want %d", got, lowSpecGCPercent)
	}

	applyMemoryProfile(false, true)
	if got := debug.SetGCPercent(diskCacheGCPercent); got != diskCacheGCPercent {
		t.Fatalf("GC percent in disk-cache mode = %d, want %d", got, diskCacheGCPercent)
	}

	applyMemoryProfile(false, false)
	if got := debug.SetGCPercent(defaultGCPercent); got != defaultGCPercent {
		t.Fatalf("GC percent after leaving low-spec and disk-cache = %d, want %d", got, defaultGCPercent)
	}
}

func TestEventBatcherDynamicFlushIntervalAndOnDemandTimer(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	batcher, emissions := newRecordingEventBatcher(time.Hour)
	batcher.Start(ctx)

	batcher.EnqueueMessage(MessageItem{RoomID: "!room:example.org", Message: Message{ID: "$delayed"}})
	batcher.SetFlushInterval(15 * time.Millisecond)

	select {
	case emitted := <-emissions:
		if len(emitted.payload.NewMessages) != 1 || emitted.payload.NewMessages[0].Message.ID != "$delayed" {
			t.Fatalf("emitted messages = %+v, want $delayed", emitted.payload.NewMessages)
		}
	case <-time.After(500 * time.Millisecond):
		t.Fatal("batcher did not flush after SetFlushInterval shortened the delay")
	}
	if got := batcher.FlushInterval(); got != 15*time.Millisecond {
		t.Fatalf("FlushInterval() = %v, want 15ms", got)
	}
}
