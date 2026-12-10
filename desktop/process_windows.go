//go:build windows

package desktop

import (
	"os/exec"
	"syscall"
)

const createNoWindow = 0x08000000

// hideChildConsole keeps console children such as ffmpeg and sd-server from opening a console window.
func hideChildConsole(command *exec.Cmd) {
	command.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: createNoWindow}
}
