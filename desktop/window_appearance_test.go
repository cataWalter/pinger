package desktop

import (
	"testing"

	"github.com/wailsapp/wails/v3/pkg/application"
)

func TestWindowAppearanceFor(t *testing.T) {
	cases := []struct {
		name       string
		prefs      map[string]any
		systemDark bool
		want       application.MacAppearanceType
	}{
		{"explicit dark", map[string]any{"appearance.theme": "Dark"}, false, application.NSAppearanceNameDarkAqua},
		{"explicit light theme on dark system", map[string]any{"appearance.theme": "Bosco"}, true, application.NSAppearanceNameAqua},
		{"system default follows dark system", map[string]any{"appearance.theme": "System default"}, true, application.NSAppearanceNameDarkAqua},
		{"system default follows light system", map[string]any{"appearance.theme": "System default"}, false, application.NSAppearanceNameAqua},
		{"unset follows system", nil, true, application.NSAppearanceNameDarkAqua},
		{"OLED black", map[string]any{"appearance.theme": "OLED black"}, false, application.NSAppearanceNameDarkAqua},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := windowAppearanceFor(tc.prefs, tc.systemDark); got != tc.want {
				t.Errorf("windowAppearanceFor(%v, %v) = %q, want %q", tc.prefs, tc.systemDark, got, tc.want)
			}
		})
	}
}
