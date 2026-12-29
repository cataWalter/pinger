package desktop

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"mychat/matrix"
	"net/http"
	"os"
	"strings"
)

const mediaAssetPathPrefix = "/media/"
const mediaIPCPathPrefix = "/media/ipc/"
const mediaAssetCSP = "default-src 'none'; sandbox"
const maxRoomKeyBackupSize = 100 << 20
const maxVideoMessageDurationMilliseconds = 3 * 60 * 1000

type mediaAssetSource interface {
	OpenMediaFileForEvent(context.Context, string, string) (*os.File, string, error)
	OpenMediaPreviewForEvent(context.Context, string, string) (*os.File, string, error)
	OpenMediaFileForURI(context.Context, string) (*os.File, error)
}

type mediaAssetHandler struct {
	currentClient          func() mediaAssetSource
	cacheEpoch             func() int64
	stagedDrops            *stagedDroppedFileStore
	exportRoomKeysFn       func(context.Context, string) ([]byte, error)
	importRoomKeysFn       func(context.Context, string, []byte) (RoomKeyImportResult, error)
	sendAttachmentFn       func(context.Context, string, string, []byte, bool, bool, int64) error
	sendThreadAttachmentFn func(context.Context, string, string, []byte, string) error
}

func newMediaAssetHandler(service *AppService) http.Handler {
	handler := mediaAssetHandler{}
	if service == nil {
		return handler
	}
	handler.currentClient = func() mediaAssetSource {
		client := service.currentClient()
		if client == nil {
			return nil
		}
		return client
	}
	handler.cacheEpoch = func() int64 {
		return service.mediaCacheEpoch.Load()
	}
	handler.stagedDrops = &service.stagedDrops
	handler.exportRoomKeysFn = func(ctx context.Context, passphrase string) ([]byte, error) {
		client := service.currentClient()
		if client == nil {
			return nil, errors.New("Matrix account unavailable")
		}
		return client.ExportRoomKeys(ctx, passphrase)
	}
	handler.importRoomKeysFn = func(ctx context.Context, passphrase string, data []byte) (RoomKeyImportResult, error) {
		client := service.currentClient()
		if client == nil {
			return RoomKeyImportResult{}, errors.New("Matrix account unavailable")
		}
		imported, total, err := client.ImportRoomKeys(ctx, passphrase, data)
		return RoomKeyImportResult{Imported: imported, Total: total}, err
	}
	handler.sendThreadAttachmentFn = service.sendThreadAttachment
	handler.sendAttachmentFn = service.sendAttachment
	return handler
}

func setMediaSecurityHeaders(w http.ResponseWriter) {
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Security-Policy", mediaAssetCSP)
}

func (handler mediaAssetHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if strings.HasPrefix(r.URL.EscapedPath(), mediaIPCPathPrefix) {
		handler.serveLocalBinaryRequest(w, r)
		return
	}
	setMediaSecurityHeaders(w)
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		w.Header().Set("Cache-Control", "no-store")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}

	source, roomID, eventID, err := parseMediaAssetPath(r.URL.EscapedPath())
	if err != nil {
		w.Header().Set("Cache-Control", "no-store")
		http.Error(w, "malformed media URL", http.StatusBadRequest)
		return
	}
	client := handler.currentClient()
	if client == nil {
		w.Header().Set("Cache-Control", "no-store")
		http.Error(w, "media not found", http.StatusNotFound)
		return
	}

	var file *os.File
	var declaredMIME string
	switch source {
	case "matrix", "encrypted":
		if r.URL.Query().Get("size") == "preview" {
			file, declaredMIME, err = client.OpenMediaPreviewForEvent(r.Context(), roomID, eventID)
		} else {
			file, declaredMIME, err = client.OpenMediaFileForEvent(r.Context(), roomID, eventID)
		}
	case "mxc":
		file, err = client.OpenMediaFileForURI(r.Context(), "mxc://"+roomID+"/"+eventID)
	default:
		w.Header().Set("Cache-Control", "no-store")
		http.NotFound(w, r)
		return
	}
	if err != nil {
		w.Header().Set("Cache-Control", "no-store")
		switch {
		case errors.Is(err, matrix.ErrInvalidMediaRequest):
			http.Error(w, "malformed media URL", http.StatusBadRequest)
		case errors.Is(err, matrix.ErrMediaNotFound):
			http.Error(w, "media not found", http.StatusNotFound)
		default:
			log.Printf("open Matrix media %q/%q: %v", roomID, eventID, err)
			http.Error(w, "media could not be decrypted", http.StatusInternalServerError)
		}
		return
	}
	defer file.Close()

	info, err := file.Stat()
	if err != nil {
		w.Header().Set("Cache-Control", "no-store")
		log.Printf("stat Matrix media %q/%q: %v", roomID, eventID, err)
		http.Error(w, "media could not be read", http.StatusInternalServerError)
		return
	}
	contentType, err := mediaAssetContentType(file, declaredMIME)
	if err != nil {
		w.Header().Set("Cache-Control", "no-store")
		log.Printf("detect Matrix media type %q/%q: %v", roomID, eventID, err)
		http.Error(w, "media could not be read", http.StatusInternalServerError)
		return
	}
	safeType, forceAttachment := sanitizeMediaAssetContentType(contentType)
	w.Header().Set("Content-Type", safeType)
	if forceAttachment {
		w.Header().Set("Content-Disposition", "attachment")
	}
	epoch := int64(0)
	if handler.cacheEpoch != nil {
		epoch = handler.cacheEpoch()
	}
	w.Header().Set("ETag", fmt.Sprintf(`"%d-%d-%d"`, epoch, info.Size(), info.ModTime().UnixNano()))
	w.Header().Set("Cache-Control", "private, no-cache")
	w.Header().Set("Accept-Ranges", "bytes")
	http.ServeContent(w, r, eventID, info.ModTime(), file)
}

