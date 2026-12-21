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
	"time"

	"mychat/matrix"
	"mychat/sqliteutil"
)

const (
	profileBackupFormat            = "pinger-profile-backup"
	profileBackupVersion           = 1
	profileBackupMaxBytes          = 100 << 30
	profileBackupMaxEntries        = 100000
	profileWebStorageMaxBytes      = 16 << 20
	profileWebStorageMaxEntries    = 10000
	profileWebStoragePendingName   = ".pinger-profile-webstorage.pending.json"
	profileBackupManifestName      = "manifest.json"
	profileBackupWebStorageName    = "webstorage.json"
	profileBackupProfilePrefix     = "profile/"
	profileBackupMediaPrefix       = "media/"
	profileRestoreMarkerVersion    = 1
	profileRestoreMarkerPending    = "pending"
	profileRestoreMarkerApplying   = "applying"
	profileRestoreMarkerApplied    = "applied"
	profileRestoreMarkerComplete   = "complete"
	profileRestoreMarkerNameSuffix = ".pinger-profile-restore.json"
)

type profileBackupManifest struct {
	Format             string    `json:"format"`
	Version            int       `json:"version"`
	CreatedAt          time.Time `json:"createdAt"`
	Encryption         string    `json:"encryption"`
	IncludesMedia      bool      `json:"includesMedia"`
	IncludesWebStorage bool      `json:"includesWebStorage"`
}

type profileRestoreStage struct {
	dataDir        string
	mediaDir       string
	dataStageRoot  string
	mediaStageRoot string
	committed      bool
}

type profileRestoreMarker struct {
	Version        int    `json:"version"`
	Phase          string `json:"phase"`
	DataDir        string `json:"dataDir"`
	MediaDir       string `json:"mediaDir"`
	DataStageRoot  string `json:"dataStageRoot"`
	MediaStageRoot string `json:"mediaStageRoot"`
	HadData        bool   `json:"hadData"`
	HadMedia       bool   `json:"hadMedia"`
}

type profileArchiveWriter struct {
	writer      *zip.Writer
	snapshotDir string
	entries     int
	totalBytes  uint64
}

func (s *AppService) ExportProfileBackup(webStorage map[string]string, passphrase string) (bool, error) {
	if s.chooseSavePath == nil {
		return false, errors.New("profile backup file picker is unavailable")
	}
	if len(passphrase) < profileBackupMinPassphraseLen {
		return false, fmt.Errorf("backup passphrase must be at least %d characters", profileBackupMinPassphraseLen)
	}
	s.accountMu.RLock()
	dataDir, mediaDir := s.dataDir, s.mediaCacheRoot
	s.accountMu.RUnlock()
	if dataDir == "" || mediaDir == "" {
		return false, errors.New("profile storage locations are unavailable")
	}
	target, err := s.chooseSavePath("", "pinger-profile-"+time.Now().Format("2006-01-02")+".pinger-backup")
	if err != nil {
		return false, fmt.Errorf("choose profile backup location: %w", err)
	}
	if target == "" {
		return false, nil
	}
	if err = createProfileBackup(target, dataDir, mediaDir, webStorage, passphrase); err != nil {
		return false, fmt.Errorf("create profile backup: %w", err)
	}
	return true, nil
}

func (s *AppService) PrepareProfileRestore(passphrase string) (bool, error) {
	if s.chooseOpenPath == nil {
		return false, errors.New("profile restore file picker is unavailable")
	}
	archivePath, err := s.chooseOpenPath()
	if err != nil {
		return false, fmt.Errorf("choose profile backup: %w", err)
	}
	if archivePath == "" {
		return false, nil
	}
	s.accountMu.RLock()
	dataDir, mediaDir := s.dataDir, s.mediaCacheRoot
	s.accountMu.RUnlock()
	if dataDir == "" || mediaDir == "" {
		return false, errors.New("profile storage locations are unavailable")
	}

	s.profileRestoreMu.Lock()
	defer s.profileRestoreMu.Unlock()
	if err = s.discardProfileRestoreStageLocked(); err != nil {
		return false, err
	}
	stage, err := stageProfileRestoreArchive(archivePath, dataDir, mediaDir, passphrase)
	if err != nil {
		return false, fmt.Errorf("prepare profile restore: %w", err)
	}
	s.profileRestoreStage = stage
	return true, nil
}

