package desktop

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"strings"

	"mychat/logging"
)

const (
	aiLocalFallbackEndpointsPreference = "ai.local.fallback_endpoints"
	aiLocalMaxFallbackEndpoints        = 5
)

// aiLocalFallbackEndpoint is one backup local server saved in ai.local.fallback_endpoints.
// An empty model reuses the primary local model name.
type aiLocalFallbackEndpoint struct {
	Endpoint string `json:"endpoint"`
	Model    string `json:"model"`
}

// errAIRouteCooldown marks a request that never left the machine because the route's health tracker
// put it in cooldown. It counts as a failover error so a backup server can answer instead.
var errAIRouteCooldown = errors.New("ai route is cooling down")

// isAIFailoverError reports whether err is an infrastructure problem that a backup server can recover from:
// network failures, timeouts, rate limits, auth and billing errors, and server errors. Cancellations, stopped runs,
// and empty responses are not failover errors — retrying them elsewhere would not help.
func isAIFailoverError(err error) bool {
	if err == nil || errors.Is(err, context.Canceled) || errors.Is(err, errAIEmptyResponse) || errors.Is(err, errAIRunStopped) {
		return false
	}
	if errors.Is(err, errAIRouteCooldown) || errors.Is(err, context.DeadlineExceeded) {
		return true
	}
	var netErr net.Error
	if errors.As(err, &netErr) {
		return true
	}
	var statusErr *aiHTTPStatusError
	if errors.As(err, &statusErr) {
		switch statusErr.statusCode {
		case http.StatusUnauthorized, http.StatusPaymentRequired, http.StatusForbidden, http.StatusTooManyRequests:
			return true
		}
		return statusErr.statusCode >= http.StatusInternalServerError
	}
	return true
}

// aiLocalFallbackEndpointsSetting decodes ai.local.fallback_endpoints. Invalid JSON and lists over the cap are errors.
func aiLocalFallbackEndpointsSetting(preferences map[string]any) ([]aiLocalFallbackEndpoint, error) {
	serialized := strings.TrimSpace(stringPreference(preferences, aiLocalFallbackEndpointsPreference, ""))
	if serialized == "" {
		return nil, nil
	}
	var entries []aiLocalFallbackEndpoint
	if err := json.Unmarshal([]byte(serialized), &entries); err != nil {
		return nil, fmt.Errorf("local AI backup servers must be a JSON list: %w", err)
	}
	if len(entries) > aiLocalMaxFallbackEndpoints {
		return nil, fmt.Errorf("local AI backup servers may contain at most %d servers", aiLocalMaxFallbackEndpoints)
	}
	return entries, nil
}

// aiLocalFallbackRoutes builds the ordered backup chain for a local route. Backups must be localhost HTTP endpoints,
// so local AI content never leaves this computer. The primary endpoint and duplicates are dropped, and invalid entries are skipped.
func aiLocalFallbackRoutes(preferences map[string]any, primary aiRoute) []aiRoute {
	entries, err := aiLocalFallbackEndpointsSetting(preferences)
	if err != nil {
		logging.For("ai").Warn().Err(err).Msg("local AI backup servers setting is invalid; ignored")
		return nil
	}
	seen := map[string]struct{}{primary.endpoint: {}}
	routes := make([]aiRoute, 0, len(entries))
	for _, entry := range entries {
		parsed, err := parseAIEndpointURL(strings.TrimSpace(entry.Endpoint))
		if err != nil {
			continue
		}
		endpoint := parsed.String()
		if _, duplicate := seen[endpoint]; duplicate {
			continue
		}
		seen[endpoint] = struct{}{}
		model := strings.TrimSpace(entry.Model)
		if model == "" {
			model = primary.model
		}
		routes = append(routes, aiRoute{client: aiLocalHTTPClient, provider: AIProviderOpenAICompatible, endpoint: endpoint, model: model})
	}
	return routes
}
