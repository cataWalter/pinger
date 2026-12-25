package desktop

import (
	"bytes"
	"context"
	"encoding/binary"
	"io"
	"net/http"
	"net/http/httptest"
	"os/exec"
	"strings"
	"testing"
)

func TestAIAudioTranscriptionSendsAudioAndReturnsTranscript(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/v1/audio/transcriptions" {
			t.Errorf("request = %s %s, want POST /v1/audio/transcriptions", r.Method, r.URL.Path)
		}
		if err := r.ParseMultipartForm(1 << 20); err != nil {
			t.Errorf("parse multipart form: %v", err)
			return
		}
		if r.FormValue("model") != "whisper-small" || r.FormValue("response_format") != "json" || r.FormValue("language") != "tr" || r.FormValue("temperature") != "0.1" {
			t.Errorf("form fields = model %q, response_format %q, language %q, temperature %q", r.FormValue("model"), r.FormValue("response_format"), r.FormValue("language"), r.FormValue("temperature"))
		}
		file, header, err := r.FormFile("file")
		if err != nil {
			t.Errorf("read audio file: %v", err)
			return
		}
		defer file.Close()
		data, err := io.ReadAll(file)
		if err != nil {
			t.Errorf("read audio bytes: %v", err)
		}
		if header.Filename != "voice-note.webm" || string(data) != "audio bytes" {
			t.Errorf("uploaded file = %q, %q", header.Filename, data)
		}
		if header.Header.Get("Content-Type") != "audio/webm" {
			t.Errorf("uploaded content type = %q", header.Header.Get("Content-Type"))
		}
		_, _ = io.WriteString(w, `{"text":"  hello from audio  "}`)
	}))
	defer server.Close()

	transcript, err := aiAudioTranscription(context.Background(), server.Client(), server.URL+"/", "whisper-small", "", "tr", "voice-note.webm", "audio/webm; codecs=opus", []byte("audio bytes"))
	if err != nil {
		t.Fatalf("aiAudioTranscription() error = %v", err)
	}
	if transcript != "hello from audio" {
		t.Fatalf("transcript = %q, want trimmed text", transcript)
	}
}

func TestAIAudioTranscriptionRejectsEmptyAudio(t *testing.T) {
	if _, err := aiAudioTranscription(context.Background(), http.DefaultClient, "http://localhost:8080", "", "", "", "audio.ogg", "audio/ogg", nil); err == nil {
		t.Fatal("aiAudioTranscription() accepted empty audio")
	}
}

func TestAIAudioTranscriptionSendsPromptAndLanguageOnlyWhenSet(t *testing.T) {
	var prompts []string
	var languages []string
	var hasPrompt []bool
	var hasLanguage []bool
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := r.ParseMultipartForm(1 << 20); err != nil {
			t.Errorf("parse multipart form: %v", err)
			return
		}
		_, ok := r.MultipartForm.Value["prompt"]
		hasPrompt = append(hasPrompt, ok)
		prompts = append(prompts, r.FormValue("prompt"))
		_, langOk := r.MultipartForm.Value["language"]
		hasLanguage = append(hasLanguage, langOk)
		languages = append(languages, r.FormValue("language"))
		_, _ = io.WriteString(w, `{"text":"ok"}`)
	}))
	defer server.Close()

	const prompt = "Transcribe this audio word for word. Most likely language: Italian. Output only the transcript."
	for _, tc := range []struct{ prompt, language string }{{}, {prompt, "it"}} {
		if _, err := aiAudioTranscription(context.Background(), server.Client(), server.URL, "", tc.prompt, tc.language, "audio.ogg", "audio/ogg", []byte("audio")); err != nil {
			t.Fatalf("aiAudioTranscription() error = %v", err)
		}
	}
	if hasPrompt[0] || hasLanguage[0] {
		t.Fatal("empty prompt or language was sent")
	}
	if !hasPrompt[1] || prompts[1] != prompt || !hasLanguage[1] || languages[1] != "it" {
		t.Fatalf("prompt = %q (present=%v), language = %q (present=%v)", prompts[1], hasPrompt[1], languages[1], hasLanguage[1])
	}
}

