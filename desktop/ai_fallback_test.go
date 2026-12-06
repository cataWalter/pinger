package desktop

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/zalando/go-keyring"
)

func TestIsAIFailoverError(t *testing.T) {
	tests := []struct {
		name string
		err  error
		want bool
	}{
		{"nil", nil, false},
		{"canceled", fmt.Errorf("wrapped: %w", context.Canceled), false},
		{"empty response", errAIEmptyResponse, false},
		{"stopped run", errAIRunStopped, false},
		{"cooldown", errAIRouteCooldown, true},
		{"wrapped cooldown", fmt.Errorf("%w: cooling down", errAIRouteCooldown), true},
		{"deadline exceeded", context.DeadlineExceeded, true},
		{"status unauthorized", &aiHTTPStatusError{statusCode: http.StatusUnauthorized}, true},
		{"status payment required", &aiHTTPStatusError{statusCode: http.StatusPaymentRequired}, true},
		{"status forbidden", &aiHTTPStatusError{statusCode: http.StatusForbidden}, true},
		{"status rate limited", &aiHTTPStatusError{statusCode: http.StatusTooManyRequests}, true},
		{"status server error", &aiHTTPStatusError{statusCode: http.StatusInternalServerError}, true},
		{"status not found", &aiHTTPStatusError{statusCode: http.StatusNotFound}, false},
		{"status bad request", &aiHTTPStatusError{statusCode: http.StatusBadRequest}, false},
		{"generic error", errors.New("something odd"), true},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := isAIFailoverError(test.err); got != test.want {
				t.Fatalf("isAIFailoverError(%v) = %t, want %t", test.err, got, test.want)
			}
		})
	}
}

func serializeFallbackServicesForTest(t *testing.T, services []aiOnlineFallbackService) string {
	t.Helper()
	data, err := json.Marshal(services)
	if err != nil {
		t.Fatalf("json.Marshal() error = %v", err)
	}
	return string(data)
}

func TestAIOneFallbackServicesSetting(t *testing.T) {
	prefs := map[string]any{aiOnlineFallbackServicesPreference: ""}
	services, err := aiOnlineFallbackServicesSetting(prefs, aiOnlineDefaultEndpoint)
	if err != nil || services != nil {
		t.Fatalf("aiOnlineFallbackServicesSetting(empty) = %+v, %v; want nil, nil", services, err)
	}

	prefs = map[string]any{aiOnlineFallbackServicesPreference: "not json"}
	if _, err = aiOnlineFallbackServicesSetting(prefs, aiOnlineDefaultEndpoint); err == nil {
		t.Fatal("aiOnlineFallbackServicesSetting() accepted invalid JSON")
	}

	prefs = map[string]any{aiOnlineFallbackServicesPreference: `[{"endpoint":"http://insecure.example/v1","model":"m","consent":true}]`}
	if _, err = aiOnlineFallbackServicesSetting(prefs, aiOnlineDefaultEndpoint); err == nil {
		t.Fatal("aiOnlineFallbackServicesSetting() accepted a non-HTTPS endpoint")
	}

	// More than five raw entries are rejected outright.
	tooMany := make([]aiOnlineFallbackService, 0, aiOnlineMaxFallbackServices+1)
	for i := 0; i <= aiOnlineMaxFallbackServices; i++ {
		tooMany = append(tooMany, aiOnlineFallbackService{Endpoint: fmt.Sprintf("https://s%d.example/v1", i), Model: "m", Consent: true})
	}
	prefs = map[string]any{aiOnlineFallbackServicesPreference: serializeFallbackServicesForTest(t, tooMany)}
	if _, err = aiOnlineFallbackServicesSetting(prefs, aiOnlineDefaultEndpoint); err == nil {
		t.Fatal("aiOnlineFallbackServicesSetting() accepted more than the cap")
	}

	// The primary endpoint and duplicates are dropped.
	list := []aiOnlineFallbackService{
		{Endpoint: aiOnlineDefaultEndpoint, Model: "primary-copy", Consent: true},
		{Endpoint: aiGroqDefaultEndpoint, Model: "groq", Consent: true},
		{Endpoint: aiGroqDefaultEndpoint, Model: "groq-again", Consent: true},
		{Endpoint: aiClineDefaultEndpoint, Model: "cline", Consent: true},
		{Endpoint: "https://a.example/v1", Model: "a", Consent: true},
	}
	prefs = map[string]any{aiOnlineFallbackServicesPreference: serializeFallbackServicesForTest(t, list)}
	services, err = aiOnlineFallbackServicesSetting(prefs, aiOnlineDefaultEndpoint)
	if err != nil {
		t.Fatalf("aiOnlineFallbackServicesSetting() error = %v", err)
	}
	if len(services) != 3 {
		t.Fatalf("aiOnlineFallbackServicesSetting() kept %+v; want primary and duplicates dropped", services)
	}
	for _, service := range services {
		if service.Endpoint == aiOnlineDefaultEndpoint || service.Endpoint == aiGroqDefaultEndpoint && service.Model != "groq" {
			t.Fatalf("aiOnlineFallbackServicesSetting() = %+v; want primary and duplicates dropped", services)
		}
	}
}