func (s *AppService) CommitProfileRestore() error {
	if s.quit == nil {
		return errors.New("Pinger cannot restart right now")
	}
	s.profileRestoreMu.Lock()
	stage := s.profileRestoreStage
	if stage == nil {
		s.profileRestoreMu.Unlock()
		return errors.New("no profile restore is prepared")
	}
	marker := profileRestoreMarker{
		Version:        profileRestoreMarkerVersion,
		Phase:          profileRestoreMarkerPending,
		DataDir:        stage.dataDir,
		MediaDir:       stage.mediaDir,
		DataStageRoot:  stage.dataStageRoot,
		MediaStageRoot: stage.mediaStageRoot,
	}
	if err := writeProfileRestoreMarker(profileRestoreMarkerPath(stage.dataDir), marker); err != nil {
		s.profileRestoreMu.Unlock()
		return fmt.Errorf("schedule profile restore: %w", err)
	}
	stage.committed = true
	s.profileRestoreMu.Unlock()

	s.restartRequested.Store(true)
	s.quit()
	return nil
}

func (s *AppService) CancelProfileRestore() error {
	s.profileRestoreMu.Lock()
	defer s.profileRestoreMu.Unlock()
	if s.profileRestoreStage == nil {
		return nil
	}
	if s.profileRestoreStage.committed {
		return errors.New("profile restore is already scheduled")
	}
	return s.discardProfileRestoreStageLocked()
}

func (s *AppService) PendingProfileWebStorage() (map[string]string, error) {
	s.accountMu.RLock()
	dataDir := s.dataDir
	s.accountMu.RUnlock()
	if dataDir == "" {
		return nil, errors.New("profile storage location is unavailable")
	}
	path := filepath.Join(dataDir, profileWebStoragePendingName)
	contents, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read restored browser storage: %w", err)
	}
	var storage map[string]string
	if err = json.Unmarshal(contents, &storage); err != nil {
		return nil, fmt.Errorf("decode restored browser storage: %w", err)
	}
	if storage == nil {
		storage = map[string]string{}
	}
	if _, err = marshalProfileWebStorage(storage); err != nil {
		return nil, fmt.Errorf("validate restored browser storage: %w", err)
	}
	return storage, nil
}

func (s *AppService) CompleteProfileWebStorageRestore() error {
	s.accountMu.RLock()
	dataDir := s.dataDir
	s.accountMu.RUnlock()
	if dataDir == "" {
		return errors.New("profile storage location is unavailable")
	}
	path := filepath.Join(dataDir, profileWebStoragePendingName)
	if err := os.Remove(path); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return fmt.Errorf("finish restoring browser storage: %w", err)
	}
	return nil
}

func (s *AppService) discardProfileRestoreStageLocked() error {
	if s.profileRestoreStage == nil {
		return nil
	}
	if s.profileRestoreStage.committed {
		return errors.New("profile restore is already scheduled")
	}
	err := errors.Join(
		os.RemoveAll(s.profileRestoreStage.dataStageRoot),
		os.RemoveAll(s.profileRestoreStage.mediaStageRoot),
	)
	if err != nil {
		return fmt.Errorf("remove staged profile restore: %w", err)
	}
	s.profileRestoreStage = nil
	return nil
}

