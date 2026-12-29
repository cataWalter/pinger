package matrix

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"maunium.net/go/mautrix"
	"maunium.net/go/mautrix/crypto/attachment"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
	"mime"
	"net/http"
	"path/filepath"
	"strings"
	"time"
)

func (c *Client) SendAttachment(ctx context.Context, roomID, filename string, data []byte) error {
	return c.sendAttachmentWithRelation(ctx, roomID, filename, data, 0, 0, nil)
}

func (c *Client) SendThreadAttachment(ctx context.Context, roomID, filename string, data []byte, rootID string) error {
	if !strings.HasPrefix(rootID, "$") {
		return errThreadRoot
	}
	fallback, err := c.latestThreadEvent(ctx, roomID, rootID)
	if err != nil {
		return err
	}
	return c.sendAttachmentWithRelation(ctx, roomID, filename, data, 0, 0, (&event.RelatesTo{}).SetThread(id.EventID(rootID), fallback))
}

func resolveForwardMediaMetadata(requestedFilename string, msg Message, content json.RawMessage) (string, int64, int64) {
	var raw struct {
		FileName     string          `json:"filename"`
		MSC3245Voice json.RawMessage `json:"org.matrix.msc3245.voice"`
	}
	if len(content) > 0 {
		_ = json.Unmarshal(content, &raw)
	}
	trimmedVoice := bytes.TrimSpace(raw.MSC3245Voice)
	isVoiceNote := len(trimmedVoice) > 0 && trimmedVoice[0] == '{'

	filename := strings.TrimSpace(requestedFilename)
	rawFileName := strings.TrimSpace(raw.FileName)
	if filename == "" || filename == "matrix-attachment" || strings.EqualFold(filename, "Voice message") {
		switch {
		case rawFileName != "":
			filename = rawFileName
		case strings.TrimSpace(msg.Body) != "":
			filename = strings.TrimSpace(msg.Body)
		default:
			filename = "matrix-attachment"
		}
	}

	var voiceDurationMs, videoDurationMs int64
	if msg.MediaType == string(event.MsgAudio) && msg.MediaDurationMs > 0 && isVoiceNote {
		maxVoice := int64((4 * time.Minute) / time.Millisecond)
		voiceDurationMs = min(int64(msg.MediaDurationMs), maxVoice)
	}
	if msg.MediaType == string(event.MsgVideo) && msg.MediaDurationMs > 0 {
		maxVideo := int64((3 * time.Minute) / time.Millisecond)
		videoDurationMs = min(int64(msg.MediaDurationMs), maxVideo)
	}
	return filename, voiceDurationMs, videoDurationMs
}

func (c *Client) ForwardMedia(ctx context.Context, sourceRoomID, eventID, targetRoomID, filename string) error {
	if sourceRoomID == "" || targetRoomID == "" || !strings.HasPrefix(eventID, "$") {
		return errors.New("forwarding media requires a sent message and destination room")
	}
	file, _, err := c.OpenMediaFileForEvent(ctx, sourceRoomID, eventID)
	if err != nil {
		return fmt.Errorf("read media to forward: %w", err)
	}
	defer func() { _ = file.Close() }()
	const maxAttachmentBytes = 50 << 20
	data, err := io.ReadAll(io.LimitReader(file, maxAttachmentBytes+1))
	if err != nil {
		clear(data)
		return fmt.Errorf("read media to forward: %w", err)
	}
	defer clear(data)
	if len(data) == 0 {
		return errors.New("attachment is empty")
	}
	if len(data) > maxAttachmentBytes {
		return fmt.Errorf("attachment exceeds %d MiB", maxAttachmentBytes>>20)
	}
	var voiceDurationMs, videoDurationMs int64
	if evtCtx, finish, opErr := c.beginOperation(ctx); opErr == nil {
		if sourceEvent, getErr := c.engine.DB.Event.GetByID(evtCtx, id.RoomID(sourceRoomID), id.EventID(eventID)); getErr == nil && sourceEvent != nil {
			if msg, ok := messageFromEvent(sourceEvent); ok {
				filename, voiceDurationMs, videoDurationMs = resolveForwardMediaMetadata(filename, msg, sourceEvent.Content)
			}
		}
		finish()
	}
	if strings.TrimSpace(filename) == "" {
		filename = "matrix-attachment"
	}
	if videoDurationMs > 0 {
		mimeType := NormalizeMediaType(http.DetectContentType(data))
		if detected, _, parseErr := mime.ParseMediaType(mimeType); parseErr == nil {
			mimeType = detected
		}
		if _, videoErr := videoMessageMIMEType(mimeType, filename); videoErr != nil {
			videoDurationMs = 0
		}
	}
	return c.sendAttachmentWithRelation(ctx, targetRoomID, filename, data, voiceDurationMs, videoDurationMs, nil)
}

func (c *Client) SendVoiceNote(ctx context.Context, roomID, filename string, data []byte, durationMilliseconds int64) error {
	if durationMilliseconds <= 0 || durationMilliseconds > int64((4*time.Minute)/time.Millisecond) {
		return errors.New("voice note duration must be between 1 ms and 4 minutes")
	}
	return c.sendAttachmentWithRelation(ctx, roomID, filename, data, durationMilliseconds, 0, nil)
}

