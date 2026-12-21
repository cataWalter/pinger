package desktop

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"time"
)

const (
	maxAttachmentSize    = 50 << 20
	maxStagedDropEntries = 64
	stagedDropTTL        = 30 * time.Minute
)

var errStagedFileNotFound = errors.New("staged dropped file was not found or expired")

type droppedFile struct {
	Name string `json:"name"`
	Type string `json:"type"`
	Data []byte `json:"data"`
}

type stagedDroppedFile struct {
	Token      string `json:"token"`
	Name       string `json:"name"`
	Type       string `json:"type"`
	Size       int64  `json:"size"`
	PreviewURL string `json:"previewUrl,omitempty"`
}

type stagedDropEntry struct {
	path      string
	name      string
	mediaType string
	size      int64
	createdAt time.Time
}

type stagedDroppedFileStore struct {
	mu      sync.Mutex
	entries map[string]stagedDropEntry
	now     func() time.Time
}

func (s *stagedDroppedFileStore) currentTime() time.Time {
	if s.now != nil {
		return s.now()
	}
	return time.Now()
}

func (s *stagedDroppedFileStore) pruneLocked(now time.Time) {
	for token, entry := range s.entries {
		if now.Sub(entry.createdAt) > stagedDropTTL {
			delete(s.entries, token)
		}
	}
	for len(s.entries) >= maxStagedDropEntries {
		var oldestToken string
		var oldestTime time.Time
		for token, entry := range s.entries {
			if oldestToken == "" || entry.createdAt.Before(oldestTime) {
				oldestToken = token
				oldestTime = entry.createdAt
			}
		}
		if oldestToken == "" {
			break
		}
		delete(s.entries, oldestToken)
	}
}

func (s *stagedDroppedFileStore) Stage(paths []string) ([]stagedDroppedFile, error) {
	var staged []stagedDroppedFile
	var combinedErr error
	now := s.currentTime()

	for _, path := range paths {
		name, mediaType, size, err := inspectDroppedAttachment(path)
		if err != nil {
			combinedErr = errors.Join(combinedErr, err)
			continue
		}
		var rawToken [16]byte
		if _, err = io.ReadFull(rand.Reader, rawToken[:]); err != nil {
			combinedErr = errors.Join(combinedErr, fmt.Errorf("stage dropped file %q: %w", name, err))
			continue
		}
		token := hex.EncodeToString(rawToken[:])

		s.mu.Lock()
		if s.entries == nil {
			s.entries = make(map[string]stagedDropEntry)
		}
		s.pruneLocked(now)
		s.entries[token] = stagedDropEntry{
			path:      path,
			name:      name,
			mediaType: mediaType,
			size:      size,
			createdAt: now,
		}
		s.mu.Unlock()

		item := stagedDroppedFile{
			Token: token,
			Name:  name,
			Type:  mediaType,
			Size:  size,
		}
		if _, forceAttachment := sanitizeMediaAssetContentType(mediaType); !forceAttachment {
			item.PreviewURL = mediaIPCPathPrefix + "staged/" + token
		}
		staged = append(staged, item)
	}
	return staged, combinedErr
}

func (s *stagedDroppedFileStore) lookup(token string) (stagedDropEntry, error) {
	if !validStagedDropToken(token) {
		return stagedDropEntry{}, errStagedFileNotFound
	}
	now := s.currentTime()
	s.mu.Lock()
	defer s.mu.Unlock()
	entry, ok := s.entries[token]
	if !ok {
		return stagedDropEntry{}, errStagedFileNotFound
	}
	if now.Sub(entry.createdAt) > stagedDropTTL {
		delete(s.entries, token)
		return stagedDropEntry{}, errStagedFileNotFound
	}
	return entry, nil
}

func (s *stagedDroppedFileStore) OpenPreview(token string) (*os.File, os.FileInfo, string, error) {
	entry, err := s.lookup(token)
	if err != nil {
		return nil, nil, "", err
	}
	file, err := os.Open(entry.path)
	if err != nil {
		return nil, nil, "", fmt.Errorf("open staged file %q: %w", entry.name, err)
	}
	info, err := file.Stat()
	if err != nil {
		_ = file.Close()
		return nil, nil, "", fmt.Errorf("inspect staged file %q: %w", entry.name, err)
	}
	if err = validateDroppedFileInfo(info, entry.name); err != nil {
		_ = file.Close()
		return nil, nil, "", err
	}
	return file, info, entry.mediaType, nil
}

