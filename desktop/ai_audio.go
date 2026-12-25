package desktop

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"strings"
	"time"

	sharedpreferences "mychat/preferences"
)

const aiMinAudioBytesDurationNumerator = 3
const aiMinAudioBytesDurationDenominator = 2

// aiIsMP3 reports whether audio starts with an ID3 tag or an MPEG Layer III frame sync.
// ADTS AAC frames share the 0xFF sync byte, so the layer bits must be non-zero.
func aiIsMP3(audio []byte) bool {
	if len(audio) >= 3 && string(audio[0:3]) == "ID3" {
		return true
	}
	return len(audio) >= 2 && audio[0] == 0xFF && audio[1]&0xE0 == 0xE0 && (audio[1]>>1)&0x03 != 0
}

// aiPrepareTranscriptionAudio converts audio the local endpoint cannot decode into 16 kHz mono WAV,
// and pads very short PCM WAV clips (< 1.5 s) with symmetric silence so multimodal audio encoders do not misread them.
// Empty or oversized audio is returned unchanged so aiAudioTranscription reports its usual errors.
func aiPrepareTranscriptionAudio(ctx context.Context, audio []byte, filename, contentType string) ([]byte, string, string, error) {
	if len(audio) == 0 || len(audio) > aiMaxAudioBytes || aiIsMP3(audio) {
		return audio, filename, contentType, nil
	}
	if aiIsWAV(audio) {
		return aiPadShortPCMWAV(audio), filename, contentType, nil
	}
	converted, err := aiConvertAudioToWAV(ctx, audio)
	if err != nil {
		return nil, "", "", err
	}
	base := path.Base(strings.TrimSpace(filename))
	if base == "." || base == "/" {
		base = "audio"
	}
	filename = strings.TrimSuffix(base, path.Ext(base)) + ".wav"
	return aiPadShortPCMWAV(converted), filename, "audio/wav", nil
}

// aiPadShortPCMWAV symmetrically pads signed PCM WAV clips shorter than 1.5 seconds with digital silence.
// Non-PCM, malformed, or longer clips are returned unchanged.
func aiPadShortPCMWAV(audio []byte) []byte {
	if !aiIsWAV(audio) || len(audio) < 44 {
		return audio
	}
	var audioFormat, channels, blockAlign, bitsPerSample uint16
	var sampleRate, byteRate uint32
	var pcmData []byte
	for offset := 12; offset+8 <= len(audio); {
		chunkID := string(audio[offset : offset+4])
		chunkSize := int(binary.LittleEndian.Uint32(audio[offset+4 : offset+8]))
		dataStart := offset + 8
		dataEnd := dataStart + chunkSize
		if chunkSize < 0 || dataEnd > len(audio) {
			return audio
		}
		if chunkID == "fmt " && chunkSize >= 16 {
			audioFormat = binary.LittleEndian.Uint16(audio[dataStart : dataStart+2])
			channels = binary.LittleEndian.Uint16(audio[dataStart+2 : dataStart+4])
			sampleRate = binary.LittleEndian.Uint32(audio[dataStart+4 : dataStart+8])
			byteRate = binary.LittleEndian.Uint32(audio[dataStart+8 : dataStart+12])
			blockAlign = binary.LittleEndian.Uint16(audio[dataStart+12 : dataStart+14])
			bitsPerSample = binary.LittleEndian.Uint16(audio[dataStart+14 : dataStart+16])
		} else if chunkID == "data" {
			pcmData = audio[dataStart:dataEnd]
		}
		offset = dataEnd + (chunkSize & 1)
	}
	if audioFormat != 1 || channels == 0 || sampleRate == 0 || byteRate == 0 || blockAlign == 0 || (bitsPerSample != 16 && bitsPerSample != 24 && bitsPerSample != 32) || len(pcmData) == 0 {
		return audio
	}
	targetBytes := int(byteRate) * aiMinAudioBytesDurationNumerator / aiMinAudioBytesDurationDenominator
	if len(pcmData) >= targetBytes {
		return audio
	}
	align := int(blockAlign)
	needed := targetBytes - len(pcmData)
	prePad := ((needed / 2) / align) * align
	postPad := (((needed - prePad) + align - 1) / align) * align
	dataSize := prePad + len(pcmData) + postPad
	if dataSize < 0 || dataSize > aiMaxAudioBytes-44 {
		return audio
	}
	dataSizeU32 := uint32(dataSize)
	out := make([]byte, 44+dataSize)
	copy(out[0:4], "RIFF")
	binary.LittleEndian.PutUint32(out[4:8], 36+dataSizeU32)
	copy(out[8:12], "WAVE")
	copy(out[12:16], "fmt ")
	binary.LittleEndian.PutUint32(out[16:20], 16)
	binary.LittleEndian.PutUint16(out[20:22], audioFormat)
	binary.LittleEndian.PutUint16(out[22:24], channels)
	binary.LittleEndian.PutUint32(out[24:28], sampleRate)
	binary.LittleEndian.PutUint32(out[28:32], byteRate)
	binary.LittleEndian.PutUint16(out[32:34], blockAlign)
	binary.LittleEndian.PutUint16(out[34:36], bitsPerSample)
	copy(out[36:40], "data")
	binary.LittleEndian.PutUint32(out[40:44], dataSizeU32)
	copy(out[44+prePad:44+prePad+len(pcmData)], pcmData)
	return out
}

