package desktop

import (
	"errors"
	"io"
	"log"
	"mime"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"unicode"

	"mychat/matrix"
)

func (handler mediaAssetHandler) uploadAttachment(w http.ResponseWriter, r *http.Request, escapedRoomID string) {
	roomID, err := url.PathUnescape(escapedRoomID)
	if err != nil || !validMediaAssetSegment(roomID) {
		http.Error(w, "malformed room ID", http.StatusBadRequest)
		return
	}
	filename := strings.TrimSpace(r.URL.Query().Get("filename"))
	if filename == "" {
		http.Error(w, "an attachment filename is required", http.StatusBadRequest)
		return
	}
	voiceNote, err := strconv.ParseBool(r.URL.Query().Get("voiceNote"))
	if err != nil && r.URL.Query().Get("voiceNote") != "" {
		http.Error(w, "invalid voice-note flag", http.StatusBadRequest)
		return
	}
	videoMessage, err := strconv.ParseBool(r.URL.Query().Get("videoMessage"))
	if err != nil && r.URL.Query().Get("videoMessage") != "" {
		http.Error(w, "invalid video-message flag", http.StatusBadRequest)
		return
	}
	if voiceNote && videoMessage {
		http.Error(w, "attachment cannot be both a voice note and a video message", http.StatusBadRequest)
		return
	}
	durationMilliseconds := int64(0)
	if rawDuration := r.URL.Query().Get("durationMs"); rawDuration != "" {
		durationMilliseconds, err = strconv.ParseInt(rawDuration, 10, 64)
		if err != nil || durationMilliseconds < 0 {
			http.Error(w, "invalid voice-note duration", http.StatusBadRequest)
			return
		}
	}
	if videoMessage && (durationMilliseconds < 1 || durationMilliseconds > maxVideoMessageDurationMilliseconds) {
		http.Error(w, "video-message duration must be between 1 ms and 3 minutes", http.StatusBadRequest)
		return
	}
	threadRootID := strings.TrimSpace(r.URL.Query().Get("threadRootId"))
	if threadRootID != "" {
		if voiceNote || videoMessage {
			http.Error(w, "thread attachments cannot be voice notes or video messages", http.StatusBadRequest)
			return
		}
		if !strings.HasPrefix(threadRootID, "$") {
			http.Error(w, "invalid thread root ID", http.StatusBadRequest)
			return
		}
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxAttachmentSize)
	data, err := io.ReadAll(r.Body)
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			http.Error(w, "attachment exceeds the 50 MiB limit", http.StatusRequestEntityTooLarge)
		} else {
			http.Error(w, "could not read attachment", http.StatusBadRequest)
		}
		return
	}
	defer clear(data)
	if len(data) == 0 {
		http.Error(w, "attachment is empty", http.StatusBadRequest)
		return
	}
	if threadRootID != "" {
		if handler.sendThreadAttachmentFn == nil {
			http.Error(w, "Matrix service unavailable", http.StatusInternalServerError)
			return
		}
		if err = handler.sendThreadAttachmentFn(r.Context(), roomID, safeDownloadName(filename), data, threadRootID); err != nil {
			log.Printf("send Matrix thread attachment: %v", err)
			http.Error(w, "attachment upload failed", http.StatusInternalServerError)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if handler.sendAttachmentFn == nil {
		http.Error(w, "Matrix service unavailable", http.StatusInternalServerError)
		return
	}
	if err = handler.sendAttachmentFn(r.Context(), roomID, safeDownloadName(filename), data, voiceNote, videoMessage, durationMilliseconds); err != nil {
		log.Printf("send Matrix attachment to %q: %v", roomID, err)
		http.Error(w, "attachment upload failed", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusNoContent)
}

func (handler mediaAssetHandler) serveStagedDroppedFile(w http.ResponseWriter, r *http.Request, segments []string) {
	setMediaSecurityHeaders(w)
	w.Header().Set("Cache-Control", "no-store")
	if handler.stagedDrops == nil {
		http.NotFound(w, r)
		return
	}
	token := segments[0]
	switch {
	case len(segments) == 1 && (r.Method == http.MethodGet || r.Method == http.MethodHead):
		file, info, declaredMIME, err := handler.stagedDrops.OpenPreview(token)
		if err != nil {
			if errors.Is(err, errStagedFileNotFound) {
				http.NotFound(w, r)
				return
			}
			http.Error(w, "staged file unavailable", http.StatusBadRequest)
			return
		}
		defer func() { _ = file.Close() }()
		contentType, err := mediaAssetContentType(file, declaredMIME)
		if err != nil {
			http.Error(w, "staged file could not be read", http.StatusInternalServerError)
			return
		}
		safeType, forceAttachment := sanitizeMediaAssetContentType(contentType)
		w.Header().Set("Content-Type", safeType)
		if forceAttachment {
			w.Header().Set("Content-Disposition", "attachment")
		}
		http.ServeContent(w, r, info.Name(), info.ModTime(), file)
	case len(segments) == 1 && r.Method == http.MethodDelete:
		handler.stagedDrops.Delete(token)
		w.WriteHeader(http.StatusNoContent)
	case len(segments) == 3 && segments[1] == "send" && r.Method == http.MethodPost:
		roomID, err := url.PathUnescape(segments[2])
		if err != nil || !validMediaAssetSegment(roomID) {
			http.Error(w, "malformed room ID", http.StatusBadRequest)
			return
		}
		filename, data, err := handler.stagedDrops.Read(token)
		if err != nil {
			if errors.Is(err, errStagedFileNotFound) {
				http.NotFound(w, r)
				return
			}
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		defer clear(data)
		if len(data) == 0 {
			http.Error(w, "attachment is empty", http.StatusBadRequest)
			return
		}
		if handler.sendAttachmentFn == nil {
			http.Error(w, "Matrix service unavailable", http.StatusInternalServerError)
			return
		}
		if err = handler.sendAttachmentFn(r.Context(), roomID, safeDownloadName(filename), data, false, false, 0); err != nil {
			log.Printf("send staged Matrix attachment: %v", err)
			http.Error(w, "attachment upload failed", http.StatusInternalServerError)
			return
		}
		handler.stagedDrops.Delete(token)
		w.WriteHeader(http.StatusNoContent)
	default:
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
	}
}

func parseMediaAssetPath(escapedPath string) (source, roomID, eventID string, err error) {
	if !strings.HasPrefix(escapedPath, mediaAssetPathPrefix) {
		return "", "", "", errors.New("media URL has no media prefix")
	}
	segments := strings.Split(strings.TrimPrefix(escapedPath, mediaAssetPathPrefix), "/")
	if len(segments) != 3 {
		return "", "", "", errors.New("media URL must have three path segments")
	}
	decoded := make([]string, len(segments))
	for index, segment := range segments {
		decoded[index], err = url.PathUnescape(segment)
		if err != nil || !validMediaAssetSegment(decoded[index]) {
			return "", "", "", errors.New("media URL has an invalid path segment")
		}
	}
	return decoded[0], decoded[1], decoded[2], nil
}

func validMediaAssetSegment(value string) bool {
	if value == "" || value == "." || value == ".." || strings.TrimSpace(value) != value || strings.ContainsAny(value, "/\\") {
		return false
	}
	for _, char := range value {
		if unicode.IsControl(char) {
			return false
		}
	}
	return true
}

var safeInlineMediaTypes = map[string]struct{}{
	"image/avif":               {},
	"image/bmp":                {},
	"image/gif":                {},
	"image/heic":               {},
	"image/heif":               {},
	"image/jpeg":               {},
	"image/png":                {},
	"image/tiff":               {},
	"image/vnd.microsoft.icon": {},
	"image/webp":               {},
	"image/x-icon":             {},
	"audio/aac":                {},
	"audio/flac":               {},
	"audio/mp3":                {},
	"audio/mp4":                {},
	"audio/mpeg":               {},
	"audio/ogg":                {},
	"audio/opus":               {},
	"audio/wav":                {},
	"audio/webm":               {},
	"audio/x-m4a":              {},
	"video/mp2t":               {},
	"video/mp4":                {},
	"video/ogg":                {},
	"video/quicktime":          {},
	"video/webm":               {},
	"video/x-matroska":         {},
}

// sanitizeMediaAssetContentType permits only passive raster/audio/video types inline;
// active or scriptable types (HTML, SVG, XML, JS, PDF, etc.) are forced to download as binary.
func sanitizeMediaAssetContentType(raw string) (string, bool) {
	parsed, _, err := mime.ParseMediaType(strings.TrimSpace(raw))
	if err != nil {
		return "application/octet-stream", true
	}
	normalized := strings.ToLower(matrix.NormalizeMediaType(parsed))
	if _, ok := safeInlineMediaTypes[normalized]; ok {
		return normalized, false
	}
	return "application/octet-stream", true
}

func mediaAssetContentType(file *os.File, declared string) (string, error) {
	if parsed, _, err := mime.ParseMediaType(declared); err == nil && parsed != "application/octet-stream" && parsed != "image/unknown" {
		switch strings.ToLower(parsed) {
		case "image/jpg", "image/pjpeg":
			return "image/jpeg", nil
		}
		return matrix.NormalizeMediaType(declared), nil
	}
	buffer := make([]byte, 512)
	read, err := file.Read(buffer)
	if err != nil && !errors.Is(err, io.EOF) {
		return "", err
	}
	if _, err = file.Seek(0, io.SeekStart); err != nil {
		return "", err
	}
	head := buffer[:read]
	detected := http.DetectContentType(head)
	// net/http's sniffer does not recognize WebP, so check the RIFF/WEBP container header explicitly.
	if detected == "application/octet-stream" && len(head) >= 12 && string(head[0:4]) == "RIFF" && string(head[8:12]) == "WEBP" {
		return "image/webp", nil
	}
	if detected == "application/octet-stream" && len(head) >= 12 && string(head[4:8]) == "ftyp" {
		switch string(head[8:12]) {
		case "avif", "avis":
			return "image/avif", nil
		case "heic", "heix", "hevc", "hevx":
			return "image/heic", nil
		case "heif", "mif1", "msf1":
			return "image/heif", nil
		}
	}
	return detected, nil
}
