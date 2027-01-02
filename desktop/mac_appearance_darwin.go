//go:build darwin

package desktop

/*
#cgo darwin LDFLAGS: -framework AppKit
#include <stdlib.h>

void pingerSetWindowAppearance(void *nsWindow, const char *appearanceName);
*/
import "C"

import (
	"unsafe"
)

// setNativeWindowAppearance pins an NSWindow to a named NSAppearance. An empty name makes the window follow the system.
// It must run on the main thread.
func setNativeWindowAppearance(nsWindow unsafe.Pointer, appearanceName string) {
	if nsWindow == nil {
		return
	}
	cName := C.CString(appearanceName)
	defer C.free(unsafe.Pointer(cName))
	C.pingerSetWindowAppearance(nsWindow, cName)
}
