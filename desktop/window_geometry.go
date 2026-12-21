package desktop

import (
	"encoding/json"
	"log"
	"sync"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
)

const (
	windowGeometryPreferenceKey = "window.geometry"
	defaultMainWindowWidth      = 1100
	defaultMainWindowHeight     = 720
	minMainWindowWidth          = 760
	minMainWindowHeight         = 520
	windowGeometrySaveDelay     = 400 * time.Millisecond
)

type windowGeometry struct {
	Width       int  `json:"width"`
	Height      int  `json:"height"`
	X           int  `json:"x,omitempty"`
	Y           int  `json:"y,omitempty"`
	HasPosition bool `json:"hasPosition,omitempty"`
	Maximized   bool `json:"maximized,omitempty"`
}

func parseWindowGeometry(values map[string]any) (windowGeometry, bool) {
	raw, ok := values[windowGeometryPreferenceKey].(string)
	if !ok || raw == "" {
		return windowGeometry{}, false
	}
	var geom windowGeometry
	if err := json.Unmarshal([]byte(raw), &geom); err != nil {
		return windowGeometry{}, false
	}
	if geom.Width < minMainWindowWidth || geom.Height < minMainWindowHeight {
		return windowGeometry{}, false
	}
	return geom, true
}

// clampWindowGeometry ensures saved bounds fit on an available display work area so
// disconnecting a monitor never restores the window off-screen.
func clampWindowGeometry(geom windowGeometry, workAreas []application.Rect) windowGeometry {
	if geom.Width < minMainWindowWidth {
		geom.Width = defaultMainWindowWidth
	}
	if geom.Height < minMainWindowHeight {
		geom.Height = defaultMainWindowHeight
	}
	if len(workAreas) == 0 {
		return geom
	}

	target := workAreas[0]
	if geom.HasPosition {
		centerX := geom.X + geom.Width/2
		centerY := geom.Y + geom.Height/2
		bestOverlap := -1
		for _, area := range workAreas {
			if area.Width <= 0 || area.Height <= 0 {
				continue
			}
			if centerX >= area.X && centerX < area.X+area.Width && centerY >= area.Y && centerY < area.Y+area.Height {
				target = area
				break
			}
			overlapW := max(0, min(geom.X+geom.Width, area.X+area.Width)-max(geom.X, area.X))
			overlapH := max(0, min(geom.Y+geom.Height, area.Y+area.Height)-max(geom.Y, area.Y))
			if overlap := overlapW * overlapH; overlap > bestOverlap {
				bestOverlap = overlap
				target = area
			}
		}
	}

	if target.Width > 0 {
		maxW := max(minMainWindowWidth, target.Width)
		if geom.Width > maxW {
			geom.Width = maxW
		}
	}
	if target.Height > 0 {
		maxH := max(minMainWindowHeight, target.Height)
		if geom.Height > maxH {
			geom.Height = maxH
		}
	}
	if geom.HasPosition && target.Width > 0 && target.Height > 0 {
		minX := target.X
		maxX := max(minX, target.X+target.Width-geom.Width)
		if geom.X < minX {
			geom.X = minX
		} else if geom.X > maxX {
			geom.X = maxX
		}
		minY := target.Y
		maxY := max(minY, target.Y+target.Height-geom.Height)
		if geom.Y < minY {
			geom.Y = minY
		} else if geom.Y > maxY {
			geom.Y = maxY
		}
	}
	return geom
}

func screenWorkAreas(app *application.App) []application.Rect {
	if app == nil || app.Screen == nil {
		return nil
	}
	screens := app.Screen.GetAll()
	areas := make([]application.Rect, 0, len(screens))
	if primary := app.Screen.GetPrimary(); primary != nil && primary.WorkArea.Width > 0 && primary.WorkArea.Height > 0 {
		areas = append(areas, primary.WorkArea)
	}
	for _, screen := range screens {
		if screen == nil || screen.WorkArea.Width <= 0 || screen.WorkArea.Height <= 0 {
			continue
		}
		if len(areas) > 0 && screen.WorkArea == areas[0] {
			continue
		}
		areas = append(areas, screen.WorkArea)
	}
	return areas
}

func applyWindowGeometryOptions(options *application.WebviewWindowOptions, values map[string]any, workAreas []application.Rect) {
	geom, ok := parseWindowGeometry(values)
	if !ok {
		return
	}
	geom = clampWindowGeometry(geom, workAreas)
	options.Width = geom.Width
	options.Height = geom.Height
	if geom.HasPosition {
		options.InitialPosition = application.WindowXY
		options.X = geom.X
		options.Y = geom.Y
	}
	if geom.Maximized {
		options.StartState = application.WindowStateMaximised
	}
}

type windowGeometryTracker struct {
	mu       sync.Mutex
	timer    *time.Timer
	last     windowGeometry
	hasLast  bool
	saveFunc func(string) error
}

func newWindowGeometryTracker(initial map[string]any, saveFunc func(string) error) *windowGeometryTracker {
	tracker := &windowGeometryTracker{saveFunc: saveFunc}
	if geom, ok := parseWindowGeometry(initial); ok {
		tracker.last = geom
		tracker.hasLast = true
	}
	return tracker
}

func (t *windowGeometryTracker) capture(window *application.WebviewWindow, immediate bool) {
	if window == nil || window.IsMinimised() {
		return
	}
	maximized := window.IsMaximised()
	width, height := window.Size()
	x, y := window.Position()

	t.mu.Lock()
	var next windowGeometry
	if maximized && t.hasLast && t.last.Width >= minMainWindowWidth && t.last.Height >= minMainWindowHeight {
		// Preserve the unmaximized restore bounds when maximized.
		next = t.last
		next.Maximized = true
	} else {
		if width < minMainWindowWidth || height < minMainWindowHeight {
			t.mu.Unlock()
			return
		}
		next = windowGeometry{
			Width:       width,
			Height:      height,
			X:           x,
			Y:           y,
			HasPosition: true,
			Maximized:   maximized,
		}
	}
	if t.hasLast && t.last == next {
		t.mu.Unlock()
		return
	}
	t.last = next
	t.hasLast = true
	if t.timer != nil {
		t.timer.Stop()
		t.timer = nil
	}
	if immediate {
		t.mu.Unlock()
		t.persist(next)
		return
	}
	t.timer = time.AfterFunc(windowGeometrySaveDelay, func() {
		t.mu.Lock()
		latest := t.last
		t.timer = nil
		t.mu.Unlock()
		t.persist(latest)
	})
	t.mu.Unlock()
}

func (t *windowGeometryTracker) persist(geom windowGeometry) {
	if t.saveFunc == nil {
		return
	}
	encoded, err := json.Marshal(geom)
	if err != nil {
		return
	}
	if err = t.saveFunc(string(encoded)); err != nil {
		log.Printf("save window geometry: %v", err)
	}
}
