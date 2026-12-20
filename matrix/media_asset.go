package matrix

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unicode"

	"maunium.net/go/mautrix/id"
)

var (
	ErrInvalidMediaRequest = errors.New("invalid media request")
	ErrMediaNotFound       = errors.New("media not found")
)

const maxCachedMediaSize = 50 << 20

type mediaAssetLockEntry struct {
	mu   sync.Mutex
	refs int
}

type mediaAssetLocks struct {
	mu      sync.Mutex
	entries map[string]*mediaAssetLockEntry
}

func (locks *mediaAssetLocks) lock(key string) func() {
	locks.mu.Lock()
	if locks.entries == nil {
		locks.entries = make(map[string]*mediaAssetLockEntry)
	}
	entry := locks.entries[key]
	if entry == nil {
		entry = &mediaAssetLockEntry{}
		locks.entries[key] = entry
	}
	entry.refs++
	locks.mu.Unlock()

	entry.mu.Lock()
	return func() {
		entry.mu.Unlock()
		locks.mu.Lock()
		entry.refs--
		if entry.refs == 0 {
			delete(locks.entries, key)
		}
		locks.mu.Unlock()
	}
}

func (c *Client) OpenMediaFileForEvent(ctx context.Context, roomID, eventID string) (*os.File, string, error) {
	return c.openMediaFileForEvent(ctx, roomID, eventID, false)
}

// OpenMediaPreviewForEvent prefers the Matrix thumbnail so inline previews do not decode full-size originals.
// The thumbnail's MIME type is not stored on the message, so the returned MIME type is empty and callers must sniff it.
func (c *Client) OpenMediaPreviewForEvent(ctx context.Context, roomID, eventID string) (*os.File, string, error) {
	return c.openMediaFileForEvent(ctx, roomID, eventID, true)
}

func (c *Client) openMediaFileForEvent(ctx context.Context, roomID, eventID string, preview bool) (*os.File, string, error) {
	if !validMediaIdentifier(roomID) || !validMediaIdentifier(eventID) {
		return nil, "", ErrInvalidMediaRequest
	}
	ctx, finish, err := c.beginOperation(ctx)
	if err != nil {
		return nil, "", err
	}
	defer finish()

	storedEvent, err := c.engine.DB.Event.GetByID(ctx, id.RoomID(roomID), id.EventID(eventID))
	if errors.Is(err, sql.ErrNoRows) || (err == nil && storedEvent == nil) {
		return nil, "", ErrMediaNotFound
	}
	if err != nil {
		return nil, "", fmt.Errorf("read Matrix media event: %w", err)
	}
	message, ok := messageFromEvent(storedEvent)
	if message.DecryptionError != "" {
		return nil, "", fmt.Errorf("decrypt Matrix media event: %s", message.DecryptionError)
	}
	// Keep the media from before any edit so an unavailable replacement can fall back to it.
	original := message
	if ok && !message.Redacted {
		latest, editErr := c.latestEditFor(ctx, storedEvent)
		if editErr != nil {
			return nil, "", fmt.Errorf("read Matrix media edits: %w", editErr)
		}
		if latest != nil {
			applyEditedBody(&message, storedEvent, latest)
		}
	}
	if !ok || message.Redacted || message.MediaURI == "" {
		return nil, "", ErrMediaNotFound
	}
	if preview && message.MediaThumbnailURI != "" {
		file, err := c.openCachedMediaFile(ctx, message.MediaThumbnailURI, message.MediaThumbnailEncrypted)
		if err == nil {
			return file, "", nil
		}
		log.Printf("Matrix thumbnail for event %q unavailable, using original: %v", eventID, err)
	}
	file, err := c.openCachedMediaFile(ctx, message.MediaURI, message.MediaEncrypted)
	if err != nil {
		// An edit's replacement can be unavailable on the server while the pre-edit image is still cached or downloadable.
		if original.MediaURI != "" && original.MediaURI != message.MediaURI {
			if originalFile, originalErr := c.openCachedMediaFile(ctx, original.MediaURI, original.MediaEncrypted); originalErr == nil {
				log.Printf("Matrix replacement for event %q unavailable (%v), using original", eventID, err)
				return originalFile, original.MediaMIME, nil
			}
		}
		// Fall back to the thumbnail if the full-size original is temporarily or permanently unavailable.
		if !preview && message.MediaThumbnailURI != "" {
			if thumbFile, thumbErr := c.openCachedMediaFile(ctx, message.MediaThumbnailURI, message.MediaThumbnailEncrypted); thumbErr == nil {
				log.Printf("Matrix original for event %q unavailable (%v), using thumbnail", eventID, err)
				return thumbFile, "", nil
			}
		}
		return nil, "", err
	}
	return file, message.MediaMIME, nil
}

func (c *Client) OpenMediaFileForURI(ctx context.Context, mxc string) (*os.File, error) {
	ctx, finish, err := c.beginOperation(ctx)
	if err != nil {
		return nil, err
	}
	defer finish()

	encrypted := c.mediaEncryptionFor(mxc)
	if encrypted == nil {
		// If encryption metadata was evicted or not yet loaded (e.g. disk-cache mode or restart),
		// serve the already-decrypted file on disk if present instead of downloading raw ciphertext.
		if encryptedPath, pathErr := c.mediaCachePathFor(mxc, true); pathErr == nil {
			if info, statErr := os.Stat(encryptedPath); statErr == nil && info.Mode().IsRegular() && info.Size() > 0 && info.Size() <= maxCachedMediaSize {
				if file, openErr := os.Open(encryptedPath); openErr == nil {
					return file, nil
				}
			}
		}
	}
	file, err := c.openCachedMediaFile(ctx, mxc, encrypted)
	if err != nil {
		return nil, err
	}
	return file, nil
}