func (handler mediaAssetHandler) serveLocalBinaryRequest(w http.ResponseWriter, r *http.Request) {
	segments := strings.Split(strings.TrimPrefix(r.URL.EscapedPath(), mediaIPCPathPrefix), "/")
	if len(segments) >= 2 && segments[0] == "staged" {
		handler.serveStagedDroppedFile(w, r, segments[1:])
		return
	}
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", http.MethodPost)
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	switch {
	case len(segments) == 2 && segments[0] == "room-keys" && segments[1] == "export":
		handler.exportRoomKeys(w, r)
	case len(segments) == 2 && segments[0] == "room-keys" && segments[1] == "import":
		handler.importRoomKeys(w, r)
	case len(segments) == 2 && segments[0] == "attachment":
		handler.uploadAttachment(w, r, segments[1])
	default:
		http.NotFound(w, r)
	}
}

func (handler mediaAssetHandler) exportRoomKeys(w http.ResponseWriter, r *http.Request) {
	if handler.exportRoomKeysFn == nil {
		http.Error(w, "Matrix service unavailable", http.StatusInternalServerError)
		return
	}
	var request struct {
		Passphrase string `json:"passphrase"`
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&request); err != nil || strings.TrimSpace(request.Passphrase) == "" {
		http.Error(w, "a passphrase is required", http.StatusBadRequest)
		return
	}
	data, err := handler.exportRoomKeysFn(r.Context(), request.Passphrase)
	if err != nil {
		log.Printf("export Matrix room keys: %v", err)
		http.Error(w, "room key export failed", http.StatusInternalServerError)
		return
	}
	defer clear(data)
	if len(data) == 0 {
		http.Error(w, "room key export was empty", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", `attachment; filename="matrix-room-keys.txt"`)
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}

func (handler mediaAssetHandler) importRoomKeys(w http.ResponseWriter, r *http.Request) {
	passphrase := r.Header.Get("X-Matrix-Backup-Passphrase")
	if strings.TrimSpace(passphrase) == "" {
		http.Error(w, "a passphrase is required", http.StatusBadRequest)
		return
	}
	if handler.importRoomKeysFn == nil {
		http.Error(w, "Matrix service unavailable", http.StatusInternalServerError)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxRoomKeyBackupSize)
	data, err := io.ReadAll(r.Body)
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			http.Error(w, "room key backup exceeds 100 MiB", http.StatusRequestEntityTooLarge)
		} else {
			http.Error(w, "could not read room key backup", http.StatusBadRequest)
		}
		return
	}
	defer clear(data)
	if len(data) == 0 {
		http.Error(w, "room key backup is empty", http.StatusBadRequest)
		return
	}
	result, err := handler.importRoomKeysFn(r.Context(), passphrase, data)
	if err != nil {
		http.Error(w, "room key import failed", http.StatusBadRequest)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(result)
}
