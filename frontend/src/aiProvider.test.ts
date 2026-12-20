import { describe, expect, it } from 'vitest'
import { MAX_LOCAL_FALLBACK_ENDPOINTS, localAIEndpointConfigured, parseLocalFallbackEndpoints, serializeLocalFallbackEndpoints, validLocalAIEndpoint } from './aiProvider'

describe('local AI readiness', () => {
  it('needs only a non-empty local endpoint', () => {
    expect(localAIEndpointConfigured({ 'ai.endpoint': 'http://localhost:8080' })).toBe(true)
    expect(localAIEndpointConfigured({ 'ai.endpoint': '' })).toBe(false)
    expect(localAIEndpointConfigured({ 'ai.endpoint': '   ' })).toBe(false)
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