func TestAIOneFallbackRoutesSkipsUnconsentedAndKeyless(t *testing.T) {
	keyring.MockInit()
	prefs := map[string]any{
		aiOnlineFallbackServicesPreference: serializeFallbackServicesForTest(t, []aiOnlineFallbackService{
			{Endpoint: aiGroqDefaultEndpoint, Model: "groq-model", Consent: false},
			{Endpoint: aiClineDefaultEndpoint, Model: "", Consent: true},
			{Endpoint: "https://keyless.example/v1", Model: "m", Consent: true},
		}),
	}
	primary := aiRoute{endpoint: aiOnlineDefaultEndpoint}
	if routes := aiOnlineFallbackRoutes(prefs, primary); len(routes) != 0 {
		t.Fatalf("aiOnlineFallbackRoutes() = %+v; want no backups without consent or a saved key", routes)
	}
	if err := keyring.Set(aiOnlineKeychainService, aiOnlineKeyAccount(aiClineHost), "sk_test"); err != nil {
		t.Fatalf("keyring.Set() error = %v", err)
	}
	routes := aiOnlineFallbackRoutes(prefs, primary)
	if len(routes) != 1 {
		t.Fatalf("aiOnlineFallbackRoutes() = %+v; want only Cline to join once its key is saved", routes)
	}
	if routes[0].model != aiClineDefaultModel || routes[0].endpoint != aiClineDefaultEndpoint {
		t.Fatalf("aiOnlineFallbackRoutes()[0] = %+v, want model %q and endpoint %q", routes[0], aiClineDefaultModel, aiClineDefaultEndpoint)
	}
	if err := keyring.Set(aiOnlineKeychainService, aiOnlineKeyAccount("keyless.example"), "k"); err != nil {
		t.Fatalf("keyring.Set() error = %v", err)
	}
	routes = aiOnlineFallbackRoutes(prefs, primary)
	if len(routes) != 2 || routes[1].model != "m" {
		t.Fatalf("aiOnlineFallbackRoutes() = %+v; want the custom service to join with its saved model", routes)
	}
}

