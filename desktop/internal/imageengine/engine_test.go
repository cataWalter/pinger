package imageengine

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestImageGenerationRequestEncodesSamplingOptions(t *testing.T) {
	plain, err := json.Marshal(imageGenerationRequest{Prompt: "a fox", Width: 512, Height: 512, SampleParams: Settings{}.sampleParams()})
	if err != nil {
		t.Fatalf("Marshal() error = %v", err)
	}
	if strings.Contains(string(plain), "sample_params") || strings.Contains(string(plain), "negative_prompt") {
		t.Fatalf("request without sampling options = %s, want no sample_params or negative_prompt", plain)
	}

	settings := Settings{Steps: 8, CFGScale: 1, SampleMethod: "lcm", NegativePrompt: "blurry"}
	encoded, err := json.Marshal(imageGenerationRequest{
		Prompt:         "a fox",
		NegativePrompt: settings.NegativePrompt,
		Width:          512,
		Height:         512,
		SampleParams:   settings.sampleParams(),
	})
	if err != nil {
		t.Fatalf("Marshal() error = %v", err)
	}
	want := `"negative_prompt":"blurry"`
	if !strings.Contains(string(encoded), want) {
		t.Fatalf("request = %s, want %s", encoded, want)
	}
	want = `"sample_params":{"sample_method":"lcm","sample_steps":8,"guidance":{"txt_cfg":1}}`
	if !strings.Contains(string(encoded), want) {
		t.Fatalf("request = %s, want %s", encoded, want)
	}
}
