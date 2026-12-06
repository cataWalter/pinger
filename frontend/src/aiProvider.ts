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

// Backup online services mirror desktop/ai_online.go (aiOnlineFallbackService). Pinger tries these in order
// when the primary online service fails. Each entry needs its own saved API key and consent flag.
export const MAX_FALLBACK_SERVICES = 5

export type OnlineFallbackService = {
  endpoint: string
  model: string
  consent: boolean
}

// parseOnlineFallbackServices reads the ai.online.fallback_services preference. Invalid or over-length entries are dropped.
export function parseOnlineFallbackServices(raw: string): OnlineFallbackService[] {
  const trimmed = raw.trim()
  if (trimmed === '') return []
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  const services: OnlineFallbackService[] = []
  const seen = new Set<string>()
  for (const entry of parsed) {
    if (services.length >= MAX_FALLBACK_SERVICES) break
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as Record<string, unknown>
    const endpoint = typeof record.endpoint === 'string' ? record.endpoint.trim() : ''
    if (endpoint === '' || !validOnlineAIEndpoint(endpoint) || seen.has(endpoint)) continue
    seen.add(endpoint)
    const model = typeof record.model === 'string' ? record.model.trim() : ''
    services.push({ endpoint, model, consent: record.consent === true })
  }
  return services
}

export function serializeOnlineFallbackServices(services: OnlineFallbackService[]): string {
  return JSON.stringify(services)
}

// Backup local servers mirror desktop/ai_fallback.go (aiLocalFallbackEndpoint). They must be localhost endpoints so
// local AI content never leaves this computer. An empty model reuses the primary local model.
export const MAX_LOCAL_FALLBACK_ENDPOINTS = 5

export type LocalFallbackEndpoint = {
  endpoint: string
  model: string
}

function isLoopbackHost(host: string) {
  if (host === 'localhost' || host === '[::1]') return true
  const octets = host.split('.')
  return octets.length === 4 && octets[0] === '127' && octets.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)
}

// validLocalAIEndpoint applies the rules of preferences.ValidateLocalHTTPEndpoint: HTTP only, localhost or a loopback IP,
// and no path, query, fragment, or user info.
export function validLocalAIEndpoint(raw: string) {
  let parsed: URL
  try {
    parsed = new URL(raw.trim())
  } catch {
    return false
  }
  return parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname.toLowerCase()) && parsed.pathname === '/' && parsed.search === '' && parsed.hash === '' && parsed.username === '' && parsed.password === ''
}

// parseLocalFallbackEndpoints reads the ai.local.fallback_endpoints preference. Invalid, duplicate, and over-length entries are dropped.
export function parseLocalFallbackEndpoints(raw: string): LocalFallbackEndpoint[] {
  const trimmed = raw.trim()
  if (trimmed === '') return []
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  const endpoints: LocalFallbackEndpoint[] = []
  const seen = new Set<string>()
  for (const entry of parsed) {
    if (endpoints.length >= MAX_LOCAL_FALLBACK_ENDPOINTS) break
    if (typeof entry !== 'object' || entry === null) continue
    const record = entry as Record<string, unknown>
    const endpoint = typeof record.endpoint === 'string' ? record.endpoint.trim() : ''
    if (endpoint === '' || !validLocalAIEndpoint(endpoint) || seen.has(endpoint)) continue
    seen.add(endpoint)
    const model = typeof record.model === 'string' ? record.model.trim() : ''
    endpoints.push({ endpoint, model })
  }
  return endpoints
}

export function serializeLocalFallbackEndpoints(endpoints: LocalFallbackEndpoint[]): string {
  return JSON.stringify(endpoints)
}

export function localAIEndpointConfigured(preferences: PreferenceValues) {
  return preferenceString(preferences, 'ai.endpoint', '').trim() !== ''
}

// textAIConfigured reports whether replies, the Language Tutor, chat goals, and language detection have a provider to call.
// Voice transcription and image generation always use the local endpoint.
export function textAIConfigured(preferences: PreferenceValues) {
  return textAIProviderOf(preferences) === 'online' ? onlineAIReady(preferences) : localAIEndpointConfigured(preferences)
}