func createProfileBackup(target, dataDir, mediaDir string, webStorage map[string]string, passphrase string) error {
	if passphrase != "" && len(passphrase) < profileBackupMinPassphraseLen {
		return fmt.Errorf("backup passphrase must be at least %d characters", profileBackupMinPassphraseLen)
	}
	storageBytes, err := marshalProfileWebStorage(webStorage)
	if err != nil {
		return err
	}
	dataDir, err = filepath.Abs(dataDir)
	if err != nil {
		return fmt.Errorf("resolve profile directory: %w", err)
	}
	mediaDir, err = filepath.Abs(mediaDir)
	if err != nil {
		return fmt.Errorf("resolve media cache directory: %w", err)
	}
	target, err = filepath.Abs(target)
	if err != nil {
		return fmt.Errorf("resolve backup destination: %w", err)
	}
	if directoriesOverlap(dataDir, mediaDir) {
		return errors.New("profile and media cache directories overlap")
	}
	for _, source := range []string{dataDir, mediaDir} {
		inside, pathErr := pathWithin(target, source)
		if pathErr != nil {
			return fmt.Errorf("validate backup destination: %w", pathErr)
		}
		if inside {
			return errors.New("choose a backup location outside the profile and media cache folders")
		}
	}
	if info, statErr := os.Stat(dataDir); statErr != nil {
		return fmt.Errorf("inspect profile directory: %w", statErr)
	} else if !info.IsDir() {
		return errors.New("profile path is not a directory")
	}
	if err = os.MkdirAll(filepath.Dir(target), 0o700); err != nil {
		return fmt.Errorf("create backup destination directory: %w", err)
	}

	snapshotDir, err := os.MkdirTemp("", "pinger-profile-snapshot-*")
	if err != nil {
		return fmt.Errorf("create private database snapshot directory: %w", err)
	}
	defer os.RemoveAll(snapshotDir)

	temporary, err := os.CreateTemp(filepath.Dir(target), ".pinger-profile-backup-*.tmp")
	if err != nil {
		return fmt.Errorf("create temporary backup file: %w", err)
	}
	temporaryPath := temporary.Name()
	defer func() {
		_ = temporary.Close()
		_ = os.Remove(temporaryPath)
	}()
	if err = temporary.Chmod(0o600); err != nil {
		return fmt.Errorf("secure temporary backup file: %w", err)
	}

	if passphrase != "" {
		// Stream the ZIP straight through Argon2id + AES-256-GCM so no plaintext archive ever hits disk.
		pipeReader, pipeWriter := io.Pipe()
		zipErrCh := make(chan error, 1)
		go func() {
			zipErr := writeProfileBackupZip(pipeWriter, dataDir, mediaDir, storageBytes, snapshotDir, profileBackupEncryptionArgon2AES)
			_ = pipeWriter.CloseWithError(zipErr)
			zipErrCh <- zipErr
		}()
		encryptErr := encryptProfileBackupStream(temporary, pipeReader, passphrase)
		_ = pipeReader.Close()
		zipErr := <-zipErrCh
		if zipErr != nil {
			return zipErr
		}
		if encryptErr != nil {
			return encryptErr
		}
	} else {
		if err = writeProfileBackupZip(temporary, dataDir, mediaDir, storageBytes, snapshotDir, profileBackupEncryptionNone); err != nil {
			return err
		}
	}

	if err = temporary.Sync(); err != nil {
		return fmt.Errorf("sync backup archive: %w", err)
	}
	if err = temporary.Close(); err != nil {
		return fmt.Errorf("close backup archive: %w", err)
	}
	if err = os.Rename(temporaryPath, target); err != nil {
		return fmt.Errorf("install backup archive: %w", err)
	}
	return nil
}

