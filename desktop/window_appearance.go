package desktop

import (
	"github.com/wailsapp/wails/v3/pkg/application"
)

// windowAppearanceNameFor returns the NSAppearance name to pin on the native window for a theme name.
// System default returns an empty name so the window keeps following the macOS appearance.
func windowAppearanceNameFor(theme string) string {
	switch theme {
	case "", "System default":
		return ""
	}
	if darkThemeNames[theme] {
		return string(application.NSAppearanceNameDarkAqua)
	}
	return string(application.NSAppearanceNameAqua)
}

// applyWindowAppearance updates the native window appearance when the app theme changes.
// Wails only applies MacAppearance at window creation, so the change goes through the macOS helper on the main thread.
func (s *desktopShell) applyWindowAppearance(theme string) {
	if s == nil || s.window == nil {
		return
	}
	window := s.window
	name := windowAppearanceNameFor(theme)
	application.InvokeAsync(func() {
		setNativeWindowAppearance(window.NativeWindow(), name)
	})
}
