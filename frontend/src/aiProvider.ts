import { type PreferenceValues } from './appTypes'
import { preferenceString } from './preferences'

export type TextAIProvider = 'local' | 'online'

// Must match desktop/ai_online.go.
export const ONLINE_AI_DEFAULT_ENDPOINT = 'https://openrouter.ai/api/v1'
export const OPENROUTER_DEFAULT_MODEL = 'openrouter/auto'
export const GROQ_DEFAULT_ENDPOINT = 'https://api.groq.com/openai/v1'
export const GROQ_DEFAULT_MODEL = 'llama-3.3-70b-versatile'
export const CLINE_DEFAULT_ENDPOINT = 'https://api.cline.bot/api/v1'
export const CLINE_DEFAULT_MODEL = 'openrouter/auto'

export function isOpenRouterEndpoint(raw: string): boolean {
  try {
    return new URL(raw.trim()).hostname.toLowerCase() === 'openrouter.ai'
  } catch {
    return false
  }
}

export function isGroqEndpoint(raw: string): boolean {
  try {
    return new URL(raw.trim()).hostname.toLowerCase() === 'api.groq.com'
  } catch {
    return false
  }
}

export function isClineEndpoint(raw: string): boolean {
  try {
    return new URL(raw.trim()).hostname.toLowerCase() === 'api.cline.bot'
  } catch {
    return false
  }
}

export function defaultOnlineModelForEndpoint(raw: string): string {
  if (isOpenRouterEndpoint(raw)) return OPENROUTER_DEFAULT_MODEL
  if (isGroqEndpoint(raw)) return GROQ_DEFAULT_MODEL
  if (isClineEndpoint(raw)) return CLINE_DEFAULT_MODEL
  return ''
}

export function detectOnlineEndpointFromKey(key: string): string | null {
  const trimmed = key.trim()
  if (trimmed.startsWith('gsk_')) return GROQ_DEFAULT_ENDPOINT
  if (trimmed.startsWith('sk-or-')) return ONLINE_AI_DEFAULT_ENDPOINT
  if (trimmed.startsWith('sk_')) return CLINE_DEFAULT_ENDPOINT
  return null
}

export function onlineServiceLabelForEndpoint(raw: string): string {
  if (isOpenRouterEndpoint(raw)) return 'OpenRouter'
  if (isGroqEndpoint(raw)) return 'Groq'
  if (isClineEndpoint(raw)) return 'Cline'
  return 'Online AI'
}

export function textAIProviderOf(preferences: PreferenceValues): TextAIProvider {
  return preferenceString(preferences, 'ai.provider', 'local') === 'online' ? 'online' : 'local'
}

// validOnlineAIEndpoint applies the HTTPS-only rules of preferences.ValidateOnlineAIEndpoint.
export function validOnlineAIEndpoint(raw: string) {
  let parsed: URL
  try {
    parsed = new URL(raw.trim())
  } catch {
    return false
  }
  return parsed.protocol === 'https:' && parsed.hostname !== '' && parsed.username === '' && parsed.password === '' && parsed.search === '' && parsed.hash === ''
}

export function onlineAIEndpointOf(preferences: PreferenceValues) {
  return preferenceString(preferences, 'ai.online.endpoint', '').trim() || ONLINE_AI_DEFAULT_ENDPOINT
}

export function onlineAIModelOf(preferences: PreferenceValues) {
  const configured = preferenceString(preferences, 'ai.online.model', '').trim()
  if (configured) return configured
  return defaultOnlineModelForEndpoint(onlineAIEndpointOf(preferences))
}

// Consent stores the exact endpoint it was given for, so changing the endpoint revokes it. The backend compares the same strings.
export function onlineAIConsented(preferences: PreferenceValues) {
  const endpoint = onlineAIEndpointOf(preferences)
  return validOnlineAIEndpoint(endpoint) && preferenceString(preferences, 'ai.online.consent_endpoint', '').trim() === endpoint
}

export function onlineAIReady(preferences: PreferenceValues) {
  return onlineAIConsented(preferences) && onlineAIModelOf(preferences) !== ''
}

export function localAIEndpointConfigured(preferences: PreferenceValues) {
  return preferenceString(preferences, 'ai.endpoint', '').trim() !== ''
}

// textAIConfigured reports whether replies, the Language Tutor, chat goals, and language detection have a provider to call.
// Voice transcription and image generation always use the local endpoint.
export function textAIConfigured(preferences: PreferenceValues) {
  return textAIProviderOf(preferences) === 'online' ? onlineAIReady(preferences) : localAIEndpointConfigured(preferences)
}
