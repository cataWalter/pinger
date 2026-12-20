package desktop

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"mychat/logging"
)

// aiRoute is the provider, endpoint, and model one AI call uses.
// fallbacks lists backup local routes tried, in order, when this route fails with an infrastructure error.
type aiRoute struct {
	client     *http.Client
	provider   AIProvider
	endpoint   string
	model      string
	health     *aiHealthTracker
	emitStatus func(AIProviderHealthStatus)
	fallbacks  []aiRoute
}

// aiLocalRoute targets the loopback endpoint in ai.endpoint. Voice transcription, image generation, and tone checks always use it.
func aiLocalRoute(preferences map[string]any) (aiRoute, error) {
	endpoint := strings.TrimSpace(stringPreference(preferences, "ai.endpoint", ""))
	if endpoint == "" {
		return aiRoute{}, errors.New("set an AI endpoint in Settings > AI")
	}
	parsed, err := parseAIEndpointURL(endpoint)
	if err != nil {
		return aiRoute{}, errors.New("the AI endpoint must be a localhost HTTP URL in Settings > AI")
	}
	route := aiRoute{
		client:   aiLocalHTTPClient,
		provider: AIProviderOpenAICompatible,
		endpoint: parsed.String(),
		model:    strings.TrimSpace(stringPreference(preferences, "ai.model", "")),
	}
	// Backup local servers in ai.local.fallback_endpoints are tried in order when the primary server fails.
	route.fallbacks = aiLocalFallbackRoutes(preferences, route)
	return route, nil
}

// aiFeatureRoute sends text features such as suggested replies, the Language Tutor, and AIComplete to the local server.
func aiFeatureRoute(preferences map[string]any) (aiRoute, error) {
	return aiLocalRoute(preferences)
}

// aiChatRoute sends chat to the local server. It falls back to Ollama when ai.endpoint is unset.
func aiChatRoute(preferences map[string]any) (aiRoute, error) {
	provider, endpoint, model, err := aiModelConfig(preferences)
	if err != nil {
		return aiRoute{}, err
	}
	route := aiRoute{client: aiLocalHTTPClient, provider: provider, endpoint: endpoint.String(), model: model}
	route.fallbacks = aiLocalFallbackRoutes(preferences, route)
	return route, nil
}

// complete runs one request on the route, falling over to its backup servers when the primary
// fails with an infrastructure error (network, timeout, rate limit, auth, or server error) before any
// text was streamed. Cancellations and post-stream failures are reported instead of retried, because a
// partial answer is already on screen and retrying would duplicate it.
func (r aiRoute) complete(ctx context.Context, messages []AIMessage, options aiCompletionOptions, onChunk func(string)) (string, error) {
	attempts := make([]aiRoute, 0, len(r.fallbacks)+1)
	attempts = append(attempts, r)
	attempts = append(attempts, r.fallbacks...)
	var result string
	var err error
	for i, route := range attempts {
		streamed := false
		chunk := onChunk
		attemptOptions := options
		if onChunk != nil {
			chunk = func(text string) {
				streamed = true
				onChunk(text)
			}
		}
		if options.OnReasoning != nil {
			attemptOptions.OnReasoning = func(text string) {
				streamed = true
				options.OnReasoning(text)
			}
		}
		result, err = route.completeOnce(ctx, messages, attemptOptions, chunk)
		if err == nil {
			return result, nil
		}
		if ctx.Err() != nil || streamed || !isAIFailoverError(err) || i == len(attempts)-1 {
			return result, err
		}
		logging.For("ai").Warn().Err(err).
			Str("failed_endpoint", route.endpoint).
			Str("next_endpoint", attempts[i+1].endpoint).
			Msg("AI request failed; falling over to the next server")
	}
	return result, err
}

// completeOnce runs one request on a single route and records the outcome in the health tracker.
func (r aiRoute) completeOnce(ctx context.Context, messages []AIMessage, options aiCompletionOptions, onChunk func(string)) (string, error) {
	if r.health != nil {
		if status, coolingDown := r.health.checkCooldown(r.provider, r.endpoint, time.Now()); coolingDown {
			return "", fmt.Errorf("%w: %s", errAIRouteCooldown, formatCooldownError(status))
		}
	}
	startedAt := time.Now()
	result, err := aiProviderCompletion(ctx, r.client, r.provider, r.endpoint, r.model, messages, options, onChunk)
	if r.health != nil {
		var status AIProviderHealthStatus
		var changed bool
		if err == nil {
			status, changed = r.health.recordSuccess(r.provider, r.endpoint)
		} else {
			status, changed = r.health.recordFailure(r.provider, r.endpoint, err, time.Now())
		}
		if changed && r.emitStatus != nil {
			r.emitStatus(status)
		}
	}
	outcome := "success"
	if err != nil {
		switch {
		case errors.Is(ctx.Err(), context.Canceled):
			outcome = "canceled"
		case errors.Is(ctx.Err(), context.DeadlineExceeded):
			outcome = "timeout"
		default:
			outcome = "failed"
		}
	}
	logging.For("ai").Debug().
		Str("outcome", outcome).Dur("duration_ms", time.Since(startedAt)).Msg("text completion finished")
	var emptyErr *aiEmptyResponseError
	if errors.As(err, &emptyErr) {
		logging.For("ai").Warn().Err(err).
			Str("endpoint", r.endpoint).
			Str("model", r.model).
			Bool("streamed", onChunk != nil).
			Int("max_tokens", options.MaxTokens).
			Str("finish_reason", emptyErr.finishReason).
			Bool("reasoning", emptyErr.reasoning).
			Msg("AI endpoint returned an empty reply")
	}
	return result, err
}