func (s *stagedDroppedFileStore) Read(token string) (string, []byte, error) {
	entry, err := s.lookup(token)
	if err != nil {
		return "", nil, err
	}
	return readDroppedAttachment(entry.path)
}

func (s *stagedDroppedFileStore) Delete(token string) {
	if !validStagedDropToken(token) {
		return
	}
	s.mu.Lock()
	delete(s.entries, token)
	s.mu.Unlock()
}

func (s *stagedDroppedFileStore) Clear() {
	s.mu.Lock()
	clear(s.entries)
	s.mu.Unlock()
}

func validStagedDropToken(token string) bool {
	if len(token) != 32 {
		return false
	}
	_, err := hex.DecodeString(token)
	return err == nil
}

func inspectDroppedAttachment(path string) (name, mediaType string, size int64, err error) {
	filename := filepath.Base(path)
	if path == "" || filename == "." || filename == string(filepath.Separator) {
		return "", "", 0, fmt.Errorf("invalid dropped file path %q", path)
	}
	pathInfo, err := os.Stat(path)
	if err != nil {
		return "", "", 0, fmt.Errorf("inspect dropped file %q: %w", filename, err)
	}
	if err = validateDroppedFileInfo(pathInfo, filename); err != nil {
		return "", "", 0, err
	}
	mediaType = mime.TypeByExtension(filepath.Ext(filename))
	if mediaType == "" {
		file, openErr := os.Open(filepath.Clean(path))
		if openErr != nil {
			return "", "", 0, fmt.Errorf("open dropped file %q: %w", filename, openErr)
		}
		var header [512]byte
		n, readErr := file.Read(header[:])
		_ = file.Close()
		if readErr != nil && !errors.Is(readErr, io.EOF) {
			return "", "", 0, fmt.Errorf("inspect dropped file %q: %w", filename, readErr)
		}
		if n > 0 {
			mediaType = http.DetectContentType(header[:n])
		}
	}
	return filename, mediaType, pathInfo.Size(), nil
}

func readDroppedFiles(paths []string) ([]droppedFile, error) {
	var files []droppedFile
	var combinedErr error
	for _, path := range paths {
		filename, data, err := readDroppedAttachment(path)
		if err != nil {
			combinedErr = errors.Join(combinedErr, err)
			continue
		}
		files = append(files, droppedFile{Name: filename, Type: mime.TypeByExtension(filepath.Ext(filename)), Data: data})
	}
	return files, combinedErr
}

func readDroppedAttachment(path string) (string, []byte, error) {
	filename := filepath.Base(path)
	if path == "" || filename == "." || filename == string(filepath.Separator) {
		return "", nil, fmt.Errorf("invalid dropped file path %q", path)
	}

	pathInfo, err := os.Stat(path)
	if err != nil {
		return "", nil, fmt.Errorf("inspect dropped file %q: %w", filename, err)
	}
	if err = validateDroppedFileInfo(pathInfo, filename); err != nil {
		return "", nil, err
	}

	file, err := os.Open(path)
	if err != nil {
		return "", nil, fmt.Errorf("open dropped file %q: %w", filename, err)
	}
	defer file.Close()

	openedInfo, err := file.Stat()
	if err != nil {
		return "", nil, fmt.Errorf("inspect dropped file %q: %w", filename, err)
	}
	if err = validateDroppedFileInfo(openedInfo, filename); err != nil {
		return "", nil, err
	}

	data, err := io.ReadAll(io.LimitReader(file, maxAttachmentSize+1))
	if err != nil {
		return "", nil, fmt.Errorf("read dropped file %q: %w", filename, err)
	}
	if int64(len(data)) > maxAttachmentSize {
		return "", nil, fmt.Errorf("dropped file %q exceeds the 50 MiB limit", filename)
	}
	return filename, data, nil
}

func validateDroppedFileInfo(info os.FileInfo, filename string) error {
	if !info.Mode().IsRegular() {
		return fmt.Errorf("dropped file %q is not a regular file", filename)
	}
	if info.Size() > maxAttachmentSize {
		return fmt.Errorf("dropped file %q exceeds the 50 MiB limit", filename)
	}
	return nil
}
