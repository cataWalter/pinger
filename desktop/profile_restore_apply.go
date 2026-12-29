package desktop

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

func profileRestoreMarkerPath(dataDir string) string {
	return filepath.Clean(dataDir) + profileRestoreMarkerNameSuffix
}

func writeProfileRestoreMarker(path string, marker profileRestoreMarker) error {
	contents, err := json.Marshal(marker)
	if err != nil {
		return fmt.Errorf("encode profile restore marker: %w", err)
	}
	contents = append(contents, '\n')
	temporary, err := os.CreateTemp(filepath.Dir(path), ".pinger-profile-restore-marker-*")
	if err != nil {
		return fmt.Errorf("create profile restore marker: %w", err)
	}
	temporaryPath := temporary.Name()
	defer func() { _ = os.Remove(temporaryPath) }()
	if err = temporary.Chmod(0o600); err == nil {
		_, err = temporary.Write(contents)
	}
	if err == nil {
		err = temporary.Sync()
	}
	if closeErr := temporary.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return fmt.Errorf("write profile restore marker: %w", err)
	}
	if err = os.Rename(temporaryPath, path); err != nil {
		return fmt.Errorf("install profile restore marker: %w", err)
	}
	return nil
}

func readProfileRestoreMarker(dataDir, mediaDir string) (profileRestoreMarker, string, error) {
	path := profileRestoreMarkerPath(dataDir)
	contents, err := os.ReadFile(filepath.Clean(path))
	if errors.Is(err, fs.ErrNotExist) {
		return profileRestoreMarker{}, path, nil
	}
	if err != nil {
		return profileRestoreMarker{}, path, fmt.Errorf("read profile restore marker: %w", err)
	}
	if len(contents) > 1<<20 {
		return profileRestoreMarker{}, path, errors.New("profile restore marker is too large")
	}
	var marker profileRestoreMarker
	if err = json.Unmarshal(contents, &marker); err != nil {
		return profileRestoreMarker{}, path, fmt.Errorf("decode profile restore marker: %w", err)
	}
	if err = validateProfileRestoreMarker(marker, dataDir, mediaDir); err != nil {
		return profileRestoreMarker{}, path, err
	}
	return marker, path, nil
}

func validateProfileRestoreMarker(marker profileRestoreMarker, dataDir, mediaDir string) error {
	absoluteDataDir, err := filepath.Abs(dataDir)
	if err != nil {
		return fmt.Errorf("resolve profile directory: %w", err)
	}
	absoluteMediaDir, err := filepath.Abs(mediaDir)
	if err != nil {
		return fmt.Errorf("resolve media cache directory: %w", err)
	}
	if marker.Version != profileRestoreMarkerVersion ||
		filepath.Clean(marker.DataDir) != filepath.Clean(absoluteDataDir) ||
		filepath.Clean(marker.MediaDir) != filepath.Clean(absoluteMediaDir) {
		return errors.New("profile restore marker does not match this profile")
	}
	if !validRestoreStageRoot(marker.DataStageRoot, marker.DataDir) ||
		!validRestoreStageRoot(marker.MediaStageRoot, marker.MediaDir) {
		return errors.New("profile restore marker contains unsafe staging paths")
	}
	switch marker.Phase {
	case profileRestoreMarkerPending, profileRestoreMarkerApplying, profileRestoreMarkerApplied, profileRestoreMarkerComplete:
		return nil
	default:
		return errors.New("profile restore marker has an invalid phase")
	}
}

func validRestoreStageRoot(stageRoot, target string) bool {
	if stageRoot == "" || filepath.Dir(filepath.Clean(stageRoot)) != filepath.Dir(filepath.Clean(target)) {
		return false
	}
	prefix := "." + filepath.Base(target) + "-restore-"
	return strings.HasPrefix(filepath.Base(stageRoot), prefix)
}

func applyPendingProfileRestore(dataDir, mediaDir string) error {
	marker, markerPath, err := readProfileRestoreMarker(dataDir, mediaDir)
	if err != nil {
		return err
	}
	if marker.Version == 0 {
		return nil
	}
	switch marker.Phase {
	case profileRestoreMarkerPending:
		return applyProfileRestore(marker, markerPath)
	case profileRestoreMarkerApplying:
		return rollbackProfileRestore(marker, markerPath)
	case profileRestoreMarkerApplied:
		return rollbackProfileRestore(marker, markerPath)
	case profileRestoreMarkerComplete:
		return cleanupCompletedProfileRestore(marker, markerPath)
	default:
		return errors.New("profile restore marker has an invalid phase")
	}
}

