import { type PreferenceValues } from './appTypes'
import { preferenceString } from './preferences'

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

// localAIEndpointConfigured reports whether replies, the Language Tutor, chat goals, and language detection have a local model to call.
export function localAIEndpointConfigured(preferences: PreferenceValues) {
  return preferenceString(preferences, 'ai.endpoint', '').trim() !== ''
}
