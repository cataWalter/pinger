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

func stageProfileRestoreArchive(archivePath, dataDir, mediaDir string) (*profileRestoreStage, error) {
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

	file, err := os.Open(filepath.Clean(archivePath))
	if err != nil {
		return nil, fmt.Errorf("open profile backup: %w", err)
	}
	defer func() { _ = file.Close() }()
	reader, err := zip.NewReader(file, info.Size())
	if err != nil {
		return nil, fmt.Errorf("read profile backup archive: %w", err)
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

	dataStage := filepath.Join(dataStageRoot, "new")
	mediaStage := filepath.Join(mediaStageRoot, "new")
	if err = os.Mkdir(dataStage, 0o700); err == nil {
		err = os.Mkdir(mediaStage, 0o700)
	}
	if err == nil {
		err = extractProfileBackup(reader, dataStage, mediaStage)
	}
	if err != nil {
		cleanup()
		return nil, err
	}
	return stage, nil
}

func extractProfileBackup(reader *zip.Reader, dataStage, mediaStage string) error {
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
			if parsed.Encryption != "none" || !parsed.IncludesMedia || !parsed.IncludesWebStorage {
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
				if relative == "data-location.json" || relative == profileWebStoragePendingName {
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
