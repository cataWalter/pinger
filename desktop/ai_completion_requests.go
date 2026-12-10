package desktop

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"strings"
)

func encodeAICompletionRequest(provider AIProvider, model string, messages []AIMessage, options aiCompletionOptions, stream bool) ([]byte, string, error) {
	if !options.Chat && aiMessagesHaveImages(messages) {
		return nil, "", errors.New("images require a chat request")
	}
	switch provider {
	case AIProviderOllama:
		request := aiOllamaRequest{
			Model:   model,
			Think:   aiOllamaThinkingOption(options.ChatTemplateKwargs),
			Stream:  stream,
			Format:  aiOllamaFormat(options),
			Options: aiOllamaOptions{Temperature: aiSamplingTemperature, TopP: aiSamplingTopP, TopK: aiSamplingTopK, NumPredict: options.MaxTokens, Stop: options.Stop},
		}
		var requestPath string
		if options.Chat {
			request.Messages = aiOllamaMessages(messages)
			requestPath = "/api/chat"
		} else {
			if messages[0].Role == "system" {
				request.System = messages[0].Content
			}
			request.Prompt = messages[len(messages)-1].Content
			requestPath = "/api/generate"
		}
		body, err := json.Marshal(request)
		if err != nil {
			return nil, "", fmt.Errorf("encode Ollama request: %w", err)
		}
		return body, requestPath, nil
	case AIProviderOpenAICompatible, AIProviderOnline:
		responseFormat, err := aiOpenAIResponseFormat(options)
		if err != nil {
			return nil, "", fmt.Errorf("encode response format: %w", err)
		}
		request := aiChatRequest{
			Model:          model,
			Messages:       aiOpenAIMessages(messages),
			Stream:         stream,
			Temperature:    aiSamplingTemperature,
			MaxTokens:      options.MaxTokens,
			Stop:           options.Stop,
			ResponseFormat: responseFormat,
		}
		requestPath := "/chat/completions"
		if provider == AIProviderOpenAICompatible {
			// top_p alongside temperature is rejected by some online providers (e.g. Claude via OpenRouter),
			// and top_k / chat_template_kwargs are llama-server extensions, so only local requests send them.
			request.TopP = aiSamplingTopP
			request.TopK = aiSamplingTopK
			request.ChatTemplateKwargs = options.ChatTemplateKwargs
			requestPath = "/v1/chat/completions"
		} else {
			request.Reasoning = aiOnlineReasoningOption(options.ChatTemplateKwargs)
		}
		body, err := json.Marshal(request)
		if err != nil {
			return nil, "", fmt.Errorf("encode OpenAI-compatible request: %w", err)
		}
		return body, requestPath, nil
	default:
		return nil, "", errors.New("unsupported AI provider")
	}
}

// aiOnlineReasoningOption turns hidden reasoning off unless a level is set, since reasoning tokens count against max_tokens.
func aiOnlineReasoningOption(kwargs map[string]any) map[string]any {
	if level, ok := kwargs["reasoning_effort"].(string); ok {
		return map[string]any{"effort": level}
	}
	if enabled, _ := kwargs["enable_thinking"].(bool); enabled {
		return map[string]any{"enabled": true}
	}
	return map[string]any{"enabled": false}
}

func aiMessagesHaveImages(messages []AIMessage) bool {
	for _, message := range messages {
		if len(message.Images) > 0 {
			return true
		}
	}
	return false
}

func aiOllamaMessages(messages []AIMessage) []aiOllamaMessage {
	converted := make([]aiOllamaMessage, 0, len(messages))
	for _, message := range messages {
		item := aiOllamaMessage{Role: message.Role, Content: message.Content}
		for _, image := range message.Images {
			item.Images = append(item.Images, image.Data)
		}
		converted = append(converted, item)
	}
	return converted
}

