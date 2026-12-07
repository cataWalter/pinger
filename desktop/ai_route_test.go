package desktop

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"

	"github.com/zalando/go-keyring"
)

// testLocalAIRoute targets an httptest server through the loopback client that local AI settings use.
func testLocalAIRoute(server *httptest.Server, model string) aiRoute {
	return aiRoute{client: aiLocalHTTPClient, provider: AIProviderOpenAICompatible, endpoint: server.URL, model: model}
}

func testOnlinePreferences() map[string]any {
	return map[string]any{
		aiProviderPreference:       aiProviderOnline,
		aiOnlineEndpointPreference: aiOnlineDefaultEndpoint,
		aiOnlineModelPreference:    "openai/gpt-4o-mini",
		aiOnlineConsentPreference:  aiOnlineDefaultEndpoint,
	}
}

func TestAILocalRouteRejectsRemoteEndpoint(t *testing.T) {
	prefs := map[string]any{"ai.endpoint": "https://example.org", "ai.model": "local.gguf"}
	if _, err := aiLocalRoute(prefs); err == nil {
		t.Fatal("aiLocalRoute() accepted a remote endpoint")
	}
}

func TestOnlineAIRouteNeedsConsentModelAndKey(t *testing.T) {
	keyring.MockInit()

	prefs := testOnlinePreferences()
	delete(prefs, aiOnlineConsentPreference)
	if _, err := aiOnlineRoute(prefs); err == nil {
		t.Fatal("aiOnlineRoute() ran without consent")
	}

	// Custom non-OpenRouter endpoints still require an explicit model.
	customPrefs := map[string]any{
		aiProviderPreference:       aiProviderOnline,
		aiOnlineEndpointPreference: "https://example.com/v1",
		aiOnlineConsentPreference:  "https://example.com/v1",
	}
	if _, err := aiOnlineRoute(customPrefs); err == nil {
		t.Fatal("aiOnlineRoute() ran without a model on a custom endpoint")
	}

	prefs = testOnlinePreferences()
	if _, err := aiOnlineRoute(prefs); err == nil {
		t.Fatal("aiOnlineRoute() ran without an API key")
	}

	if err := keyring.Set(aiOnlineKeychainService, aiOnlineKeyAccount("openrouter.ai"), "test-key"); err != nil {
		t.Fatalf("keyring.Set() error = %v", err)
	}
	route, err := aiOnlineRoute(prefs)
	if err != nil {
		t.Fatalf("aiOnlineRoute() error = %v", err)
	}
	if route.provider != AIProviderOnline || route.endpoint != aiOnlineDefaultEndpoint || route.model != "openai/gpt-4o-mini" {
		t.Fatalf("aiOnlineRoute() = %+v", route)
	}

	// OpenRouter defaults to openrouter/auto when no model is set, so only a token is required.
	autoPrefs := map[string]any{
		aiProviderPreference:      aiProviderOnline,
		aiOnlineConsentPreference: aiOnlineDefaultEndpoint,
	}
	autoRoute, err := aiOnlineRoute(autoPrefs)
	if err != nil {
		t.Fatalf("aiOnlineRoute(openrouter default) error = %v", err)
	}
	if autoRoute.model != aiOpenRouterDefaultModel || autoRoute.endpoint != aiOnlineDefaultEndpoint {
		t.Fatalf("aiOnlineRoute(openrouter default) = %+v, want model %q", autoRoute, aiOpenRouterDefaultModel)
	}

	// Groq defaults to llama-3.3-70b-versatile when no model is set.
	if err := keyring.Set(aiOnlineKeychainService, aiOnlineKeyAccount(aiGroqHost), "gsk_test"); err != nil {
		t.Fatalf("keyring.Set(groq) error = %v", err)
	}
	groqPrefs := map[string]any{
		aiProviderPreference:       aiProviderOnline,
		aiOnlineEndpointPreference: aiGroqDefaultEndpoint,
		aiOnlineConsentPreference:  aiGroqDefaultEndpoint,
	}
	groqRoute, err := aiOnlineRoute(groqPrefs)
	if err != nil {
		t.Fatalf("aiOnlineRoute(groq default) error = %v", err)
	}
	if groqRoute.model != aiGroqDefaultModel || groqRoute.endpoint != aiGroqDefaultEndpoint {
		t.Fatalf("aiOnlineRoute(groq default) = %+v, want endpoint %q and model %q", groqRoute, aiGroqDefaultEndpoint, aiGroqDefaultModel)
	}

	// Cline defaults to openrouter/auto when no model is set.
	if err := keyring.Set(aiOnlineKeychainService, aiOnlineKeyAccount(aiClineHost), "sk_test"); err != nil {
		t.Fatalf("keyring.Set(cline) error = %v", err)
	}
	clinePrefs := map[string]any{
		aiProviderPreference:       aiProviderOnline,
		aiOnlineEndpointPreference: aiClineDefaultEndpoint,
		aiOnlineConsentPreference:  aiClineDefaultEndpoint,
	}
	clineRoute, err := aiOnlineRoute(clinePrefs)
	if err != nil {
		t.Fatalf("aiOnlineRoute(cline default) error = %v", err)
	}
	if clineRoute.model != aiClineDefaultModel || clineRoute.endpoint != aiClineDefaultEndpoint {
		t.Fatalf("aiOnlineRoute(cline default) = %+v, want endpoint %q and model %q", clineRoute, aiClineDefaultEndpoint, aiClineDefaultModel)
	}
}

