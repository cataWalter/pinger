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

	"mychat/sqliteutil"
)

func (w *profileArchiveWriter) addBytes(name string, contents []byte) error {
	if int64(len(contents)) > profileBackupMaxBytes-w.totalBytes {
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
	w.totalBytes += int64(written)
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
	size := info.Size()
	if size < 0 {
		return fmt.Errorf("invalid file size for %q", path)
	}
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
		size = info.Size()
		if size < 0 || size > profileBackupMaxBytes-w.totalBytes {
			return errors.New("profile backup exceeds the 100 GiB uncompressed size limit")
		}
	}

	header := &zip.FileHeader{Name: name, Method: zip.Deflate, Modified: info.ModTime()}
	header.SetMode(0o600)
	destination, err := w.writer.CreateHeader(header)
	if err != nil {
		return fmt.Errorf("add %q to backup: %w", name, err)
	}
	file, err := os.Open(filepath.Clean(source))
	if err != nil {
		return fmt.Errorf("open %q for backup: %w", path, err)
	}
	written, copyErr := io.Copy(destination, io.LimitReader(file, size+1))
	closeErr := file.Close()
	if copyErr != nil {
		return fmt.Errorf("copy %q into backup: %w", path, copyErr)
	}
	if closeErr != nil {
		return fmt.Errorf("close %q after backup: %w", path, closeErr)
	}
	if written != size {
		return fmt.Errorf("copy %q into backup: source changed while being read", path)
	}
	w.entries++
	w.totalBytes += size
	return nil
}

func skipProfileBackupFile(prefix, relative string) bool {
	if prefix == "profile" && (relative == "data-location.json" || relative == profileWebStoragePendingName) {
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