func aiOpenAIMessages(messages []AIMessage) []aiOpenAIMessage {
	converted := make([]aiOpenAIMessage, 0, len(messages))
	for _, message := range messages {
		item := aiOpenAIMessage{Role: message.Role, Content: message.Content}
		if len(message.Images) > 0 {
			parts := []aiOpenAIContentPart{{Type: "text", Text: message.Content}}
			for _, image := range message.Images {
				parts = append(parts, aiOpenAIContentPart{Type: "image_url", ImageURL: &aiOpenAIImageURL{URL: "data:" + image.MediaType + ";base64," + image.Data}})
			}
			item.Content = parts
		}
		converted = append(converted, item)
	}
	return converted
}

func aiOllamaFormat(options aiCompletionOptions) json.RawMessage {
	if len(options.JSONSchema) > 0 {
		return options.JSONSchema
	}
	if options.JSONObject {
		return json.RawMessage(`"json"`)
	}
	return nil
}

func aiOpenAIResponseFormat(options aiCompletionOptions) (json.RawMessage, error) {
	if len(options.JSONSchema) > 0 {
		name := options.JSONSchemaName
		if name == "" {
			name = "response"
		}
		return json.Marshal(struct {
			Type       string `json:"type"`
			JSONSchema struct {
				Name   string          `json:"name"`
				Strict bool            `json:"strict"`
				Schema json.RawMessage `json:"schema"`
			} `json:"json_schema"`
		}{
			Type: "json_schema",
			JSONSchema: struct {
				Name   string          `json:"name"`
				Strict bool            `json:"strict"`
				Schema json.RawMessage `json:"schema"`
			}{Name: name, Strict: true, Schema: options.JSONSchema},
		})
	}
	if options.JSONObject {
		return json.RawMessage(`{"type":"json_object"}`), nil
	}
	return nil, nil
}

func isEventStreamResponse(response *http.Response) bool {
	return strings.Contains(strings.ToLower(response.Header.Get("Content-Type")), "text/event-stream")
}

// aiStatusError reads a short error body from a non-2xx response and returns it with the status code.
type aiHTTPStatusError struct {
	statusCode int
	message    string
}

func (e *aiHTTPStatusError) Error() string {
	if e.message != "" {
		return fmt.Sprintf("AI endpoint returned %d: %s", e.statusCode, e.message)
	}
	return fmt.Sprintf("AI endpoint returned %d", e.statusCode)
}

func aiStatusError(response *http.Response) error {
	data, _ := io.ReadAll(io.LimitReader(response.Body, 64<<10))
	var parsed struct {
		Error json.RawMessage `json:"error"`
	}
	if json.Unmarshal(data, &parsed) == nil && len(parsed.Error) > 0 {
		var message string
		if json.Unmarshal(parsed.Error, &message) != nil {
			var object struct {
				Message string `json:"message"`
			}
			if json.Unmarshal(parsed.Error, &object) == nil {
				message = object.Message
			}
		}
		if message != "" {
			return &aiHTTPStatusError{statusCode: response.StatusCode, message: message}
		}
	}
	return &aiHTTPStatusError{statusCode: response.StatusCode}
}

var aiAffordableTokensPattern = regexp.MustCompile(`(?i)afford\s+(\d+)`)

// aiAffordableTokenBudget extracts a completion budget from a payment-required error, such as OpenRouter's
// "You requested up to 65536 tokens, but can only afford 2043." Providers that read a missing max_tokens as
// the model's full context window reject requests their credit balance cannot cover up front; the hint lets
// callers retry within an affordable budget instead of failing outright.
func aiAffordableTokenBudget(err error) (int, bool) {
	var statusErr *aiHTTPStatusError
	if !errors.As(err, &statusErr) || statusErr.statusCode != http.StatusPaymentRequired {
		return 0, false
	}
	match := aiAffordableTokensPattern.FindStringSubmatch(statusErr.message)
	if match == nil {
		return 0, false
	}
	budget, convErr := strconv.Atoi(match[1])
	if convErr != nil || budget <= 0 {
		return 0, false
	}
	return min(budget, aiFeatureMaxTokens), true
}