func TestDecodeAICompletionUnwrapsClineDataEnvelopeAndStringErrors(t *testing.T) {
	got, err := decodeAICompletion(AIProviderOnline, true, []byte(`{"data":{"choices":[{"message":{"content":"OK"}}]},"success":true}`))
	if err != nil || got != "OK" {
		t.Fatalf("decodeAICompletion(cline envelope) = %q, %v; want OK", got, err)
	}
	if _, err := decodeAICompletion(AIProviderOnline, true, []byte(`{"error":"missing model field in request","success":false}`)); err == nil || !strings.Contains(err.Error(), "missing model field") {
		t.Fatalf("decodeAICompletion(string error) = %v, want missing model field error", err)
	}
}

func TestChangingOnlineEndpointRevokesConsent(t *testing.T) {
	prefs := testOnlinePreferences()
	prefs[aiOnlineEndpointPreference] = "https://example.com/v1"
	endpoint, _, err := aiOnlineEndpointSetting(prefs)
	if err != nil {
		t.Fatalf("aiOnlineEndpointSetting() error = %v", err)
	}
	if aiOnlineConsented(prefs, endpoint) {
		t.Fatal("consent for OpenRouter carried over to a different endpoint")
	}
}

func TestOnlineChatRouteNeverFallsBackToLocal(t *testing.T) {
	keyring.MockInit()

	prefs := testOnlinePreferences()
	delete(prefs, aiOnlineConsentPreference)
	prefs["ai.endpoint"] = "http://127.0.0.1:8080"
	prefs["ai.model"] = "local.gguf"
	if _, err := aiChatRoute(prefs); err == nil {
		t.Fatal("online chat route fell back to local AI without consent")
	}
}

func TestBackgroundChatLanguageStaysLocalWhenOnlineIsReady(t *testing.T) {
	keyring.MockInit()
	if err := keyring.Set(aiOnlineKeychainService, aiOnlineKeyAccount("openrouter.ai"), "test-key"); err != nil {
		t.Fatalf("keyring.Set() error = %v", err)
	}

	prefs := testOnlinePreferences()
	prefs["ai.endpoint"] = "http://127.0.0.1:8080"
	prefs["ai.model"] = "local.gguf"
	if _, err := aiOnlineRoute(prefs); err != nil {
		t.Fatalf("aiOnlineRoute() error = %v, want the online route to be ready", err)
	}
	route, err := chatLanguageRoute(prefs)
	if err != nil {
		t.Fatalf("chatLanguageRoute() error = %v", err)
	}
	if route.provider == AIProviderOnline || route.endpoint != "http://127.0.0.1:8080" {
		t.Fatalf("chatLanguageRoute() = %+v, want the local endpoint", route)
	}
}

