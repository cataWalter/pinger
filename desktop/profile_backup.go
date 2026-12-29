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
	"time"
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
	totalBytes  int64
}

func (s *AppService) ExportProfileBackup(webStorage map[string]string) (bool, error) {
	if s.chooseSavePath == nil {
		return false, errors.New("profile backup file picker is unavailable")
	}
	s.accountMu.RLock()
	dataDir, mediaDir := s.dataDir, s.mediaCacheRoot
	s.accountMu.RUnlock()
	if dataDir == "" || mediaDir == "" {
		return false, errors.New("profile storage locations are unavailable")
	}
	target, err := s.chooseSavePath("", "pinger-profile-"+time.Now().Format("2006-01-02")+".zip")
	if err != nil {
		return false, fmt.Errorf("choose profile backup location: %w", err)
	}
	if target == "" {
		return false, nil
	}
	if err = createProfileBackup(target, dataDir, mediaDir, webStorage); err != nil {
		return false, fmt.Errorf("create profile backup: %w", err)
	}
	return true, nil
}

func (s *AppService) PrepareProfileRestore() (bool, error) {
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
	stage, err := stageProfileRestoreArchive(archivePath, dataDir, mediaDir)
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

func createProfileBackup(target, dataDir, mediaDir string, webStorage map[string]string) error {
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

	if err = writeProfileBackupZip(temporary, dataDir, mediaDir, storageBytes, snapshotDir); err != nil {
		return err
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

func writeProfileBackupZip(destination io.Writer, dataDir, mediaDir string, storageBytes []byte, snapshotDir string) error {
	zipWriter := zip.NewWriter(destination)
	archive := &profileArchiveWriter{writer: zipWriter, snapshotDir: snapshotDir}
	manifest := profileBackupManifest{
		Format:             profileBackupFormat,
		Version:            profileBackupVersion,
		CreatedAt:          time.Now().UTC(),
		Encryption:         "none",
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