// NormalizeMediaType maps the WAV aliases that Go's content sniffer reports (audio/wave) to audio/wav,
// the type that Matrix clients and webviews recognize for voice notes.
func NormalizeMediaType(mimeType string) string {
	if base, _, err := mime.ParseMediaType(mimeType); err == nil && (base == "audio/wave" || base == "audio/x-wav") {
		return "audio/wav"
	}
	return mimeType
}

func (c *Client) sendAttachment(ctx context.Context, roomID, filename string, data []byte, voiceDurationMilliseconds, videoDurationMilliseconds int64) error {
	return c.sendAttachmentWithRelation(ctx, roomID, filename, data, voiceDurationMilliseconds, videoDurationMilliseconds, nil)
}

func (c *Client) sendAttachmentWithRelation(ctx context.Context, roomID, filename string, data []byte, voiceDurationMilliseconds, videoDurationMilliseconds int64, relatesTo *event.RelatesTo) error {
	if len(data) == 0 {
		return errors.New("attachment is empty")
	}
	const maxAttachmentBytes = 50 << 20
	if len(data) > maxAttachmentBytes {
		return fmt.Errorf("attachment exceeds %d MiB", maxAttachmentBytes>>20)
	}
	filename = filepath.Base(strings.TrimSpace(filename))
	if filename == "." || filename == "" {
		return errors.New("attachment filename is empty")
	}
	mimeType := NormalizeMediaType(http.DetectContentType(data))
	if detected, _, err := mime.ParseMediaType(mimeType); err == nil {
		mimeType = detected
	}
	if videoDurationMilliseconds > 0 {
		videoMIME, err := videoMessageMIMEType(mimeType, filename)
		if err != nil {
			return err
		}
		mimeType = videoMIME
	}
	msgType := event.MsgFile
	switch {
	case strings.HasPrefix(mimeType, "image/"):
		msgType = event.MsgImage
	case strings.HasPrefix(mimeType, "video/"):
		msgType = event.MsgVideo
	case strings.HasPrefix(mimeType, "audio/"):
		msgType = event.MsgAudio
	}
	info := &event.FileInfo{MimeType: mimeType, Size: len(data)}
	if msgType == event.MsgImage {
		if config, _, err := image.DecodeConfig(bytes.NewReader(data)); err == nil {
			info.Width, info.Height = config.Width, config.Height
		}
	}
	ctx, finish, err := c.beginOperation(ctx)
	if err != nil {
		return err
	}
	defer finish()
	encrypted, err := c.engine.ClientStore.IsEncrypted(ctx, id.RoomID(roomID))
	if err != nil {
		return fmt.Errorf("check room encryption before uploading attachment: %w", err)
	}
	content := &event.MessageEventContent{
		MsgType:   msgType,
		Body:      filename,
		FileName:  filename,
		Info:      info,
		RelatesTo: relatesTo,
	}
	if voiceDurationMilliseconds > 0 {
		if msgType != event.MsgAudio {
			return errors.New("voice note data must have an audio MIME type")
		}
		content.Body = "Voice message"
		content.Info.Duration = int(voiceDurationMilliseconds)
		content.MSC1767Audio = &event.MSC1767Audio{Duration: int(voiceDurationMilliseconds), Waveform: []int{}}
		content.MSC3245Voice = &event.MSC3245Voice{}
	}
	if videoDurationMilliseconds > 0 {
		if msgType != event.MsgVideo {
			return errors.New("video message data must have an MP4 or WebM MIME type")
		}
		content.Info.Duration = int(videoDurationMilliseconds)
	}
	uploadData := data
	var encryptedFile *attachment.EncryptedFile
	if encrypted {
		encryptedFile = attachment.NewEncryptedFile()
		uploadData = bytes.Clone(data)
		encryptedFile.EncryptInPlace(uploadData)
	}
	uploadType := mimeType
	if encrypted {
		uploadType = "application/octet-stream"
	}
	upload, err := c.engine.Client.UploadMedia(ctx, mautrix.ReqUploadMedia{
		ContentBytes: uploadData,
		ContentType:  uploadType,
		FileName:     filename,
	})
	if err != nil {
		return fmt.Errorf("upload Matrix attachment: %w", err)
	}
	if encrypted {
		content.File = &event.EncryptedFileInfo{
			EncryptedFile: *encryptedFile,
			URL:           upload.ContentURI.CUString(),
		}
	} else {
		content.URL = upload.ContentURI.CUString()
	}
	c.sendMu.Lock()
	defer c.sendMu.Unlock()
	evt, err := c.engine.Send(ctx, id.RoomID(roomID), event.EventMessage, content, false, true)
	if err != nil {
		return fmt.Errorf("send Matrix attachment event: %w", err)
	}
	if sendErr := mapSendError(evt.SendError); sendErr != "" {
		return fmt.Errorf("send Matrix attachment event: %s", sendErr)
	}
	if message, ok := messageFromEvent(evt); ok {
		message.Sending = false
		message.SendError = ""
		message.Own = c.isOwnMessage(message)
		message = c.enrichOwnMessage(ctx, roomID, message)
		c.storeLocalMessage(roomID, message)
	}
	c.publishTimeline([]string{roomID}, "")
	return nil
}