func TestOnlineAITransportSendsKeyOnlyOverHTTPSToItsHost(t *testing.T) {
	var authorization string
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		authorization = r.Header.Get("Authorization")
		w.WriteHeader(http.StatusOK)
	}))
	defer server.Close()

	parsed, err := url.Parse(server.URL)
	if err != nil {
		t.Fatalf("parse test server URL: %v", err)
	}
	client := &http.Client{Transport: &onlineAITransport{host: strings.ToLower(parsed.Host), key: "test-key", base: server.Client().Transport}}

	response, err := client.Get(server.URL + "/chat/completions")
	if err != nil {
		t.Fatalf("GET over HTTPS to the configured host error = %v", err)
	}
	if err := response.Body.Close(); err != nil {
		t.Fatalf("close response body: %v", err)
	}
	if authorization != "Bearer test-key" {
		t.Fatalf("Authorization = %q, want the bearer key", authorization)
	}

	for _, target := range []string{"http://" + parsed.Host + "/chat/completions", "https://example.org/chat/completions"} {
		if response, err := client.Get(target); err == nil {
			_ = response.Body.Close()
			t.Fatalf("online transport sent a request to %s", target)
		}
	}
}

func TestOnlineAIClientUsesHTTP1(t *testing.T) {
	server := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	server.EnableHTTP2 = true
	server.StartTLS()
	defer server.Close()

	parsed, err := url.Parse(server.URL)
	if err != nil {
		t.Fatalf("parse test server URL: %v", err)
	}
	serverTransport := server.Client().Transport.(*http.Transport)
	baseTransport := aiOnlineBaseTransport.(*http.Transport).Clone()
	baseTransport.TLSClientConfig.RootCAs = serverTransport.TLSClientConfig.RootCAs
	client := onlineAIClient(strings.ToLower(parsed.Host), "test-key")
	client.Transport.(*onlineAITransport).base = baseTransport
	response, err := client.Get(server.URL)
	if err != nil {
		t.Fatalf("GET using online AI client: %v", err)
	}
	if err := response.Body.Close(); err != nil {
		t.Fatalf("close response body: %v", err)
	}
	if response.ProtoMajor != 1 {
		t.Fatalf("online AI protocol = %q, want HTTP/1.1", response.Proto)
	}
}

func TestOnlineRequestOmitsLocalOnlyOptions(t *testing.T) {
	messages := []AIMessage{{Role: "user", Content: "Hi"}}
	options := aiCompletionOptions{Chat: true, ChatTemplateKwargs: aiThinkingDisabled()}

	body, requestPath, err := encodeAICompletionRequest(AIProviderOnline, "openai/gpt-4o-mini", messages, options, false)
	if err != nil {
		t.Fatalf("encode online request: %v", err)
	}
	if requestPath != "/chat/completions" {
		t.Fatalf("online request path = %q, want /chat/completions", requestPath)
	}
	for _, field := range []string{`"top_k"`, `"top_p"`, `"chat_template_kwargs"`} {
		if strings.Contains(string(body), field) {
			t.Fatalf("online request includes local/incompatible field %s", field)
		}
	}

	body, requestPath, err = encodeAICompletionRequest(AIProviderOpenAICompatible, "local.gguf", messages, options, false)
	if err != nil {
		t.Fatalf("encode local request: %v", err)
	}
	if requestPath != "/v1/chat/completions" || !strings.Contains(string(body), `"top_k"`) || !strings.Contains(string(body), `"top_p"`) {
		t.Fatalf("local request path = %q, body = %s", requestPath, body)
	}
}

func TestOnlineRequestControlsReasoning(t *testing.T) {
	messages := []AIMessage{{Role: "user", Content: "Hi"}}
	tests := []struct {
		name    string
		options aiCompletionOptions
		want    string
	}{
		{name: "default disables reasoning", options: aiCompletionOptions{}, want: `"reasoning":{"enabled":false}`},
		{name: "thinking off disables reasoning", options: aiCompletionOptions{ChatTemplateKwargs: aiThinkingDisabled()}, want: `"reasoning":{"enabled":false}`},
		{name: "explicit level sets effort", options: aiCompletionOptions{ChatTemplateKwargs: aiThinkingOptions("high")}, want: `"reasoning":{"effort":"high"}`},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			body, _, err := encodeAICompletionRequest(AIProviderOnline, "openai/gpt-4o-mini", messages, test.options, false)
			if err != nil {
				t.Fatalf("encode online request: %v", err)
			}
			if !strings.Contains(string(body), test.want) {
				t.Fatalf("online request body = %s, want it to contain %s", body, test.want)
			}
		})
	}
}

