import { describe, expect, it } from 'vitest'
import { CLINE_DEFAULT_ENDPOINT, CLINE_DEFAULT_MODEL, GROQ_DEFAULT_ENDPOINT, GROQ_DEFAULT_MODEL, MAX_FALLBACK_SERVICES, MAX_LOCAL_FALLBACK_ENDPOINTS, ONLINE_AI_DEFAULT_ENDPOINT, OPENROUTER_DEFAULT_MODEL, detectOnlineEndpointFromKey, localAIEndpointConfigured, onlineAIModelOf, parseLocalFallbackEndpoints, parseOnlineFallbackServices, serializeLocalFallbackEndpoints, serializeOnlineFallbackServices, textAIConfigured, validLocalAIEndpoint, validOnlineAIEndpoint } from './aiProvider'

const onlineReady = {
  'ai.provider': 'online',
  'ai.endpoint': 'http://localhost:8080',
  'ai.online.endpoint': 'https://openrouter.ai/api/v1',
  'ai.online.model': 'openai/gpt-4o-mini',
  'ai.online.consent_endpoint': 'https://openrouter.ai/api/v1',
}

describe('text AI provider gating', () => {
  it('uses the local endpoint when no provider is set', () => {
    expect(textAIConfigured({ 'ai.endpoint': 'http://localhost:8080' })).toBe(true)
    expect(textAIConfigured({ 'ai.endpoint': '' })).toBe(false)
  })

  it('never falls back to the local endpoint when the online provider is selected', () => {
    expect(textAIConfigured({ ...onlineReady, 'ai.online.consent_endpoint': '' })).toBe(false)
    const customEndpoint = 'https://example.com/v1'
    expect(textAIConfigured({ ...onlineReady, 'ai.online.endpoint': customEndpoint, 'ai.online.consent_endpoint': customEndpoint, 'ai.online.model': '' })).toBe(false)
    expect(textAIConfigured({ ...onlineReady, 'ai.online.endpoint': customEndpoint, 'ai.online.consent_endpoint': customEndpoint, 'ai.online.model': '   ' })).toBe(false)
  })

  it('defaults blank OpenRouter and Groq models to their built-in defaults', () => {
    const openRouterNoModel = { ...onlineReady, 'ai.online.model': '' }
    expect(onlineAIModelOf(openRouterNoModel)).toBe(OPENROUTER_DEFAULT_MODEL)
    expect(textAIConfigured(openRouterNoModel)).toBe(true)

    const groqNoModel = {
      'ai.provider': 'online',
      'ai.online.endpoint': GROQ_DEFAULT_ENDPOINT,
      'ai.online.consent_endpoint': GROQ_DEFAULT_ENDPOINT,
      'ai.online.model': '',
    }
    expect(onlineAIModelOf(groqNoModel)).toBe(GROQ_DEFAULT_MODEL)
    expect(textAIConfigured(groqNoModel)).toBe(true)

    const clineNoModel = {
      'ai.provider': 'online',
      'ai.online.endpoint': CLINE_DEFAULT_ENDPOINT,
      'ai.online.consent_endpoint': CLINE_DEFAULT_ENDPOINT,
      'ai.online.model': '',
    }
    expect(onlineAIModelOf(clineNoModel)).toBe(CLINE_DEFAULT_MODEL)
    expect(textAIConfigured(clineNoModel)).toBe(true)

    expect(detectOnlineEndpointFromKey('gsk_example')).toBe(GROQ_DEFAULT_ENDPOINT)
    expect(detectOnlineEndpointFromKey('sk-or-v1-example')).toBe(ONLINE_AI_DEFAULT_ENDPOINT)
    expect(detectOnlineEndpointFromKey('sk_example')).toBe(CLINE_DEFAULT_ENDPOINT)
    expect(detectOnlineEndpointFromKey('other-key')).toBeNull()
  })

  it('accepts the online provider only after consent for the exact saved endpoint', () => {
    expect(textAIConfigured(onlineReady)).toBe(true)
    expect(textAIConfigured({ ...onlineReady, 'ai.online.consent_endpoint': 'https://example.com/v1' })).toBe(false)
    expect(textAIConfigured({ ...onlineReady, 'ai.online.endpoint': 'https://example.com/v1' })).toBe(false)
  })

  it('treats a blank online endpoint as the OpenRouter default', () => {
    const preferences = { ...onlineReady, 'ai.online.endpoint': '', 'ai.online.model': '', 'ai.online.consent_endpoint': ONLINE_AI_DEFAULT_ENDPOINT }
    expect(textAIConfigured(preferences)).toBe(true)
  })
})

describe('background language detection gating', () => {
  it('needs only the local endpoint, even when replies use the online provider', () => {
    expect(localAIEndpointConfigured({ ...onlineReady, 'ai.online.consent_endpoint': '' })).toBe(true)
    expect(localAIEndpointConfigured({ ...onlineReady, 'ai.endpoint': '' })).toBe(false)
  })
})

