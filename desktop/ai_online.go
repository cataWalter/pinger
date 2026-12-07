package desktop

import (
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"

	"github.com/zalando/go-keyring"

	sharedpreferences "mychat/preferences"
)

const (
	aiProviderPreference       = "ai.provider"
	aiProviderLocal            = "local"
	aiProviderOnline           = "online"
	aiOnlineEndpointPreference = "ai.online.endpoint"
	aiOnlineModelPreference    = "ai.online.model"
	aiOnlineConsentPreference  = "ai.online.consent_endpoint"
	// aiOnlineFallbackServicesPreference holds a JSON array of backup online services, each with its own endpoint,
	// model, consent flag, and keychain-saved API key. They are tried in order when the primary service fails.
	aiOnlineFallbackServicesPreference = "ai.online.fallback_services"
	aiOnlineMaxFallbackServices        = 5
	aiOnlineDefaultEndpoint            = "https://openrouter.ai/api/v1"
	aiOpenRouterHost                   = "openrouter.ai"
	aiOpenRouterDefaultModel           = "openrouter/auto"
	aiOpenRouterReferer                = "https://github.com/cataWalter/pinger"
	aiOpenRouterTitle                  = "Pinger"
	aiGroqDefaultEndpoint              = "https://api.groq.com/openai/v1"
	aiGroqHost                         = "api.groq.com"
	aiGroqDefaultModel                 = "llama-3.3-70b-versatile"
	aiClineDefaultEndpoint             = "https://api.cline.bot/api/v1"
	aiClineHost                        = "api.cline.bot"
	aiClineDefaultModel                = "openrouter/auto"
	aiOnlineUserAgent                  = "Pinger"
	aiOnlineKeychainService            = "pinger"
	aiOnlineKeychainAccount            = "online-ai:"
)

// normalizeOnlineAIEndpoint validates an online endpoint and returns it in the form used for consent,
// along with its lowercased host, which names the keychain entry for its API key.
func normalizeOnlineAIEndpoint(raw string) (string, string, error) {
	raw = strings.TrimSpace(raw)
	if err := sharedpreferences.ValidateOnlineAIEndpoint(raw); err != nil {
		return "", "", err
	}
	parsed, err := url.Parse(raw)
	if err != nil {
		return "", "", errors.New("online AI endpoint must be an https URL")
	}
	parsed.Host = strings.ToLower(parsed.Host)
	return strings.TrimRight(parsed.String(), "/"), parsed.Host, nil
}

// aiOnlineEndpointSetting returns the normalized online endpoint, or the OpenRouter endpoint when none is set.
func aiOnlineEndpointSetting(preferences map[string]any) (string, string, error) {
	return normalizeOnlineAIEndpoint(stringPreference(preferences, aiOnlineEndpointPreference, aiOnlineDefaultEndpoint))
}

// aiOnlineModelSetting returns the saved online model, defaulting to a known model for OpenRouter, Groq, and Cline.
func aiOnlineModelSetting(preferences map[string]any, host string) string {
	if model := strings.TrimSpace(stringPreference(preferences, aiOnlineModelPreference, "")); model != "" {
		return model
	}
	switch strings.ToLower(host) {
	case aiOpenRouterHost:
		return aiOpenRouterDefaultModel
	case aiGroqHost:
		return aiGroqDefaultModel
	case aiClineHost:
		return aiClineDefaultModel
	default:
		return ""
	}
}

// aiOnlineConsented reports whether the user allowed online requests to endpoint. Changing the endpoint revokes consent.
func aiOnlineConsented(preferences map[string]any, endpoint string) bool {
	consented, _, err := normalizeOnlineAIEndpoint(stringPreference(preferences, aiOnlineConsentPreference, ""))
	return err == nil && consented == endpoint
}

// aiOnlineFallbackService is one backup online service saved in ai.online.fallback_services.
// Consent is stored per service so each backup can be allowed independently of the primary.
type aiOnlineFallbackService struct {
	Endpoint string `json:"endpoint"`
	Model    string `json:"model"`
	Consent  bool   `json:"consent"`
}

// aiOnlineFallbackServicesSetting parses and validates the backup service list. Entries with an invalid
// endpoint are rejected, duplicates and the primary endpoint are dropped, and the list is capped.
func aiOnlineFallbackServicesSetting(preferences map[string]any, primaryEndpoint string) ([]aiOnlineFallbackService, error) {
	serialized := strings.TrimSpace(stringPreference(preferences, aiOnlineFallbackServicesPreference, ""))
	if serialized == "" {
		return nil, nil
	}
	var services []aiOnlineFallbackService
	if err := json.Unmarshal([]byte(serialized), &services); err != nil {
		return nil, errors.New("the online AI backup services setting is not a valid JSON list")
	}
	if len(services) > aiOnlineMaxFallbackServices {
		return nil, fmt.Errorf("add at most %d online AI backup services", aiOnlineMaxFallbackServices)
	}
	seen := map[string]bool{}
	result := make([]aiOnlineFallbackService, 0, len(services))
	for _, service := range services {
		endpoint, _, err := normalizeOnlineAIEndpoint(service.Endpoint)
		if err != nil {
			return nil, err
		}
		if endpoint == primaryEndpoint || seen[endpoint] {
			continue
		}
		seen[endpoint] = true
		result = append(result, aiOnlineFallbackService{Endpoint: endpoint, Model: strings.TrimSpace(service.Model), Consent: service.Consent})
		if len(result) == aiOnlineMaxFallbackServices {
			break
		}
	}
	return result, nil
}

func aiOnlineKeyAccount(host string) string {
	return aiOnlineKeychainAccount + host
}

