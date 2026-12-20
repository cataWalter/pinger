package desktop

import (
	"slices"
	"testing"

	"github.com/wailsapp/wails/v3/pkg/application"
)

func TestIsMacAppBundlePathDistinguishesBundledAppFromDevBinary(t *testing.T) {
	for _, testCase := range []struct {
		path string
		want bool
	}{
		{"/Applications/Pinger.app/Contents/MacOS/Pinger", true},
		{"/Users/dev/Pinger/Gomuks-Desktop/bin/pinger-dev", false},
		{"/Users/dev/Pinger.app/Contents/Resources/pinger-dev", false},
	} {
		if got := isMacAppBundlePath(testCase.path); got != testCase.want {
			t.Errorf("isMacAppBundlePath(%q) = %v, want %v", testCase.path, got, testCase.want)
		}
	}
}

func TestWindowsBrowserArgsForLowSpecModeDisablesGPURendering(t *testing.T) {
	got := windowsBrowserArgsFor(map[string]any{"appearance.low_spec_mode": true})
	for _, flag := range []string{
		"--disable-gpu",
		"--disable-gpu-compositing",
		"--disable-accelerated-2d-canvas",
		"--disable-accelerated-video-decode",
		"--disable-smooth-scrolling",
		"--disable-features=BackForwardCache",
		"--renderer-process-limit=1",
	} {
		if !slices.Contains(got, flag) {
			t.Fatalf("windowsBrowserArgsFor(low spec) = %v, want %s", got, flag)
		}
	}
	if got := windowsBrowserArgsFor(map[string]any{"appearance.low_spec_mode": false}); len(got) != 0 {
		t.Fatalf("windowsBrowserArgsFor(default) = %v, want none", got)
	}

	diskOnly := windowsBrowserArgsFor(map[string]any{"storage.disk_cache_mode": true})
	for _, flag := range []string{
		"--disable-features=BackForwardCache",
		"--renderer-process-limit=1",
		"--disk-cache-size=104857600",
		"--media-cache-size=104857600",
		"--js-flags=--max-old-space-size=192",
	} {
		if !slices.Contains(diskOnly, flag) {
			t.Fatalf("windowsBrowserArgsFor(disk cache) = %v, want %s", diskOnly, flag)
		}
	}
	if slices.Contains(diskOnly, "--disable-gpu") {
		t.Fatalf("windowsBrowserArgsFor(disk cache only) should not disable GPU: %v", diskOnly)
	}
}

func TestLinuxWebviewGpuPolicyForLowSpecModeDisablesHardwareAcceleration(t *testing.T) {
	if got := linuxWebviewGpuPolicyFor(map[string]any{"appearance.low_spec_mode": true}); got != application.WebviewGpuPolicyNever {
		t.Fatalf("linuxWebviewGpuPolicyFor(low spec) = %v, want %v", got, application.WebviewGpuPolicyNever)
	}
	if got := linuxWebviewGpuPolicyFor(map[string]any{"appearance.low_spec_mode": false}); got != application.WebviewGpuPolicyAlways {
		t.Fatalf("linuxWebviewGpuPolicyFor(default) = %v, want %v", got, application.WebviewGpuPolicyAlways)
	}
}

func TestWindowBackdropForLowSpecModeUsesOpaqueBackdrop(t *testing.T) {
	if got := windowBackdropFor(map[string]any{"appearance.low_spec_mode": true}); got != application.MacBackdropNormal {
		t.Fatalf("windowBackdropFor(low spec) = %v, want %v", got, application.MacBackdropNormal)
	}
}

func TestWindowBackdropForDefaultUsesMacWindowBackdrop(t *testing.T) {
	for _, preferences := range []map[string]any{nil, {}, {"appearance.low_spec_mode": false}} {
		if got := windowBackdropFor(preferences); got != macWindowBackdrop {
			t.Fatalf("windowBackdropFor(%v) = %v, want %v", preferences, got, macWindowBackdrop)
		}
	}
}