func (c *Client) openCachedMediaFile(ctx context.Context, mxc string, encrypted *EncryptedMediaFile) (*os.File, error) {
	if strings.TrimSpace(mxc) == "" {
		return nil, ErrInvalidMediaRequest
	}
	if _, _, err := parseMXC(mxc); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidMediaRequest, err)
	}
	cachePath, err := c.mediaCachePathFor(mxc, encrypted != nil)
	if err != nil {
		return nil, err
	}
	unlock := c.mediaAssetLocks.lock(cachePath)
	defer unlock()

	if info, statErr := os.Stat(cachePath); statErr == nil {
		if info.Mode().IsRegular() && info.Size() > 0 && info.Size() <= maxCachedMediaSize {
			return os.Open(cachePath)
		}
		if removeErr := os.Remove(cachePath); removeErr != nil && !errors.Is(removeErr, os.ErrNotExist) {
			return nil, fmt.Errorf("remove invalid cached media: %w", removeErr)
		}
	} else if !errors.Is(statErr, os.ErrNotExist) {
		return nil, fmt.Errorf("inspect cached media: %w", statErr)
	}

	// Detach the cache-populating download from transient WebView request cancellations (e.g. scroll/relayout)
	// while still bounding it to client shutdown and a 45s timeout so partial downloads finish cleanly to disk.
	downloadParent := ctx
	if c.lifecycleCtx != nil {
		downloadParent = c.lifecycleCtx
	}
	downloadCtx, cancelDownload := context.WithTimeout(downloadParent, 45*time.Second)
	defer cancelDownload()

	if encrypted == nil {
		if err := c.streamUnencryptedMediaToCache(downloadCtx, mxc, cachePath); err != nil {
			if isMissingMatrixMediaError(err) {
				return nil, ErrMediaNotFound
			}
			return nil, err
		}
	} else {
		data, err := c.DownloadMedia(downloadCtx, mxc, encrypted)
		if err != nil {
			if isMissingMatrixMediaError(err) {
				return nil, ErrMediaNotFound
			}
			return nil, err
		}
		clear(data)
	}

	file, err := os.Open(cachePath)
	if err != nil {
		return nil, fmt.Errorf("open cached media: %w", err)
	}
	info, err := file.Stat()
	if err != nil {
		_ = file.Close()
		return nil, fmt.Errorf("stat cached media: %w", err)
	}
	if !info.Mode().IsRegular() || info.Size() <= 0 || info.Size() > maxCachedMediaSize {
		_ = file.Close()
		return nil, errors.New("cached Matrix media is invalid")
	}
	return file, nil
}

// streamUnencryptedMediaToCache streams a Matrix download straight to disk using a small fixed buffer
// so large unencrypted attachments never occupy full-file RAM buffers.
func (c *Client) streamUnencryptedMediaToCache(ctx context.Context, mxc, cachePath string) error {
	uri, err := id.ContentURIString(mxc).Parse()
	if err != nil {
		return fmt.Errorf("parse Matrix media URI: %w", err)
	}
	response, err := c.downloadWithRetry(ctx, uri)
	if err != nil {
		return fmt.Errorf("download Matrix media: %w", err)
	}
	defer response.Body.Close()

	if err = os.MkdirAll(filepath.Dir(cachePath), 0o700); err != nil {
		return fmt.Errorf("create Matrix media cache: %w", err)
	}
	tmp, err := os.CreateTemp(filepath.Dir(cachePath), ".media-*")
	if err != nil {
		return fmt.Errorf("create Matrix media cache entry: %w", err)
	}
	tmpName := tmp.Name()
	cleanup := func() {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
	}
	buf := make([]byte, 32<<10)
	written, err := io.CopyBuffer(tmp, io.LimitReader(response.Body, maxCachedMediaSize+1), buf)
	if err != nil {
		cleanup()
		return fmt.Errorf("read Matrix media: %w", err)
	}
	if written == 0 {
		cleanup()
		return errors.New("cached Matrix media is invalid")
	}
	if written > maxCachedMediaSize {
		cleanup()
		return fmt.Errorf("Matrix media exceeds %d MiB", maxCachedMediaSize>>20)
	}
	if err = tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return fmt.Errorf("close Matrix media cache entry: %w", err)
	}
	_ = os.Chmod(tmpName, 0o600)
	if err = os.Rename(tmpName, cachePath); err != nil {
		_ = os.Remove(tmpName)
		return fmt.Errorf("store Matrix media cache entry: %w", err)
	}
	return nil
}

func validMediaIdentifier(value string) bool {
	if value == "" || strings.TrimSpace(value) != value || strings.ContainsAny(value, "/\\") {
		return false
	}
	for _, char := range value {
		if unicode.IsControl(char) {
			return false
		}
	}
	return true
}