func aiFFmpegPath() (string, error) {
	if found, err := exec.LookPath("ffmpeg"); err == nil {
		return found, nil
	}
	for _, candidate := range aiFFmpegFallbackPaths {
		if info, err := os.Stat(candidate); err == nil && !info.IsDir() {
			return candidate, nil
		}
	}
	return "", errors.New("this voice message format needs ffmpeg to transcribe; install it with 'brew install ffmpeg'")
}

func aiConvertAudioToWAV(ctx context.Context, audio []byte) ([]byte, error) {
	ffmpeg, err := aiFFmpegPath()
	if err != nil {
		return nil, err
	}
	workDir, err := os.MkdirTemp("", "gomuks-transcription-*")
	if err != nil {
		return nil, fmt.Errorf("create transcription workspace: %w", err)
	}
	defer os.RemoveAll(workDir)
	// ffmpeg reads MP4-family files more reliably from a seekable file than from a pipe.
	inputPath := filepath.Join(workDir, "input")
	outputPath := filepath.Join(workDir, "output.wav")
	if err := os.WriteFile(inputPath, audio, 0o600); err != nil {
		return nil, fmt.Errorf("write audio for conversion: %w", err)
	}
	ctx, cancel := context.WithTimeout(ctx, aiTranscodeTimeout)
	defer cancel()
	var stderr bytes.Buffer
	command := exec.CommandContext(ctx, ffmpeg, "-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-i", inputPath, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", outputPath)
	hideChildConsole(command)
	command.Stderr = &stderr
	if err := command.Run(); err != nil {
		detail := strings.TrimSpace(stderr.String())
		if detail == "" {
			detail = err.Error()
		}
		return nil, fmt.Errorf("convert voice message for transcription: %s", detail)
	}
	converted, err := os.ReadFile(outputPath)
	if err != nil {
		return nil, fmt.Errorf("read converted voice message: %w", err)
	}
	return converted, nil
}

// aiCompletionTimeoutFor gives large prompts more time. A local model reads the whole prompt before its first token.
// Each KiB of prompt text adds one second to aiCompletionTimeout, up to aiMaxCompletionTimeout.
func aiCompletionTimeoutFor(messages []AIMessage) time.Duration {
	promptBytes := 0
	for _, message := range messages {
		promptBytes += len(message.Content)
		for _, image := range message.Images {
			promptBytes += len(image.Data)
		}
	}
	extra := time.Duration(promptBytes/1024) * time.Second
	return min(aiCompletionTimeout+extra, aiMaxCompletionTimeout)
}

// AIComplete sends chat messages to the configured AI provider and returns the reply text.
// Each reply delta is emitted as an ai:stream event while the model writes, so the panel shows text early.
// A streamed reply fails only after aiCompletionTimeout without any output, so a long reply is never cut off mid-write.
// The temperature argument is kept for the frontend binding; every request uses the fixed sampling values.
func (s *AppService) AIComplete(messages []AIMessage, requestID string, temperature float64, maxTokens int) (string, error) {
	preferences := s.preferenceValues()
	route, err := aiFeatureRoute(preferences)
	if err != nil {
		return "", err
	}
	route = s.trackAIRoute(route)
	thinkingLevel := stringPreference(preferences, aiThinkingLevelPreference, aiThinkingLevelDefault)
	options := aiCompletionOptions{MaxTokens: maxTokens, ChatTemplateKwargs: aiThinkingOptions(thinkingLevel)}
	ctx, release := s.aiRuns.begin(s.aiContext(), requestID)
	defer release()
	if requestID == "" || s.emitAIStream == nil {
		callCtx, cancel := context.WithTimeout(ctx, aiCompletionTimeoutFor(messages))
		defer cancel()
		return route.complete(callCtx, messages, options, nil)
	}
	return aiStreamedComplete(ctx, route, messages, options, aiCompletionTimeout, func(text string) {
		s.emitAIStream(AIStreamEvent{RequestID: requestID, Text: text})
	})
}

// errAIStreamIdle reports a streamed reply that sent nothing for the whole idle window.
var errAIStreamIdle = errors.New("AI endpoint stopped sending text")

// aiStreamedComplete runs a streamed request that is cancelled only after idle time without any bytes from the endpoint.
func aiStreamedComplete(ctx context.Context, route aiRoute, messages []AIMessage, options aiCompletionOptions, idle time.Duration, onChunk func(string)) (string, error) {
	ctx, touch, stop := aiStreamIdleContext(ctx, idle)
	defer stop()
	options.OnActivity = touch
	reply, err := route.complete(ctx, messages, options, onChunk)
	if err != nil && errors.Is(context.Cause(ctx), errAIStreamIdle) {
		return reply, fmt.Errorf("%w for %s", errAIStreamIdle, idle)
	}
	return reply, err
}

// aiStreamIdleContext cancels the returned context with errAIStreamIdle once idle time passes without a call to touch.
// stop releases the timer and cancels the context.
func aiStreamIdleContext(parent context.Context, idle time.Duration) (context.Context, func(), func()) {
	ctx, cancel := context.WithCancelCause(parent)
	timer := time.AfterFunc(idle, func() { cancel(errAIStreamIdle) })
	touch := func() { timer.Reset(idle) }
	stop := func() {
		timer.Stop()
		cancel(nil)
	}
	return ctx, touch, stop
}

// AICancel stops a running AI request.
func (s *AppService) AICancel(requestID string) bool {
	return s.aiRuns.cancel(requestID)
}

// AITranscribeMedia transcribes cached Matrix audio with the local loopback AI endpoint. Audio never leaves this computer.
// language is the chat's ISO 639-1 code. An empty or unknown code leaves the language to the model.
func (s *AppService) AITranscribeMedia(mxcURI, filename, contentType, language string) (string, error) {
	preferences := s.preferenceValues()
	route, err := aiLocalRoute(preferences)
	if err != nil {
		return "", err
	}
	transcriptionModel, _ := preferences["ai.transcription_model"].(string)
	if transcriptionModel == "" {
		transcriptionModel = route.model
	}
	client, err := s.requireClient()
	if err != nil {
		return "", err
	}
	audio, err := client.CachedMediaBytes(s.aiContext(), mxcURI)
	if err != nil {
		return "", fmt.Errorf("load audio from Matrix: %w", err)
	}
	audio, filename, contentType, err = aiPrepareTranscriptionAudio(s.aiContext(), audio, filename, contentType)
	if err != nil {
		return "", err
	}
	languageName := aiTranscriptionLanguageName(preferences, language)
	languageCode := aiTranscriptionLanguageCode(preferences, language)
	prompt := aiTranscriptionPrompt(languageName)
	return aiAudioTranscription(s.aiContext(), route.client, route.endpoint, transcriptionModel, prompt, languageCode, filename, contentType, audio)
}

// aiTranscriptionLanguageName returns the name of a chat language from the built-in or custom catalog, or an empty string.
func aiTranscriptionLanguageName(preferences map[string]any, code string) string {
	code = strings.TrimSpace(code)
	if code == "" {
		return ""
	}
	return sharedpreferences.LanguageLookupFromPreferences(preferences)[code]
}

// aiTranscriptionLanguageCode returns the ISO 639-1 base language code for a supported built-in or custom language, or an empty string.
func aiTranscriptionLanguageCode(preferences map[string]any, code string) string {
	code = strings.TrimSpace(code)
	if code == "" || aiTranscriptionLanguageName(preferences, code) == "" {
		return ""
	}
	base, _, _ := strings.Cut(strings.ToLower(code), "-")
	if len(base) != 2 {
		return ""
	}
	return base
}

// aiTranscriptionPrompt asks for a word-for-word transcript and hints the chat language.
// Keep the wording concise because llama-server appends "(language: <code>)" when language is set.
func aiTranscriptionPrompt(languageName string) string {
	if languageName == "" {
		return ""
	}
	return "Transcribe this audio word for word. Most likely language: " + languageName + ". Output only the transcript."
}

// TestAIEndpoint checks the local AI endpoint is up and the model is loaded.
func (s *AppService) TestAIEndpoint() error {
	preferences := s.preferenceValues()
	route, err := aiLocalRoute(preferences)
	if err != nil {
		return err
	}
	err = aiHealthCheck(s.aiContext(), route.client, route.endpoint)
	s.recordAIHealthOutcome(route.provider, route.endpoint, err)
	return err
}