func decodeAICompletion(provider AIProvider, chat bool, data []byte) (string, error) {
	if provider == AIProviderOllama {
		var parsed struct {
			Response string `json:"response"`
			Message  struct {
				Content  string `json:"content"`
				Thinking string `json:"thinking"`
			} `json:"message"`
			Thinking   string `json:"thinking"`
			DoneReason string `json:"done_reason"`
			Error      string `json:"error"`
		}
		if err := json.Unmarshal(data, &parsed); err != nil {
			return "", fmt.Errorf("decode Ollama response: %w", err)
		}
		if parsed.Error != "" {
			return "", fmt.Errorf("Ollama error: %s", parsed.Error)
		}
		text := parsed.Response
		if chat {
			text = parsed.Message.Content
		}
		text = strings.TrimSpace(text)
		if text == "" {
			return "", newAIEmptyResponseError(parsed.DoneReason, parsed.Thinking != "" || parsed.Message.Thinking != "")
		}
		return text, nil
	}
	var parsed aiChatResponse
	if err := json.Unmarshal(data, &parsed); err != nil {
		return "", fmt.Errorf("decode AI response: %w", err)
	}
	if message := extractAIErrorMessage(parsed.Error); message != "" {
		return "", fmt.Errorf("AI endpoint error: %s", message)
	}
	choices := parsed.resolvedChoices()
	if len(choices) == 0 {
		return "", errors.New("AI endpoint returned no choices")
	}
	text := strings.TrimSpace(choices[0].Message.Content)
	if text == "" {
		return "", newAIEmptyResponseError(choices[0].FinishReason, choices[0].hasReasoning())
	}
	return text, nil
}

func streamAICompletion(reader io.Reader, provider AIProvider, chat bool, maxBytes int64, onChunk func(string)) (string, error) {
	if provider == AIProviderOllama {
		return streamOllamaCompletion(reader, chat, maxBytes, onChunk)
	}
	return streamOpenAICompatibleCompletion(reader, maxBytes, onChunk)
}

func streamOllamaCompletion(reader io.Reader, chat bool, maxBytes int64, onChunk func(string)) (string, error) {
	scanner := bufio.NewScanner(reader)
	scanner.Buffer(make([]byte, 4096), int(maxBytes+1))
	var completion strings.Builder
	var doneReason string
	var sawReasoning bool
	for scanner.Scan() {
		line := bytes.TrimSpace(scanner.Bytes())
		if len(line) == 0 {
			continue
		}
		var chunk struct {
			Response string `json:"response"`
			Thinking string `json:"thinking"`
			Message  struct {
				Content  string `json:"content"`
				Thinking string `json:"thinking"`
			} `json:"message"`
			Error      string `json:"error"`
			DoneReason string `json:"done_reason"`
		}
		if err := json.Unmarshal(line, &chunk); err != nil {
			// A cut-off read leaves a partial last line, so the read failure is the real cause.
			if readErr := scanner.Err(); readErr != nil {
				return "", fmt.Errorf("read Ollama stream: %w", readErr)
			}
			return "", fmt.Errorf("decode Ollama stream: %w", err)
		}
		if chunk.Error != "" {
			return "", fmt.Errorf("Ollama error: %s", chunk.Error)
		}
		if chunk.DoneReason != "" {
			doneReason = chunk.DoneReason
		}
		if chunk.Thinking != "" || chunk.Message.Thinking != "" {
			sawReasoning = true
		}
		text := chunk.Response
		if chat {
			text = chunk.Message.Content
		}
		if text == "" {
			continue
		}
		if int64(completion.Len()+len(text)) > maxBytes {
			return "", errAIResponseTooLarge
		}
		completion.WriteString(text)
		onChunk(text)
	}
	if err := scanner.Err(); err != nil {
		return "", fmt.Errorf("read Ollama stream: %w", err)
	}
	result := strings.TrimSpace(completion.String())
	if result == "" {
		return "", newAIEmptyResponseError(doneReason, sawReasoning)
	}
	return result, nil
}