// loadOnlineAIKey returns the API key saved for host.
func loadOnlineAIKey(host string) (string, error) {
	key, err := keyring.Get(aiOnlineKeychainService, aiOnlineKeyAccount(host))
	if errors.Is(err, keyring.ErrNotFound) {
		return "", errors.New("add an API key for the online AI service in Settings > AI")
	}
	if err != nil {
		return "", fmt.Errorf("read online AI key from the keychain: %w", err)
	}
	return key, nil
}

// SetOnlineAIKey saves the API key for the online AI endpoint in the OS keychain. The key is never returned to the UI.
func (s *AppService) SetOnlineAIKey(key string) error {
	key = strings.TrimSpace(key)
	if key == "" {
		return errors.New("enter an API key")
	}
	_, host, err := aiOnlineEndpointSetting(s.preferenceValues())
	if err != nil {
		return err
	}
	if err := keyring.Set(aiOnlineKeychainService, aiOnlineKeyAccount(host), key); err != nil {
		return fmt.Errorf("save online AI key to the keychain: %w", err)
	}
	return nil
}

// ClearOnlineAIKey removes the API key saved for the online AI endpoint.
func (s *AppService) ClearOnlineAIKey() error {
	_, host, err := aiOnlineEndpointSetting(s.preferenceValues())
	if err != nil {
		return err
	}
	err = keyring.Delete(aiOnlineKeychainService, aiOnlineKeyAccount(host))
	if err != nil && !errors.Is(err, keyring.ErrNotFound) {
		return fmt.Errorf("remove online AI key from the keychain: %w", err)
	}
	return nil
}

// OnlineAIKeyStored reports whether an API key is saved for the online AI endpoint.
func (s *AppService) OnlineAIKeyStored() (bool, error) {
	_, host, err := aiOnlineEndpointSetting(s.preferenceValues())
	if err != nil {
		return false, err
	}
	_, err = keyring.Get(aiOnlineKeychainService, aiOnlineKeyAccount(host))
	if errors.Is(err, keyring.ErrNotFound) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("read online AI key from the keychain: %w", err)
	}
	return true, nil
}

// SetOnlineAIKeyForEndpoint saves the API key for the given online endpoint in the OS keychain,
// which lets each backup service keep its own key. The key is never returned to the UI.
func (s *AppService) SetOnlineAIKeyForEndpoint(endpoint string, key string) error {
	key = strings.TrimSpace(key)
	if key == "" {
		return errors.New("enter an API key")
	}
	_, host, err := normalizeOnlineAIEndpoint(endpoint)
	if err != nil {
		return err
	}
	if err := keyring.Set(aiOnlineKeychainService, aiOnlineKeyAccount(host), key); err != nil {
		return fmt.Errorf("save online AI key to the keychain: %w", err)
	}
	return nil
}

// ClearOnlineAIKeyForEndpoint removes the API key saved for the given online endpoint.
func (s *AppService) ClearOnlineAIKeyForEndpoint(endpoint string) error {
	_, host, err := normalizeOnlineAIEndpoint(endpoint)
	if err != nil {
		return err
	}
	err = keyring.Delete(aiOnlineKeychainService, aiOnlineKeyAccount(host))
	if err != nil && !errors.Is(err, keyring.ErrNotFound) {
		return fmt.Errorf("remove online AI key from the keychain: %w", err)
	}
	return nil
}

// OnlineAIKeyStoredForEndpoint reports whether an API key is saved for the given online endpoint.
func (s *AppService) OnlineAIKeyStoredForEndpoint(endpoint string) (bool, error) {
	_, host, err := normalizeOnlineAIEndpoint(endpoint)
	if err != nil {
		return false, err
	}
	_, err = keyring.Get(aiOnlineKeychainService, aiOnlineKeyAccount(host))
	if errors.Is(err, keyring.ErrNotFound) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("read online AI key from the keychain: %w", err)
	}
	return true, nil
}

// onlineAIClient sends requests only over HTTPS to one host and adds the API key to each of them.
// Redirects are not followed, so the key cannot be forwarded to another host.
func onlineAIClient(host, key string) *http.Client {
	return &http.Client{
		Transport: &onlineAITransport{host: strings.ToLower(host), key: key, base: aiOnlineBaseTransport},
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
}

var aiOnlineBaseTransport = func() http.RoundTripper {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.ForceAttemptHTTP2 = false
	transport.TLSNextProto = make(map[string]func(string, *tls.Conn) http.RoundTripper)
	if transport.TLSClientConfig == nil {
		transport.TLSClientConfig = &tls.Config{}
	} else {
		transport.TLSClientConfig = transport.TLSClientConfig.Clone()
	}
	transport.TLSClientConfig.NextProtos = []string{"http/1.1"}
	return transport
}()

type onlineAITransport struct {
	host string
	key  string
	base http.RoundTripper
}

func (t *onlineAITransport) RoundTrip(request *http.Request) (*http.Response, error) {
	if request.URL.Scheme != "https" || strings.ToLower(request.URL.Host) != t.host {
		return nil, errors.New("online AI requests may only go to the configured HTTPS endpoint")
	}
	clone := request.Clone(request.Context())
	clone.Header.Set("Authorization", "Bearer "+t.key)
	if clone.Header.Get("User-Agent") == "" {
		clone.Header.Set("User-Agent", aiOnlineUserAgent)
	}
	if t.host == aiOpenRouterHost {
		clone.Header.Set("HTTP-Referer", aiOpenRouterReferer)
		clone.Header.Set("X-Title", aiOpenRouterTitle)
	}
	return t.base.RoundTrip(clone)
}