// failoverTestServer answers one request: status 0 sends a plain 200 completion, non-zero sends that status.
func failoverTestServer(t *testing.T, requests *int, status int) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		*requests++
		if status != 0 {
			w.WriteHeader(status)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"backup ok"}}]}`))
	}))
}

func failoverTestRoute(server *httptest.Server) aiRoute {
	return aiRoute{client: &http.Client{}, provider: AIProviderOpenAICompatible, endpoint: server.URL, model: "test-model"}
}

func TestAIRouteCompleteFailsOverToBackup(t *testing.T) {
	var primaryHits, backupHits int
	primaryServer := failoverTestServer(t, &primaryHits, http.StatusInternalServerError)
	defer primaryServer.Close()
	backupServer := failoverTestServer(t, &backupHits, 0)
	defer backupServer.Close()

	primary := failoverTestRoute(primaryServer)
	primary.fallbacks = []aiRoute{failoverTestRoute(backupServer)}
	messages := []AIMessage{{Role: "user", Content: "hi"}}
	result, err := primary.complete(context.Background(), messages, aiCompletionOptions{}, nil)
	if err != nil {
		t.Fatalf("complete() error = %v", err)
	}
	if result != "backup ok" {
		t.Fatalf("complete() = %q, want %q", result, "backup ok")
	}
	if primaryHits != 1 || backupHits != 1 {
		t.Fatalf("requests = primary %d, backup %d; want 1 and 1", primaryHits, backupHits)
	}
}

func TestAIRouteCompleteDoesNotRetryNonFailoverErrors(t *testing.T) {
	var primaryHits, backupHits int
	primaryServer := failoverTestServer(t, &primaryHits, http.StatusNotFound)
	defer primaryServer.Close()
	backupServer := failoverTestServer(t, &backupHits, 0)
	defer backupServer.Close()

	primary := failoverTestRoute(primaryServer)
	primary.fallbacks = []aiRoute{failoverTestRoute(backupServer)}
	messages := []AIMessage{{Role: "user", Content: "hi"}}
	if _, err := primary.complete(context.Background(), messages, aiCompletionOptions{}, nil); err == nil {
		t.Fatal("complete() succeeded on a 404")
	}
	if backupHits != 0 {
		t.Fatalf("backup received %d requests for a non-failover error; want 0", backupHits)
	}
}

func TestAIRouteCompleteDoesNotRetryCanceledRequests(t *testing.T) {
	var primaryHits, backupHits int
	primaryServer := failoverTestServer(t, &primaryHits, http.StatusInternalServerError)
	defer primaryServer.Close()
	backupServer := failoverTestServer(t, &backupHits, 0)
	defer backupServer.Close()

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	primary := failoverTestRoute(primaryServer)
	primary.fallbacks = []aiRoute{failoverTestRoute(backupServer)}
	messages := []AIMessage{{Role: "user", Content: "hi"}}
	if _, err := primary.complete(ctx, messages, aiCompletionOptions{}, nil); err == nil {
		t.Fatal("complete() succeeded with a canceled context")
	}
	if backupHits != 0 {
		t.Fatalf("backup received %d requests after cancellation; want 0", backupHits)
	}
}

func TestAIRouteOnlineRouteAttachesFallbacks(t *testing.T) {
	keyring.MockInit()
	if err := keyring.Set(aiOnlineKeychainService, aiOnlineKeyAccount(aiOpenRouterHost), "primary-key"); err != nil {
		t.Fatalf("keyring.Set(primary) error = %v", err)
	}
	if err := keyring.Set(aiOnlineKeychainService, aiOnlineKeyAccount(aiGroqHost), "groq-key"); err != nil {
		t.Fatalf("keyring.Set(groq) error = %v", err)
	}
	prefs := testOnlinePreferences()
	prefs[aiOnlineFallbackServicesPreference] = serializeFallbackServicesForTest(t, []aiOnlineFallbackService{
		{Endpoint: aiGroqDefaultEndpoint, Model: "llama-3.3-70b-versatile", Consent: true},
	})
	route, err := aiOnlineRoute(prefs)
	if err != nil {
		t.Fatalf("aiOnlineRoute() error = %v", err)
	}
	if len(route.fallbacks) != 1 || route.fallbacks[0].endpoint != aiGroqDefaultEndpoint {
		t.Fatalf("aiOnlineRoute().fallbacks = %+v; want one Groq backup", route.fallbacks)
	}
}

func serializeLocalFallbackForTest(t *testing.T, entries []aiLocalFallbackEndpoint) string {
	t.Helper()
	data, err := json.Marshal(entries)
	if err != nil {
		t.Fatalf("json.Marshal() error = %v", err)
	}
	return string(data)
}

func TestAILocalFallbackRoutesDropsPrimaryDuplicatesAndInvalid(t *testing.T) {
	primary := aiRoute{endpoint: "http://127.0.0.1:8080", model: "primary-model"}
	prefs := map[string]any{aiLocalFallbackEndpointsPreference: serializeLocalFallbackForTest(t, []aiLocalFallbackEndpoint{
		{Endpoint: "http://localhost:8080", Model: "primary-copy"},
		{Endpoint: "https://remote.example/v1", Model: "remote"},
		{Endpoint: "http://127.0.0.1:9090", Model: ""},
		{Endpoint: "http://127.0.0.1:9090", Model: "duplicate"},
		{Endpoint: "http://[::1]:9092", Model: "ipv6"},
	})}
	routes := aiLocalFallbackRoutes(prefs, primary)
	if len(routes) != 2 {
		t.Fatalf("aiLocalFallbackRoutes() = %+v; want 2 valid backups", routes)
	}
	if routes[0].endpoint != "http://127.0.0.1:9090" || routes[0].model != "primary-model" {
		t.Fatalf("aiLocalFallbackRoutes()[0] = %+v; want the empty model to reuse the primary model", routes[0])
	}
	if routes[1].endpoint != "http://[::1]:9092" || routes[1].model != "ipv6" {
		t.Fatalf("aiLocalFallbackRoutes()[1] = %+v; want the IPv6 loopback backup", routes[1])
	}
	for _, route := range routes {
		if route.provider != AIProviderOpenAICompatible {
			t.Fatalf("aiLocalFallbackRoutes() provider = %q; want %q", route.provider, AIProviderOpenAICompatible)
		}
	}
}

func TestAILocalFallbackRoutesRejectsOverCapAndInvalidJSON(t *testing.T) {
	primary := aiRoute{endpoint: "http://127.0.0.1:8080"}
	tooMany := make([]aiLocalFallbackEndpoint, 0, aiLocalMaxFallbackEndpoints+1)
	for i := 0; i <= aiLocalMaxFallbackEndpoints; i++ {
		tooMany = append(tooMany, aiLocalFallbackEndpoint{Endpoint: fmt.Sprintf("http://127.0.0.1:%d", 9000+i)})
	}
	if routes := aiLocalFallbackRoutes(map[string]any{aiLocalFallbackEndpointsPreference: serializeLocalFallbackForTest(t, tooMany)}, primary); routes != nil {
		t.Fatalf("aiLocalFallbackRoutes() = %+v; want nothing when over the cap", routes)
	}
	if routes := aiLocalFallbackRoutes(map[string]any{aiLocalFallbackEndpointsPreference: "not json"}, primary); routes != nil {
		t.Fatalf("aiLocalFallbackRoutes() = %+v; want nothing for invalid JSON", routes)
	}
}

func TestAILocalRouteFailsOverToLocalBackup(t *testing.T) {
	var primaryHits, backupHits int
	primaryServer := failoverTestServer(t, &primaryHits, http.StatusInternalServerError)
	defer primaryServer.Close()
	backupServer := failoverTestServer(t, &backupHits, 0)
	defer backupServer.Close()

	prefs := map[string]any{
		"ai.endpoint": primaryServer.URL,
		"ai.model":    "local-model",
		aiLocalFallbackEndpointsPreference: serializeLocalFallbackForTest(t, []aiLocalFallbackEndpoint{
			{Endpoint: backupServer.URL, Model: ""},
		}),
	}
	route, err := aiLocalRoute(prefs)
	if err != nil {
		t.Fatalf("aiLocalRoute() error = %v", err)
	}
	if len(route.fallbacks) != 1 {
		t.Fatalf("aiLocalRoute().fallbacks = %+v; want one local backup", route.fallbacks)
	}
	result, err := route.complete(context.Background(), []AIMessage{{Role: "user", Content: "hi"}}, aiCompletionOptions{}, nil)
	if err != nil {
		t.Fatalf("complete() error = %v", err)
	}
	if result != "backup ok" {
		t.Fatalf("complete() = %q, want %q", result, "backup ok")
	}
	if primaryHits != 1 || backupHits != 1 {
		t.Fatalf("requests = primary %d, backup %d; want 1 and 1", primaryHits, backupHits)
	}
}

func TestTrackAIRouteTracksFallbacks(t *testing.T) {
	s := &AppService{}
	route := s.trackAIRoute(aiRoute{endpoint: "http://127.0.0.1:8080", fallbacks: []aiRoute{{endpoint: "http://127.0.0.1:9090"}}})
	if route.health != &s.aiHealth {
		t.Fatal("trackAIRoute() did not attach health to the primary route")
	}
	if route.fallbacks[0].health != &s.aiHealth {
		t.Fatal("trackAIRoute() did not attach health tracking to the backup route")
	}
}

func TestLocalAIEndpointHealthReportsInputOrder(t *testing.T) {
	s := &AppService{}
	statuses := s.LocalAIEndpointHealth([]string{"http://localhost:8080", "https://remote.example/v1"})
	if len(statuses) != 2 {
		t.Fatalf("LocalAIEndpointHealth() returned %d entries; want 2", len(statuses))
	}
	if statuses[0].Status != "unknown" || statuses[0].Endpoint != "http://127.0.0.1:8080" {
		t.Fatalf("LocalAIEndpointHealth()[0] = %+v; want unknown for the normalized endpoint", statuses[0])
	}
	if statuses[1].Status != "invalid" {
		t.Fatalf("LocalAIEndpointHealth()[1] = %+v; want invalid for a remote endpoint", statuses[1])
	}

	now := time.Now()
	s.aiHealth.recordFailure(AIProviderOpenAICompatible, "http://127.0.0.1:8080", errors.New("connection refused"), now)
	s.aiHealth.recordFailure(AIProviderOpenAICompatible, "http://127.0.0.1:8080", errors.New("connection refused"), now)
	if got := s.LocalAIEndpointHealth([]string{"http://localhost:8080"})[0]; got.Status != "cooldown" || got.FailureCount != 2 {
		t.Fatalf("LocalAIEndpointHealth() after two failures = %+v; want cooldown with 2 failures", got)
	}
}
