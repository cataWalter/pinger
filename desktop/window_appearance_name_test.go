package desktop

import (
	"testing"
)

func TestWindowAppearanceNameFor(t *testing.T) {
	cases := []struct {
		theme string
		want  string
	}{
		{"System default", ""},
		{"", ""},
		{"Light", "NSAppearanceNameAqua"},
		{"Bosco", "NSAppearanceNameAqua"},
		{"Dark", "NSAppearanceNameDarkAqua"},
		{"OLED black", "NSAppearanceNameDarkAqua"},
		{"Neon", "NSAppearanceNameDarkAqua"},
	}
	for _, tc := range cases {
		t.Run(tc.theme, func(t *testing.T) {
			if got := windowAppearanceNameFor(tc.theme); got != tc.want {
				t.Errorf("windowAppearanceNameFor(%q) = %q, want %q", tc.theme, got, tc.want)
			}
		})
	}
}