func TestAITranscriptionLanguageAndPrompt(t *testing.T) {
	preferences := map[string]any{"ai.custom_languages": `[{"code":"pt-BR","name":"Brazilian Portuguese"}]`}
	if got := aiTranscriptionLanguageName(preferences, "it"); got != "Italian" {
		t.Fatalf("built-in name = %q, want Italian", got)
	}
	if got := aiTranscriptionLanguageCode(preferences, "it"); got != "it" {
		t.Fatalf("built-in code = %q, want it", got)
	}
	if got := aiTranscriptionLanguageName(preferences, "pt-BR"); got != "Brazilian Portuguese" {
		t.Fatalf("custom name = %q, want Brazilian Portuguese", got)
	}
	if got := aiTranscriptionLanguageCode(preferences, "pt-BR"); got != "pt" {
		t.Fatalf("custom code = %q, want pt", got)
	}
	if got := aiTranscriptionLanguageName(preferences, "zz-unknown"); got != "" {
		t.Fatalf("unknown name = %q, want empty", got)
	}
	if got := aiTranscriptionLanguageCode(preferences, "zz-unknown"); got != "" {
		t.Fatalf("unknown code = %q, want empty", got)
	}
	if got := aiTranscriptionPrompt(""); got != "" {
		t.Fatalf("prompt without language = %q, want empty", got)
	}
	if got := aiTranscriptionPrompt("Italian"); !strings.Contains(got, "Most likely language: Italian.") {
		t.Fatalf("prompt = %q, want the probable language name", got)
	}
}

func TestAIPadShortPCMWAVPadsOnlyShortValidPCM(t *testing.T) {
	makePCMWAV := func(samples uint32) []byte {
		dataSize := samples * 2
		out := make([]byte, 44+dataSize)
		copy(out[0:4], "RIFF")
		binary.LittleEndian.PutUint32(out[4:8], 36+dataSize)
		copy(out[8:12], "WAVE")
		copy(out[12:16], "fmt ")
		binary.LittleEndian.PutUint32(out[16:20], 16)
		binary.LittleEndian.PutUint16(out[20:22], 1)
		binary.LittleEndian.PutUint16(out[22:24], 1)
		binary.LittleEndian.PutUint32(out[24:28], 16000)
		binary.LittleEndian.PutUint32(out[28:32], 32000)
		binary.LittleEndian.PutUint16(out[32:34], 2)
		binary.LittleEndian.PutUint16(out[34:36], 16)
		copy(out[36:40], "data")
		binary.LittleEndian.PutUint32(out[40:44], dataSize)
		for i := uint32(0); i < samples; i++ {
			binary.LittleEndian.PutUint16(out[44+i*2:46+i*2], 0x1234)
		}
		return out
	}

	short := makePCMWAV(8000) // 0.5 s at 16 kHz
	padded := aiPadShortPCMWAV(short)
	if len(padded) < 44+48000 {
		t.Fatalf("padded length = %d, want at least 1.5 s (%d bytes)", len(padded), 44+48000)
	}
	if !bytes.Contains(padded, short[44:]) {
		t.Fatal("padded WAV dropped original audio samples")
	}
	if padded[44] != 0 || padded[len(padded)-1] != 0 {
		t.Fatal("padded WAV is missing leading/trailing silence")
	}

	long := makePCMWAV(32000) // 2.0 s at 16 kHz
	if got := aiPadShortPCMWAV(long); !bytes.Equal(got, long) {
		t.Fatal("2.0 s WAV should not be modified")
	}
}

func TestAIAudioFormatDetection(t *testing.T) {
	if !aiIsWAV([]byte("RIFF\x24\x00\x00\x00WAVEfmt ")) || aiIsWAV([]byte("OggS\x00\x02\x00\x00WAVE")) {
		t.Fatal("aiIsWAV() misclassified WAV input")
	}
	if !aiIsMP3([]byte("ID3\x03\x00\x00\x00\x00\x00\x00")) || !aiIsMP3([]byte{0xFF, 0xFB, 0x90, 0x00}) {
		t.Fatal("aiIsMP3() rejected MP3 input")
	}
	for name, audio := range map[string][]byte{"ogg": []byte("OggS\x00\x02"), "adts aac": {0xFF, 0xF1, 0x50, 0x80}, "webm": {0x1A, 0x45, 0xDF, 0xA3}} {
		if aiIsMP3(audio) || aiIsWAV(audio) {
			t.Fatalf("%s detected as a format the endpoint already accepts", name)
		}
	}
}

