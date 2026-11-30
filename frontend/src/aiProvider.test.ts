import { describe, expect, it } from 'vitest'
import { CLINE_DEFAULT_ENDPOINT, CLINE_DEFAULT_MODEL, GROQ_DEFAULT_ENDPOINT, GROQ_DEFAULT_MODEL, ONLINE_AI_DEFAULT_ENDPOINT, OPENROUTER_DEFAULT_MODEL, detectOnlineEndpointFromKey, localAIEndpointConfigured, onlineAIModelOf, textAIConfigured, validOnlineAIEndpoint } from './aiProvider'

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
