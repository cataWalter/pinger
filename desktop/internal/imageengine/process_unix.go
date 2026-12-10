//go:build !windows

package imageengine

import (
	"os/exec"
	"strconv"
	"strings"
)

func processCommand(pid int) (string, bool) {
	if pid <= 0 {
		return "", false
	}
	// #nosec G204 -- PID is validated and passed as a separate argument, not through a shell.
	output, err := exec.Command("ps", "-o", "command=", "-p", strconv.Itoa(pid)).Output()
	if err != nil {
		return "", false
	}
	command := strings.TrimSpace(string(output))
	return command, command != ""
}
