package desktop

import (
	"testing"

	"github.com/wailsapp/wails/v3/pkg/application"
	sharedpreferences "mychat/preferences"
)

func TestClampWindowGeometryKeepsDisconnectedMonitorOnScreen(t *testing.T) {
	primary := application.Rect{X: 0, Y: 0, Width: 1920, Height: 1080}

	// Previously saved on a disconnected display to the right at X=2400.
	saved := windowGeometry{Width: 1400, Height: 900, X: 2400, Y: 120, HasPosition: true}
	clamped := clampWindowGeometry(saved, []application.Rect{primary})
	if clamped.X+clamped.Width > primary.X+primary.Width || clamped.X < primary.X {
		t.Fatalf("clamped X=%d Width=%d outside primary %+v", clamped.X, clamped.Width, primary)
	}
	if clamped.Y+clamped.Height > primary.Y+primary.Height || clamped.Y < primary.Y {
		t.Fatalf("clamped Y=%d Height=%d outside primary %+v", clamped.Y, clamped.Height, primary)
	}

	// Oversized window gets shrunk to fit display work area.
	oversized := windowGeometry{Width: 3200, Height: 2000, X: -400, Y: -200, HasPosition: true}
	clamped = clampWindowGeometry(oversized, []application.Rect{primary})
	if clamped.Width != 1920 || clamped.Height != 1080 || clamped.X != 0 || clamped.Y != 0 {
		t.Fatalf("oversized clamped = %+v, want fit to 1920x1080 at 0,0", clamped)
	}
}

func TestClampWindowGeometryPreservesSecondaryDisplay(t *testing.T) {
	areas := []application.Rect{
		{X: 0, Y: 0, Width: 1920, Height: 1080},
		{X: 1920, Y: 0, Width: 2560, Height: 1440},
	}
	saved := windowGeometry{Width: 1280, Height: 820, X: 2100, Y: 150, HasPosition: true}
	clamped := clampWindowGeometry(saved, areas)
	if clamped != saved {
		t.Fatalf("secondary display window altered: got %+v, want %+v", clamped, saved)
	}
}

func TestApplyWindowGeometryOptionsAndPreferenceValidation(t *testing.T) {
	encoded := `{"width":1320,"height":860,"x":140,"y":80,"hasPosition":true,"maximized":true}`
	if err := sharedpreferences.Validate(windowGeometryPreferenceKey, encoded); err != nil {
		t.Fatalf("Validate(window.geometry) error = %v", err)
	}
	if err := sharedpreferences.Validate(windowGeometryPreferenceKey, `{"width":10,"height":10}`); err == nil {
		t.Fatal("expected tiny window dimensions to fail validation")
	}

	opts := application.WebviewWindowOptions{Width: defaultMainWindowWidth, Height: defaultMainWindowHeight}
	applyWindowGeometryOptions(&opts, map[string]any{windowGeometryPreferenceKey: encoded}, []application.Rect{{X: 0, Y: 0, Width: 1920, Height: 1080}})
	if opts.Width != 1320 || opts.Height != 860 || opts.X != 140 || opts.Y != 80 {
		t.Fatalf("applied geometry = (%dx%d at %d,%d), want 1320x860 at 140,80", opts.Width, opts.Height, opts.X, opts.Y)
	}
	if opts.InitialPosition != application.WindowXY || opts.StartState != application.WindowStateMaximised {
		t.Fatalf("applied flags = (pos=%v, state=%v), want WindowXY + WindowStateMaximised", opts.InitialPosition, opts.StartState)
	}
}