describe('online endpoint validation', () => {
  it('requires HTTPS without credentials, query, or fragment', () => {
    expect(validOnlineAIEndpoint('https://openrouter.ai/api/v1')).toBe(true)
    expect(validOnlineAIEndpoint('http://openrouter.ai/api/v1')).toBe(false)
    expect(validOnlineAIEndpoint('https://user:pass@openrouter.ai/api/v1')).toBe(false)
    expect(validOnlineAIEndpoint('https://openrouter.ai/api/v1?key=1')).toBe(false)
    expect(validOnlineAIEndpoint('https://openrouter.ai/api/v1#top')).toBe(false)
    expect(validOnlineAIEndpoint('not a url')).toBe(false)
  })
})

describe('online fallback services', () => {
  it('returns an empty list for empty, invalid, or non-array settings', () => {
    expect(parseOnlineFallbackServices('')).toEqual([])
    expect(parseOnlineFallbackServices('   ')).toEqual([])
    expect(parseOnlineFallbackServices('not json')).toEqual([])
    expect(parseOnlineFallbackServices('{"endpoint":"https://a.example/v1"}')).toEqual([])
  })

  it('drops invalid, duplicate, and non-object entries and trims fields', () => {
    const raw = JSON.stringify([
      { endpoint: 'https://api.groq.com/openai/v1', model: '  llama  ', consent: true },
      { endpoint: 'http://insecure.example/v1', model: 'm', consent: true },
      { endpoint: 'https://api.groq.com/openai/v1', model: 'duplicate', consent: true },
      'not an object',
      { endpoint: '  ', model: 'm', consent: true },
      { endpoint: 'https://api.cline.bot/api/v1', model: '', consent: 'yes' },
    ])
    expect(parseOnlineFallbackServices(raw)).toEqual([
      { endpoint: 'https://api.groq.com/openai/v1', model: 'llama', consent: true },
      { endpoint: 'https://api.cline.bot/api/v1', model: '', consent: false },
    ])
  })

  it('caps the list at the maximum number of backup services', () => {
    const raw = JSON.stringify(Array.from({ length: MAX_FALLBACK_SERVICES + 3 }, (_, index) => ({
      endpoint: `https://s${index}.example/v1`,
      model: 'm',
      consent: true,
    })))
    expect(parseOnlineFallbackServices(raw)).toHaveLength(MAX_FALLBACK_SERVICES)
  })

  it('round-trips through serialization', () => {
    const services = [
      { endpoint: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b-versatile', consent: true },
      { endpoint: 'https://api.cline.bot/api/v1', model: '', consent: false },
    ]
    expect(parseOnlineFallbackServices(serializeOnlineFallbackServices(services))).toEqual(services)
  })
})

describe('local AI endpoint validation', () => {
  it('accepts only HTTP loopback endpoints without a path, query, fragment, or user info', () => {
    expect(validLocalAIEndpoint('http://localhost:8081')).toBe(true)
    expect(validLocalAIEndpoint('http://127.0.0.1:8080')).toBe(true)
    expect(validLocalAIEndpoint('https://localhost:8081')).toBe(false)
    expect(validLocalAIEndpoint('http://192.168.1.10:8080')).toBe(false)
    expect(validLocalAIEndpoint('http://example.com:8080')).toBe(false)
    expect(validLocalAIEndpoint('http://localhost:8081/v1')).toBe(false)
    expect(validLocalAIEndpoint('http://localhost:8081?x=1')).toBe(false)
    expect(validLocalAIEndpoint('http://user:pass@localhost:8081')).toBe(false)
    expect(validLocalAIEndpoint('not a url')).toBe(false)
  })
})

describe('local fallback endpoints', () => {
  it('returns an empty list for empty, invalid, or non-array settings', () => {
    expect(parseLocalFallbackEndpoints('')).toEqual([])
    expect(parseLocalFallbackEndpoints('not json')).toEqual([])
    expect(parseLocalFallbackEndpoints('{"endpoint":"http://localhost:8081"}')).toEqual([])
  })

  it('drops invalid, duplicate, and non-object entries and trims fields', () => {
    const raw = JSON.stringify([
      { endpoint: '  http://localhost:8081  ', model: '  small  ' },
      { endpoint: 'http://localhost:8081', model: 'duplicate' },
      { endpoint: 'http://example.com:8080', model: 'm' },
      'not an object',
      { endpoint: '  ', model: 'm' },
      { endpoint: 'http://127.0.0.1:8082', model: 1 },
    ])
    expect(parseLocalFallbackEndpoints(raw)).toEqual([
      { endpoint: 'http://localhost:8081', model: 'small' },
      { endpoint: 'http://127.0.0.1:8082', model: '' },
    ])
  })

  it('caps the list at the maximum number of backup servers', () => {
    const raw = JSON.stringify(Array.from({ length: MAX_LOCAL_FALLBACK_ENDPOINTS + 3 }, (_, index) => ({
      endpoint: `http://localhost:${8100 + index}`,
      model: '',
    })))
    expect(parseLocalFallbackEndpoints(raw)).toHaveLength(MAX_LOCAL_FALLBACK_ENDPOINTS)
  })

  it('round-trips through serialization', () => {
    const endpoints = [
      { endpoint: 'http://localhost:8081', model: 'small' },
      { endpoint: 'http://127.0.0.1:8082', model: '' },
    ]
    expect(parseLocalFallbackEndpoints(serializeLocalFallbackEndpoints(endpoints))).toEqual(endpoints)
  })
})