func applyProfileRestore(marker profileRestoreMarker, markerPath string) error {
	dataNew := filepath.Join(marker.DataStageRoot, "new")
	mediaNew := filepath.Join(marker.MediaStageRoot, "new")
	for _, path := range []string{dataNew, mediaNew} {
		info, err := os.Stat(path)
		if err != nil {
			return fmt.Errorf("inspect staged profile directory: %w", err)
		}
		if !info.IsDir() {
			return fmt.Errorf("staged profile path %q is not a directory", path)
		}
	}

	var err error
	marker.HadData, err = pathExists(marker.DataDir)
	if err != nil {
		return err
	}
	marker.HadMedia, err = pathExists(marker.MediaDir)
	if err != nil {
		return err
	}
	marker.Phase = profileRestoreMarkerApplying
	if err = writeProfileRestoreMarker(markerPath, marker); err != nil {
		return fmt.Errorf("record profile restore progress: %w", err)
	}
	if marker.HadData {
		if err = os.Rename(marker.DataDir, filepath.Join(marker.DataStageRoot, "old")); err != nil {
			return rollbackAfterProfileRestoreFailure(marker, fmt.Errorf("preserve current profile before restore: %w", err))
		}
	}
	if marker.HadMedia {
		if err = os.Rename(marker.MediaDir, filepath.Join(marker.MediaStageRoot, "old")); err != nil {
			return rollbackAfterProfileRestoreFailure(marker, fmt.Errorf("preserve current media cache before restore: %w", err))
		}
	}
	if err = os.Rename(dataNew, marker.DataDir); err != nil {
		return rollbackAfterProfileRestoreFailure(marker, fmt.Errorf("install restored profile: %w", err))
	}
	if err = os.Rename(mediaNew, marker.MediaDir); err != nil {
		return rollbackAfterProfileRestoreFailure(marker, fmt.Errorf("install restored media cache: %w", err))
	}
	marker.Phase = profileRestoreMarkerApplied
	if err = writeProfileRestoreMarker(markerPath, marker); err != nil {
		return rollbackAfterProfileRestoreFailure(marker, err)
	}
	return nil
}

func rollbackAfterProfileRestoreFailure(marker profileRestoreMarker, cause error) error {
	rollbackErr := restoreOriginalProfileDirectories(marker)
	if rollbackErr != nil {
		return errors.Join(cause, fmt.Errorf("roll back incomplete profile restore: %w", rollbackErr))
	}
	if err := cleanupProfileRestoreRoots(marker, profileRestoreMarkerPath(marker.DataDir)); err != nil {
		return errors.Join(cause, fmt.Errorf("clean up incomplete profile restore: %w", err))
	}
	return cause
}

func rollbackProfileRestore(marker profileRestoreMarker, markerPath string) error {
	if err := restoreOriginalProfileDirectories(marker); err != nil {
		return fmt.Errorf("roll back profile restore after unsuccessful startup: %w", err)
	}
	return cleanupProfileRestoreRoots(marker, markerPath)
}

func restoreOriginalProfileDirectories(marker profileRestoreMarker) error {
	var restoreErrors []error
	restoreErrors = append(restoreErrors,
		restoreOriginalProfileDirectory(marker.DataDir, marker.DataStageRoot, marker.HadData, "profile"),
		restoreOriginalProfileDirectory(marker.MediaDir, marker.MediaStageRoot, marker.HadMedia, "media cache"),
	)
	return errors.Join(restoreErrors...)
}

func restoreOriginalProfileDirectory(target, stageRoot string, hadOriginal bool, label string) error {
	oldPath, newPath := filepath.Join(stageRoot, "old"), filepath.Join(stageRoot, "new")
	oldExists, err := pathExists(oldPath)
	if err != nil {
		return err
	}
	newExists, err := pathExists(newPath)
	if err != nil {
		return err
	}
	targetExists, err := pathExists(target)
	if err != nil {
		return err
	}
	if hadOriginal {
		if oldExists {
			if targetExists {
				if err = os.RemoveAll(target); err != nil {
					return fmt.Errorf("remove incomplete restored %s: %w", label, err)
				}
			}
			if err = os.Rename(oldPath, target); err != nil {
				return fmt.Errorf("restore previous %s: %w", label, err)
			}
			return nil
		}
		if !newExists || !targetExists {
			return fmt.Errorf("cannot safely identify the previous %s after an interrupted restore", label)
		}
		return nil
	}
	if !newExists && targetExists {
		if err = os.RemoveAll(target); err != nil {
			return fmt.Errorf("remove incomplete restored %s: %w", label, err)
		}
	}
	return nil
}

func finishPendingProfileRestore(dataDir, mediaDir string) error {
	marker, markerPath, err := readProfileRestoreMarker(dataDir, mediaDir)
	if err != nil {
		return err
	}
	if marker.Version == 0 {
		return nil
	}
	if marker.Phase != profileRestoreMarkerApplied {
		return errors.New("profile restore was not applied before startup")
	}
	marker.Phase = profileRestoreMarkerComplete
	if err = writeProfileRestoreMarker(markerPath, marker); err != nil {
		return fmt.Errorf("complete profile restore: %w", err)
	}
	return cleanupCompletedProfileRestore(marker, markerPath)
}

func cleanupCompletedProfileRestore(marker profileRestoreMarker, markerPath string) error {
	if err := cleanupProfileRestoreRoots(marker, markerPath); err != nil {
		return fmt.Errorf("clean up completed profile restore: %w", err)
	}
	return nil
}

func cleanupProfileRestoreRoots(marker profileRestoreMarker, markerPath string) error {
	if err := os.RemoveAll(marker.DataStageRoot); err != nil {
		return fmt.Errorf("remove profile restore staging directory: %w", err)
	}
	if err := os.RemoveAll(marker.MediaStageRoot); err != nil {
		return fmt.Errorf("remove media restore staging directory: %w", err)
	}
	if err := os.Remove(markerPath); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return fmt.Errorf("remove profile restore marker: %w", err)
	}
	return nil
}

func pathExists(path string) (bool, error) {
	_, err := os.Lstat(path)
	if errors.Is(err, fs.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("inspect %q: %w", path, err)
	}
	return true, nil
}

func (s *AppService) cleanupUncommittedProfileRestore() error {
	s.profileRestoreMu.Lock()
	defer s.profileRestoreMu.Unlock()
	if s.profileRestoreStage != nil && s.profileRestoreStage.committed {
		return nil
	}
	return s.discardProfileRestoreStageLocked()
}