func writeProfileBackupZip(destination io.Writer, dataDir, mediaDir string, storageBytes []byte, snapshotDir, encryption string) error {
	zipWriter := zip.NewWriter(destination)
	archive := &profileArchiveWriter{writer: zipWriter, snapshotDir: snapshotDir}
	manifest := profileBackupManifest{
		Format:             profileBackupFormat,
		Version:            profileBackupVersion,
		CreatedAt:          time.Now().UTC(),
		Encryption:         encryption,
		IncludesMedia:      true,
		IncludesWebStorage: true,
	}
	manifestBytes, err := json.Marshal(manifest)
	if err == nil {
		err = archive.addBytes(profileBackupManifestName, manifestBytes)
	}
	if err == nil {
		err = archive.addBytes(profileBackupWebStorageName, storageBytes)
	}
	if err == nil {
		err = archive.addTree(dataDir, "profile", true)
	}
	if err == nil {
		err = archive.addTree(mediaDir, "media", false)
	}
	closeErr := zipWriter.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return fmt.Errorf("finish backup archive: %w", closeErr)
	}
	return nil
}

func (w *profileArchiveWriter) addBytes(name string, contents []byte) error {
	if uint64(len(contents)) > profileBackupMaxBytes-w.totalBytes {
		return errors.New("profile backup exceeds the 100 GiB uncompressed size limit")
	}
	if w.entries >= profileBackupMaxEntries {
		return errors.New("profile backup exceeds the 100,000 file limit")
	}
	header := &zip.FileHeader{Name: name, Method: zip.Deflate, Modified: time.Now().UTC()}
	header.SetMode(0o600)
	destination, err := w.writer.CreateHeader(header)
	if err != nil {
		return fmt.Errorf("add %q to backup: %w", name, err)
	}
	written, err := destination.Write(contents)
	if err != nil {
		return fmt.Errorf("write %q to backup: %w", name, err)
	}
	if written != len(contents) {
		return fmt.Errorf("write %q to backup: short write", name)
	}
	w.entries++
	w.totalBytes += uint64(written)
	return nil
}

func (w *profileArchiveWriter) addTree(root, archivePrefix string, required bool) error {
	info, err := os.Lstat(root)
	if errors.Is(err, fs.ErrNotExist) && !required {
		return nil
	}
	if err != nil {
		return fmt.Errorf("inspect %s directory: %w", archivePrefix, err)
	}
	if !info.IsDir() {
		return fmt.Errorf("%s path is not a directory", archivePrefix)
	}
	return filepath.WalkDir(root, func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return fmt.Errorf("read %s: %w", path, walkErr)
		}
		if path == root || entry.IsDir() {
			return nil
		}
		relative, relErr := filepath.Rel(root, path)
		if relErr != nil {
			return fmt.Errorf("resolve %s path: %w", archivePrefix, relErr)
		}
		if archivePrefix == "profile" && filepath.Base(relative) == "crypto.key.ref" {
			// Export keychain-backed pickle key as crypto.key so backups stay portable across machines.
			keyDir := filepath.Dir(path)
			if _, statErr := os.Stat(filepath.Join(keyDir, "crypto.key")); errors.Is(statErr, fs.ErrNotExist) {
				key, keyErr := matrix.ReadPickleKey(keyDir)
				if keyErr != nil {
					return fmt.Errorf("read keychain crypto key for %q: %w", relative, keyErr)
				}
				if len(key) > 0 {
					defer clear(key)
					relDir := filepath.Dir(relative)
					keyName := "profile/crypto.key"
					if relDir != "." {
						keyName = "profile/" + filepath.ToSlash(relDir) + "/crypto.key"
					}
					return w.addBytes(keyName, key)
				}
			}
			return nil
		}
		if skipProfileBackupFile(archivePrefix, relative) {
			return nil
		}
		if entry.Type()&fs.ModeSymlink != 0 {
			return fmt.Errorf("refusing to include symbolic link %q in profile backup", path)
		}
		fileInfo, infoErr := entry.Info()
		if infoErr != nil {
			return fmt.Errorf("inspect %s: %w", path, infoErr)
		}
		if !fileInfo.Mode().IsRegular() {
			return fmt.Errorf("refusing to include non-regular file %q in profile backup", path)
		}
		name := archivePrefix + "/" + filepath.ToSlash(relative)
		return w.addFile(path, name, fileInfo)
	})
}

