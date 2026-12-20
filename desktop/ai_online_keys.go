package desktop

import (
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"net/url"
	"slices"
	"strings"

	"github.com/zalando/go-keyring"
)

const (
	aiOnlineKeychainService            = "pinger"
	aiOnlineKeychainAccount            = "online-ai:"
	aiOnlineEndpointPreference         = "ai.online.endpoint"
	aiOnlineFallbackServicesPreference = "ai.online.fallback_services"
)

// aiOnlineDefaultHosts are the services the removed online AI settings offered by default.
var aiOnlineDefaultHosts = []string{"openrouter.ai", "api.groq.com", "api.cline.bot"}

// removeOnlineAIKeys deletes API keys saved for the removed online AI services. Each key is stored in the OS
// keychain under its endpoint's host, so the hosts come from the ai.online.* preferences, which must be read
// before DeleteRetired removes them. A missing keychain entry is not an error, so this is safe to run on every start.
func removeOnlineAIKeys(preferences map[string]any) error {
	var errs []error
	endpoints := []string{stringPreference(preferences, aiOnlineEndpointPreference, "")}
	if serialized := stringPreference(preferences, aiOnlineFallbackServicesPreference, ""); serialized != "" {
		var services []struct {
			Endpoint string `json:"endpoint"`
		}
		if err := json.Unmarshal([]byte(serialized), &services); err != nil {
			errs = append(errs, fmt.Errorf("read online AI backup services: %w", err))
		}
		for _, service := range services {
			endpoints = append(endpoints, service.Endpoint)
		}
	}
	hosts := make(map[string]bool, len(aiOnlineDefaultHosts)+len(endpoints))
	for _, host := range aiOnlineDefaultHosts {
		hosts[host] = true
	}
	for _, endpoint := range endpoints {
		if parsed, err := url.Parse(strings.TrimSpace(endpoint)); err == nil && parsed.Host != "" {
			hosts[strings.ToLower(parsed.Host)] = true
		}
	}
	for _, host := range slices.Sorted(maps.Keys(hosts)) {
		err := keyring.Delete(aiOnlineKeychainService, aiOnlineKeychainAccount+host)
		if err != nil && !errors.Is(err, keyring.ErrNotFound) {
			errs = append(errs, fmt.Errorf("remove online AI key for %s: %w", host, err))
		}
	}
	return errors.Join(errs...)
}