func TestAIPrepareTranscriptionAudioKeepsSupportedFormats(t *testing.T) {
	cases := map[string][]byte{
		"wav":        append([]byte("RIFF\x24\x00\x00\x00WAVE"), make([]byte, 32)...),
		"mp3 tag":    append([]byte("ID3\x03\x00\x00\x00\x00\x00\x00"), make([]byte, 32)...),
		"mpeg frame": {0xFF, 0xFB, 0x90, 0x00, 0x00, 0x00},
	}
	for name, audio := range cases {
		got, filename, contentType, err := aiPrepareTranscriptionAudio(context.Background(), audio, "voice.mp3", "audio/mpeg")
		if err != nil {
			t.Fatalf("%s: aiPrepareTranscriptionAudio() error = %v", name, err)
		}
		if !bytes.Equal(got, audio) || filename != "voice.mp3" || contentType != "audio/mpeg" {
			t.Fatalf("%s: audio was changed to %q, %q, %q", name, got[:min(len(got), 4)], filename, contentType)
		}
	}
}

func TestAIPrepareTranscriptionAudioConvertsOggToWAV(t *testing.T) {
	ffmpeg, err := aiFFmpegPath()
	if err != nil {
		t.Skipf("ffmpeg not available: %v", err)
	}
	source, err := exec.Command(ffmpeg, "-hide_banner", "-nostdin", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=0.5", "-c:a", "libopus", "-f", "ogg", "pipe:1").Output()
	if err != nil || len(source) == 0 {
		t.Skipf("ffmpeg cannot create Ogg/Opus test audio: %v", err)
	}
	if aiIsWAV(source) || aiIsMP3(source) {
		t.Fatal("test source should not already be WAV or MP3")
	}

	converted, filename, contentType, err := aiPrepareTranscriptionAudio(context.Background(), source, "Voice message.ogg", "audio/ogg")
	if err != nil {
		t.Fatalf("aiPrepareTranscriptionAudio() error = %v", err)
	}
	if !aiIsWAV(converted) || filename != "Voice message.wav" || contentType != "audio/wav" {
		t.Fatalf("converted wav = %v, filename = %q, content type = %q", aiIsWAV(converted), filename, contentType)
	}
}

func TestAIChatCompletionReportsServerErrors(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusServiceUnavailable)
		_, _ = io.WriteString(w, `{"error":{"message":"Loading model"}}`)
	}))
	defer server.Close()

	_, err := aiChatCompletion(context.Background(), server.Client(), server.URL, "", []AIMessage{{Role: "user", Content: "hi"}})
	if err == nil || !strings.Contains(err.Error(), "Loading model") {
		t.Fatalf("aiChatCompletion() error = %v, want server message", err)
	}
}

func TestAIChatCompletionRejectsEmptyChoices(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, `{"choices":[]}`)
	}))
	defer server.Close()

	if _, err := aiChatCompletion(context.Background(), server.Client(), server.URL, "", []AIMessage{{Role: "user", Content: "hi"}}); err == nil {
		t.Fatal("aiChatCompletion() accepted a response without choices")
	}
}

func TestAIChatCompletionRejectsEmptyMessages(t *testing.T) {
	if _, err := aiChatCompletion(context.Background(), http.DefaultClient, "http://localhost:8080", "", nil); err == nil {
		t.Fatal("aiChatCompletion() accepted an empty message list")
	}
}

func TestAIHealthCheckReportsLoadingModel(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/health" {
			t.Errorf("path = %s, want /health", r.URL.Path)
		}
		w.WriteHeader(http.StatusServiceUnavailable)
	}))
	defer server.Close()

	err := aiHealthCheck(context.Background(), server.Client(), server.URL)
	if err == nil || !strings.Contains(err.Error(), "still loading") {
		t.Fatalf("aiHealthCheck() error = %v, want loading message", err)
	}
}

func TestAIHealthCheckAcceptsReadyServer(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, `{"status":"ok"}`)
	}))
	defer server.Close()

	if err := aiHealthCheck(context.Background(), server.Client(), server.URL); err != nil {
		t.Fatalf("aiHealthCheck() error = %v", err)
	}
}
