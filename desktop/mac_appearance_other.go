//go:build !darwin

package desktop

import (
	"unsafe"
)

// setNativeWindowAppearance does nothing off macOS, where the window appearance follows the system theme.
func setNativeWindowAppearance(_ unsafe.Pointer, _ string) {}