func (w *profileArchiveWriter) addFile(path, name string, info fs.FileInfo) error {
	if info.Size() < 0 {
		return fmt.Errorf("invalid file size for %q", path)
	}
	size := uint64(info.Size())
	if size > profileBackupMaxBytes-w.totalBytes {
		return errors.New("profile backup exceeds the 100 GiB uncompressed size limit")
	}
	if w.entries >= profileBackupMaxEntries {
		return errors.New("profile backup exceeds the 100,000 file limit")
	}

	source := path
	if strings.HasSuffix(strings.ToLower(path), ".db") {
		snapshotPath := filepath.Join(w.snapshotDir, fmt.Sprintf("database-%06d.db", w.entries))
		if err := sqliteutil.Backup(path, snapshotPath); err != nil {
			return fmt.Errorf("snapshot SQLite database %q: %w", path, err)
		}
		source = snapshotPath
		var err error
		info, err = os.Stat(snapshotPath)
		if err != nil {
			return fmt.Errorf("inspect SQLite snapshot %q: %w", path, err)
		}
		if info.Size() < 0 || uint64(info.Size()) > profileBackupMaxBytes-w.totalBytes {
			return errors.New("profile backup exceeds the 100 GiB uncompressed size limit")
		}
		size = uint64(info.Size())
	}

	header := &zip.FileHeader{Name: name, Method: zip.Deflate, Modified: info.ModTime()}
	header.SetMode(0o600)
	destination, err := w.writer.CreateHeader(header)
	if err != nil {
		return fmt.Errorf("add %q to backup: %w", name, err)
	}
	file, err := os.Open(source)
	if err != nil {
		return fmt.Errorf("open %q for backup: %w", path, err)
	}
	written, copyErr := io.Copy(destination, io.LimitReader(file, int64(size)+1))
	closeErr := file.Close()
	if copyErr != nil {
		return fmt.Errorf("copy %q into backup: %w", path, copyErr)
	}
	if closeErr != nil {
		return fmt.Errorf("close %q after backup: %w", path, closeErr)
	}
	if uint64(written) != size {
		return fmt.Errorf("copy %q into backup: source changed while being read", path)
	}
	w.entries++
	w.totalBytes += size
	return nil
}

func skipProfileBackupFile(prefix, relative string) bool {
	if prefix == "profile" && (relative == "data-location.json" || relative == profileWebStoragePendingName || filepath.Base(relative) == "crypto.key.ref") {
		return true
	}
	name := filepath.Base(relative)
	return strings.HasSuffix(name, "-wal") ||
		strings.HasSuffix(name, "-shm") ||
		strings.HasSuffix(name, "-journal")
}

func marshalProfileWebStorage(storage map[string]string) ([]byte, error) {
	if len(storage) > profileWebStorageMaxEntries {
		return nil, errors.New("browser storage has too many entries for a profile backup")
	}
	contents, err := json.Marshal(storage)
	if err != nil {
		return nil, fmt.Errorf("encode browser storage: %w", err)
	}
	if len(contents) > profileWebStorageMaxBytes {
		return nil, errors.New("browser storage exceeds the 16 MiB profile backup limit")
	}
	return contents, nil
}

func directoriesOverlap(first, second string) bool {
	firstInsideSecond, _ := pathWithin(first, second)
	secondInsideFirst, _ := pathWithin(second, first)
	return firstInsideSecond || secondInsideFirst
}

func pathWithin(path, directory string) (bool, error) {
	cleanPath, cleanDirectory := filepath.Clean(path), filepath.Clean(directory)
	if filepath.VolumeName(cleanPath) != filepath.VolumeName(cleanDirectory) {
		return false, nil
	}
	relative, err := filepath.Rel(cleanDirectory, cleanPath)
	if err != nil {
		return false, err
	}
	return relative == "." || (relative != ".." && !strings.HasPrefix(relative, ".."+string(filepath.Separator))), nil
}
