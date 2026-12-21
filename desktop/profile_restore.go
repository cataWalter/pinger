package desktop

import (
	"archive/zip"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

func stageProfileRestoreArchive(archivePath, dataDir, mediaDir, passphrase string) (*profileRestoreStage, error) {
	dataDir, err := filepath.Abs(dataDir)
	if err != nil {
		return nil, fmt.Errorf("resolve profile directory: %w", err)
	}
	mediaDir, err = filepath.Abs(mediaDir)
	if err != nil {
		return nil, fmt.Errorf("resolve media cache directory: %w", err)
	}
	if directoriesOverlap(dataDir, mediaDir) {
		return nil, errors.New("profile and media cache directories overlap")
	}
	info, err := os.Stat(archivePath)
	if err != nil {
		return nil, fmt.Errorf("inspect backup archive: %w", err)
	}
	if !info.Mode().IsRegular() {
		return nil, errors.New("profile backup is not a regular file")
	}
	if info.Size() < 0 || uint64(info.Size()) > profileBackupMaxBytes {
		return nil, errors.New("profile backup exceeds the 100 GiB archive size limit")
	}

	encrypted, err := isEncryptedProfileBackup(archivePath)
	if err != nil {
		return nil, fmt.Errorf("inspect profile backup: %w", err)
	}

	dataStageRoot, err := os.MkdirTemp(filepath.Dir(dataDir), "."+filepath.Base(dataDir)+"-restore-*")
	if err != nil {
		return nil, fmt.Errorf("create profile restore staging directory: %w", err)
	}
	mediaStageRoot, err := os.MkdirTemp(filepath.Dir(mediaDir), "."+filepath.Base(mediaDir)+"-restore-*")
	if err != nil {
		_ = os.RemoveAll(dataStageRoot)
		return nil, fmt.Errorf("create media restore staging directory: %w", err)
	}
	stage := &profileRestoreStage{
		dataDir:        dataDir,
		mediaDir:       mediaDir,
		dataStageRoot:  dataStageRoot,
		mediaStageRoot: mediaStageRoot,
	}
	cleanup := func() {
		_ = os.RemoveAll(dataStageRoot)
		_ = os.RemoveAll(mediaStageRoot)
	}

	zipFilePath := archivePath
	zipFileSize := info.Size()
	expectedEncryption := profileBackupEncryptionNone
	if encrypted {
		expectedEncryption = profileBackupEncryptionArgon2AES
		decryptedFile, tempErr := os.CreateTemp(dataStageRoot, ".decrypted-backup-*.zip")
		if tempErr != nil {
			cleanup()
			return nil, fmt.Errorf("create temporary decrypted backup: %w", tempErr)
		}
		decryptedPath := decryptedFile.Name()
		defer func() { _ = os.Remove(decryptedPath) }()
		if chmodErr := decryptedFile.Chmod(0o600); chmodErr != nil {
			_ = decryptedFile.Close()
			cleanup()
			return nil, fmt.Errorf("secure temporary decrypted backup: %w", chmodErr)
		}
		sourceFile, openErr := os.Open(filepath.Clean(archivePath))
		if openErr != nil {
			_ = decryptedFile.Close()
			cleanup()
			return nil, fmt.Errorf("open encrypted profile backup: %w", openErr)
		}
		decryptErr := decryptProfileBackupStream(decryptedFile, sourceFile, passphrase)
		_ = sourceFile.Close()
		closeErr := decryptedFile.Close()
		if decryptErr != nil {
			cleanup()
			return nil, decryptErr
		}
		if closeErr != nil {
			cleanup()
			return nil, fmt.Errorf("close temporary decrypted backup: %w", closeErr)
		}
		decryptedInfo, statErr := os.Stat(decryptedPath)
		if statErr != nil {
			cleanup()
			return nil, fmt.Errorf("inspect decrypted backup archive: %w", statErr)
		}
		zipFilePath = decryptedPath
		zipFileSize = decryptedInfo.Size()
	}

	file, err := os.Open(filepath.Clean(zipFilePath))
	if err != nil {
		cleanup()
		return nil, fmt.Errorf("open profile backup: %w", err)
	}
	defer func() { _ = file.Close() }()
	reader, err := zip.NewReader(file, zipFileSize)
	if err != nil {
		cleanup()
		return nil, fmt.Errorf("read profile backup archive: %w", err)
	}

	dataStage := filepath.Join(dataStageRoot, "new")
	mediaStage := filepath.Join(mediaStageRoot, "new")
	if err = os.Mkdir(dataStage, 0o700); err == nil {
		err = os.Mkdir(mediaStage, 0o700)
	}
	if err == nil {
		err = extractProfileBackup(reader, dataStage, mediaStage, expectedEncryption)
	}
	if err != nil {
		cleanup()
		return nil, err
	}
	return stage, nil
}

func extractProfileBackup(reader *zip.Reader, dataStage, mediaStage, expectedEncryption string) error {
	if len(reader.File) > profileBackupMaxEntries {
		return errors.New("profile backup exceeds the 100,000 entry limit")
	}
	var manifest *profileBackupManifest
	var webStorage map[string]string
	seen := make(map[string]struct{})
	var totalBytes uint64
	matrixDatabaseFound := false
	preferencesDatabaseFound := false
	cryptoKeyFound := false

	for _, entry := range reader.File {
		if len(entry.Name) > 4096 {
			return errors.New("profile backup contains an overlong path")
		}
		if err := validateZipEntryMode(entry); err != nil {
			return err
		}
		name := entry.Name
		if entry.FileInfo().IsDir() {
			if _, err := safeProfileArchivePath(strings.TrimSuffix(name, "/")); err != nil {
				return err
			}
			continue
		}
		if _, exists := seen[name]; exists {
			return fmt.Errorf("profile backup contains duplicate entry %q", name)
		}
		seen[name] = struct{}{}
		if entry.UncompressedSize64 > profileBackupMaxBytes-totalBytes {
			return errors.New("profile backup exceeds the 100 GiB uncompressed size limit")
		}
		totalBytes += entry.UncompressedSize64

		switch name {
		case profileBackupManifestName:
			contents, err := readProfileArchiveEntry(entry, 1<<20)
			if err != nil {
				return fmt.Errorf("read profile backup manifest: %w", err)
			}
			var parsed profileBackupManifest
			if err = json.Unmarshal(contents, &parsed); err != nil {
				return fmt.Errorf("decode profile backup manifest: %w", err)
			}
			if parsed.Format != profileBackupFormat || parsed.Version != profileBackupVersion {
				return errors.New("unsupported profile backup format")
			}
			if parsed.Encryption != expectedEncryption || !parsed.IncludesMedia || !parsed.IncludesWebStorage {
				return errors.New("profile backup is incomplete or uses an unsupported encryption mode")
			}
			manifest = &parsed
		case profileBackupWebStorageName:
			contents, err := readProfileArchiveEntry(entry, profileWebStorageMaxBytes)
			if err != nil {
				return fmt.Errorf("read browser storage from profile backup: %w", err)
			}
			if err = json.Unmarshal(contents, &webStorage); err != nil {
				return fmt.Errorf("decode browser storage from profile backup: %w", err)
			}
			if webStorage == nil {
				webStorage = map[string]string{}
			}
			if _, err = marshalProfileWebStorage(webStorage); err != nil {
				return fmt.Errorf("validate browser storage in profile backup: %w", err)
			}
		default:
			switch {
			case strings.HasPrefix(name, profileBackupProfilePrefix):
				relative := strings.TrimPrefix(name, profileBackupProfilePrefix)
				if relative == "data-location.json" || relative == profileWebStoragePendingName || filepath.Base(relative) == "crypto.key.ref" {
					return fmt.Errorf("profile backup contains reserved path %q", name)
				}
				target, err := safeProfileArchivePath(relative)
				if err != nil {
					return err
				}
				if relative == "preferences.db" {
					preferencesDatabaseFound = true
				}
				if filepath.Base(target) == "matrix.db" {
					matrixDatabaseFound = true
				}
				if filepath.Base(target) == "crypto.key" {
					cryptoKeyFound = true
				}
				if err = extractProfileArchiveEntry(entry, dataStage, target); err != nil {
					return err
				}
			case strings.HasPrefix(name, profileBackupMediaPrefix):
				relative := strings.TrimPrefix(name, profileBackupMediaPrefix)
				target, err := safeProfileArchivePath(relative)
				if err != nil {
					return err
				}
				if err = extractProfileArchiveEntry(entry, mediaStage, target); err != nil {
					return err
				}
			default:
				return fmt.Errorf("profile backup contains unexpected entry %q", name)
			}
		}
	}

	if manifest == nil || webStorage == nil {
		return errors.New("profile backup is missing its manifest or browser storage")
	}
	if !matrixDatabaseFound || !preferencesDatabaseFound || !cryptoKeyFound {
		return errors.New("profile backup is missing required account or preferences data")
	}
	storageBytes, err := marshalProfileWebStorage(webStorage)
	if err != nil {
		return err
	}
	pendingStoragePath := filepath.Join(dataStage, profileWebStoragePendingName)
	if err = os.WriteFile(pendingStoragePath, storageBytes, 0o600); err != nil {
		return fmt.Errorf("stage restored browser storage: %w", err)
	}
	return nil
}

func validateZipEntryMode(entry *zip.File) error {
	mode := entry.Mode()
	if mode&os.ModeSymlink != 0 {
		return fmt.Errorf("profile backup contains symbolic link %q", entry.Name)
	}
	if entry.FileInfo().IsDir() {
		if !strings.HasSuffix(entry.Name, "/") {
			return fmt.Errorf("profile backup contains invalid directory entry %q", entry.Name)
		}
		return nil
	}
	if mode.Type() != 0 && !mode.IsRegular() {
		return fmt.Errorf("profile backup contains non-regular entry %q", entry.Name)
	}
	return nil
}

func safeProfileArchivePath(name string) (string, error) {
	if name == "" || name == "." || strings.ContainsAny(name, "\\\x00") || !fs.ValidPath(name) {
		return "", fmt.Errorf("profile backup contains unsafe path %q", name)
	}
	local := filepath.FromSlash(name)
	if !filepath.IsLocal(local) {
		return "", fmt.Errorf("profile backup contains unsafe path %q", name)
	}
	return local, nil
}

func extractProfileArchiveEntry(entry *zip.File, root, relative string) error {
	target := filepath.Join(root, relative)
	inside, err := pathWithin(target, root)
	if err != nil {
		return fmt.Errorf("validate backup path %q: %w", entry.Name, err)
	}
	if !inside {
		return fmt.Errorf("profile backup contains unsafe path %q", entry.Name)
	}
	if err = os.MkdirAll(filepath.Dir(target), 0o700); err != nil {
		return fmt.Errorf("create restore directory for %q: %w", entry.Name, err)
	}
	output, err := os.OpenFile(target, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return fmt.Errorf("create restored file %q: %w", entry.Name, err)
	}
	input, err := entry.Open()
	if err != nil {
		_ = output.Close()
		return fmt.Errorf("open backup entry %q: %w", entry.Name, err)
	}
	written, copyErr := io.Copy(output, io.LimitReader(input, int64(entry.UncompressedSize64)+1))
	inputCloseErr := input.Close()
	outputCloseErr := output.Close()
	if copyErr != nil {
		return fmt.Errorf("extract backup entry %q: %w", entry.Name, copyErr)
	}
	if inputCloseErr != nil {
		return fmt.Errorf("close backup entry %q: %w", entry.Name, inputCloseErr)
	}
	if outputCloseErr != nil {
		return fmt.Errorf("close restored file %q: %w", entry.Name, outputCloseErr)
	}
	if uint64(written) != entry.UncompressedSize64 {
		return fmt.Errorf("extract backup entry %q: size does not match the archive", entry.Name)
	}
	return nil
}

func readProfileArchiveEntry(entry *zip.File, maximum int64) ([]byte, error) {
	if entry.UncompressedSize64 > uint64(maximum) {
		return nil, errors.New("entry exceeds its size limit")
	}
	input, err := entry.Open()
	if err != nil {
		return nil, err
	}
	contents, readErr := io.ReadAll(io.LimitReader(input, maximum+1))
	closeErr := input.Close()
	if readErr != nil {
		return nil, readErr
	}
	if closeErr != nil {
		return nil, closeErr
	}
	if len(contents) > int(maximum) || uint64(len(contents)) != entry.UncompressedSize64 {
		return nil, errors.New("entry size does not match the archive")
	}
	return contents, nil
}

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
	defer os.Remove(temporaryPath)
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
	contents, err := os.ReadFile(path)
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
