package desktop

import (
	"net/http/httptest"
	"testing"
)

// testLocalAIRoute targets an httptest server through the loopback client that local AI settings use.
func testLocalAIRoute(server *httptest.Server, model string) aiRoute {
	return aiRoute{client: aiLocalHTTPClient, provider: AIProviderOpenAICompatible, endpoint: server.URL, model: model}
}

func TestAILocalRouteRejectsRemoteEndpoint(t *testing.T) {
	prefs := map[string]any{"ai.endpoint": "https://example.org", "ai.model": "local.gguf"}
	if _, err := aiLocalRoute(prefs); err == nil {
		t.Fatal("aiLocalRoute() accepted a remote endpoint")
	}
}
