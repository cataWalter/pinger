//go:build !linux && !darwin && !windows

package imageengine

import "os/exec"

// configureImageEngineProcess has no parent-death signal here, so the startup reaper handles orphans.
func configureImageEngineProcess(_ *exec.Cmd) {}

// killImageEngineTree kills the sd-server process.
func killImageEngineTree(pid int) error {
	return killProcess(pid)
}