func TestOpenRouterLiveFeatures(t *testing.T) {
	if os.Getenv("PINGER_OPENROUTER_LIVE_TEST") != "1" {
		t.Skip("set PINGER_OPENROUTER_LIVE_TEST=1 to call OpenRouter")
	}
	preferences := map[string]any{
		aiProviderPreference:            aiProviderOnline,
		aiOnlineEndpointPreference:      aiOnlineDefaultEndpoint,
		aiOnlineConsentPreference:       aiOnlineDefaultEndpoint,
		tutorLearningLanguagePreference: "en",
		tutorDefaultLanguagePreference:  "es",
	}
	route, err := aiFeatureRoute(preferences)
	if err != nil {
		t.Fatalf("create OpenRouter route: %v", err)
	}
	request, err := newLanguageTutorRequest(
		"I goed home yesterday.",
		languageTutorModeMessage,
		"en",
		"es",
		tutorLanguagesFromPreferences(preferences),
	)
	if err != nil {
		t.Fatalf("create Language Tutor request: %v", err)
	}
	analysis, err := analyzeLanguageTutor(
		context.Background(),
		route,
		aiFeatureTuningFor(preferences, aiFeatureLanguageTutor),
		request,
		func(string, bool) {},
	)
	if err != nil {
		t.Fatalf("analyze synthetic text with OpenRouter: %v", err)
	}
	if analysis.CorrectedText == "" || analysis.Translation == "" {
		t.Fatalf("OpenRouter returned incomplete Language Tutor analysis: %+v", analysis)
	}
	suggestedInput := suggestedRepliesInput{
		Transcript:          "Alex: Are we still meeting for lunch?",
		Latest:              "Alex: Are we still meeting for lunch?",
		ExplanationLanguage: "en",
		Languages:           tutorLanguagesFromPreferences(preferences),
	}
	suggestions, err := requestSuggestedReplies(
		context.Background(),
		route,
		aiFeatureTuningFor(preferences, aiFeatureSuggestedReplies),
		suggestedInput,
	)
	if err != nil {
		t.Fatalf("generate synthetic suggested replies with OpenRouter: %v", err)
	}
	if len(suggestions.Suggestions) != suggestedRepliesCount {
		t.Fatalf("OpenRouter returned %d suggested replies, want %d", len(suggestions.Suggestions), suggestedRepliesCount)
	}
	t.Logf("OpenRouter Language Tutor and suggested replies succeeded with model %s", route.model)
}

func TestOnlineCompletionRetriesWithoutResponseFormatOnBadRequest(t *testing.T) {
	attempts := 0
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		attempts++
		var payload map[string]any
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
			t.Fatalf("decode request: %v", err)
		}
		if _, hasFormat := payload["response_format"]; hasFormat {
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte(`{"error":{"message":"response_format is not supported by this model"}}`))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"{\"ok\":true}"}}]}`))
	}))
	defer server.Close()

	reply, err := aiProviderCompletion(
		context.Background(),
		server.Client(),
		AIProviderOnline,
		server.URL,
		aiOpenRouterDefaultModel,
		[]AIMessage{{Role: "user", Content: "Return JSON"}},
		aiCompletionOptions{JSONSchemaName: "test_schema", JSONSchema: json.RawMessage(`{"type":"object"}`)},
		nil,
	)
	if err != nil {
		t.Fatalf("aiProviderCompletion() error = %v", err)
	}
	if attempts != 2 || reply != `{"ok":true}` {
		t.Fatalf("attempts = %d, reply = %q; want 2 attempts and JSON reply", attempts, reply)
	}
}
