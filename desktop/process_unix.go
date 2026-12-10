//go:build !windows

package desktop

import (
	"os/exec"
)

func hideChildConsole(_ *exec.Cmd) {}
