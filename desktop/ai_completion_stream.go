package desktop

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"strings"
)

// aiActivityReader reports every read that returns data, so an idle timer can tell a slow reply from a stalled one.
type aiActivityReader struct {
	reader io.Reader
	onRead func()
}

func (r aiActivityReader) Read(p []byte) (int, error) {
	n, err := r.reader.Read(p)
	if n > 0 {
		r.onRead()
	}
	return n, err
}

// streamOpenAICompatibleCompletion returns only delta.content. Reasoning deltas go to onReasoning, so thinking models
// can show progress before the reply starts without the reasoning being saved as the answer.
func streamOpenAICompatibleCompletion(reader io.Reader, maxBytes int64, onChunk, onReasoning func(string)) (string, error) {
	scanner := bufio.NewScanner(reader)
	scanner.Buffer(make([]byte, 4096), int(maxBytes+1))
	var completion strings.Builder
	var finishReason string
	var sawReasoning bool
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if !strings.HasPrefix(line, "data:") {
			continue
		}
		data := strings.TrimSpace(strings.TrimPrefix(line, "data:"))
		if data == "" {
			continue
		}
		if data == "[DONE]" {
			break
		}
		var chunk struct {
			Error *struct {
				Message string `json:"message"`
			} `json:"error"`
			Choices []struct {
				Delta struct {
					Content          string `json:"content"`
					ReasoningContent string `json:"reasoning_content"`
					Reasoning        string `json:"reasoning"`
				} `json:"delta"`
				FinishReason string `json:"finish_reason"`
			} `json:"choices"`
		}
		if err := json.Unmarshal([]byte(data), &chunk); err != nil {
			// A cut-off read leaves a partial last line, so the read failure is the real cause.
			if readErr := scanner.Err(); readErr != nil {
				return "", fmt.Errorf("read OpenAI-compatible stream: %w", readErr)
			}
			return "", fmt.Errorf("decode OpenAI-compatible stream: %w (payload %q)", err, data)
		}
		if chunk.Error != nil {
			return "", fmt.Errorf("AI endpoint error: %s", chunk.Error.Message)
		}
		if len(chunk.Choices) == 0 {
			continue
		}
		choice := chunk.Choices[0]
		if choice.FinishReason != "" {
			finishReason = choice.FinishReason
		}
		reasoning := choice.Delta.ReasoningContent
		if reasoning == "" {
			reasoning = choice.Delta.Reasoning
		}
		if reasoning != "" {
			sawReasoning = true
			if onReasoning != nil {
				onReasoning(reasoning)
			}
		}
		if choice.Delta.Content == "" {
			continue
		}
		text := choice.Delta.Content
		if int64(completion.Len()+len(text)) > maxBytes {
			return "", errAIResponseTooLarge
		}
		completion.WriteString(text)
		onChunk(text)
	}
	if err := scanner.Err(); err != nil {
		return "", fmt.Errorf("read OpenAI-compatible stream: %w", err)
	}
	result := strings.TrimSpace(completion.String())
	if result == "" {
		return "", newAIEmptyResponseError(finishReason, sawReasoning)
	}
	return result, nil
}
