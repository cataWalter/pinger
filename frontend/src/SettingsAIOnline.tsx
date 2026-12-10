import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { AppService } from '../bindings/mychat/desktop'
import { describeError } from './appShared'
import { CLINE_DEFAULT_ENDPOINT, GROQ_DEFAULT_ENDPOINT, GROQ_DEFAULT_MODEL, MAX_FALLBACK_SERVICES, ONLINE_AI_DEFAULT_ENDPOINT, OPENROUTER_DEFAULT_MODEL, defaultOnlineModelForEndpoint, detectOnlineEndpointFromKey, isClineEndpoint, isGroqEndpoint, isOpenRouterEndpoint, onlineServiceLabelForEndpoint, parseOnlineFallbackServices, serializeOnlineFallbackServices, validOnlineAIEndpoint } from './aiSettings'

type OnlineKeyState = 'checking' | 'saved' | 'none'

export function OnlineAISettings({ active, endpoint, model, consented, onSave }: {
  active: boolean
  endpoint: string
  model: string
  consented: boolean
  onSave: (key: string, value: string) => Promise<boolean>
}) {
  const [endpointDraft, setEndpointDraft] = useState(endpoint)
  const [modelDraft, setModelDraft] = useState(model)
  const [keyDraft, setKeyDraft] = useState('')
  // The keychain entry belongs to the saved endpoint's host, so the result is tied to the endpoint it was read for.
  const [keyCheck, setKeyCheck] = useState<{ endpoint: string; stored: boolean } | null>(null)
  const [connectionStatus, setConnectionStatus] = useState('')
  const [keyStatus, setKeyStatus] = useState('')
  const [consentStatus, setConsentStatus] = useState('')
  const [testStatus, setTestStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const keyState: OnlineKeyState = keyCheck?.endpoint === endpoint ? (keyCheck.stored ? 'saved' : 'none') : 'checking'
  const draftEndpoint = endpointDraft.trim() || ONLINE_AI_DEFAULT_ENDPOINT
  const endpointUnsaved = draftEndpoint !== endpoint
  const defaultModel = defaultOnlineModelForEndpoint(endpoint)
  const draftDefaultModel = defaultOnlineModelForEndpoint(draftEndpoint)
  const effectiveModel = model.trim() || defaultModel
  const modelMissing = effectiveModel === ''
  const presetValue = isOpenRouterEndpoint(draftEndpoint) ? 'openrouter' : isGroqEndpoint(draftEndpoint) ? 'groq' : isClineEndpoint(draftEndpoint) ? 'cline' : 'custom'

  useEffect(() => {
    let current = true
    void (async () => {
      let stored: boolean
      try {
        stored = Boolean(await AppService.OnlineAIKeyStored())
      } catch {
        stored = false
      }
      if (current) setKeyCheck({ endpoint, stored })
    })()
    return () => {
      current = false
    }
  }, [endpoint])

  async function saveConnection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setConnectionStatus('')
    if (!validOnlineAIEndpoint(draftEndpoint)) {
      setConnectionStatus('Not saved. Use an HTTPS endpoint without a username, password, query, or fragment, such as https://openrouter.ai/api/v1 or https://api.groq.com/openai/v1.')
      return
    }
    setBusy(true)
    let saved = await onSave('ai.online.endpoint', endpointDraft.trim())
    // Clearing consent on an endpoint change also stops it from returning if the endpoint is switched back.
    if (saved && draftEndpoint !== endpoint) saved = await onSave('ai.online.consent_endpoint', '')
    if (saved) saved = await onSave('ai.online.model', modelDraft.trim())
    setConnectionStatus(saved ? 'Online connection saved.' : 'Not saved. Check the endpoint and model and try again.')
    setBusy(false)
  }

  async function saveKey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setKeyStatus('')
    const trimmedKey = keyDraft.trim()
    const detectedEndpoint = detectOnlineEndpointFromKey(trimmedKey)
    const targetEndpoint = detectedEndpoint && (!endpointUnsaved || isOpenRouterEndpoint(draftEndpoint) || isGroqEndpoint(draftEndpoint) || isClineEndpoint(draftEndpoint))
      ? detectedEndpoint
      : draftEndpoint
    if (!validOnlineAIEndpoint(targetEndpoint)) {
      setKeyStatus('Not saved. Use an HTTPS endpoint without a username, password, query, or fragment, such as https://openrouter.ai/api/v1 or https://api.groq.com/openai/v1.')
      return
    }
    const endpointChanged = targetEndpoint !== endpoint
    const nextModel = modelDraft.trim() !== model
      ? modelDraft.trim()
      : (endpointChanged ? '' : modelDraft.trim())
    setBusy(true)
    try {
      let saved = true
      if (endpointChanged || targetEndpoint !== endpointDraft.trim()) {
        setEndpointDraft(targetEndpoint)
        saved = await onSave('ai.online.endpoint', targetEndpoint)
      }
      if (saved && nextModel !== model) {
        setModelDraft(nextModel)
        saved = await onSave('ai.online.model', nextModel)
      }
      if (!saved) {
        setKeyStatus('Not saved. Check the online endpoint and try again.')
        return
      }
      await AppService.SetOnlineAIKey(trimmedKey)
      setKeyDraft('')
      setKeyCheck({ endpoint: targetEndpoint, stored: true })
      const resolvedModel = nextModel || defaultOnlineModelForEndpoint(targetEndpoint)
      if (resolvedModel !== '') {
        const consentSaved = await onSave('ai.online.consent_endpoint', targetEndpoint)
        const providerSaved = consentSaved ? await onSave('ai.provider', 'online') : false
        if (consentSaved && providerSaved) {
          const serviceName = onlineServiceLabelForEndpoint(targetEndpoint)
          setKeyStatus(`${serviceName} is ready (${resolvedModel}). Key saved in the OS keychain.`)
          return
        }
      }
      setKeyStatus('Key saved in the OS keychain. Enter a model ID below to finish setup.')
    } catch (keyError) {
      setKeyStatus(`Not saved. ${describeError(keyError)}`)
    } finally {
      setBusy(false)
    }
  }

  async function removeKey() {
    setBusy(true)
    setKeyStatus('')
    try {
      await AppService.ClearOnlineAIKey()
      setKeyCheck({ endpoint, stored: false })
      setKeyStatus('Key removed from the OS keychain.')
    } catch (keyError) {
      setKeyStatus(`Not removed. ${describeError(keyError)}`)
    } finally {
      setBusy(false)
    }
  }

  async function changeConsent(granted: boolean) {
    setBusy(true)
    setConsentStatus('')
    const saved = await onSave('ai.online.consent_endpoint', granted ? endpoint : '')
    if (!saved) setConsentStatus('Not saved. Try again.')
    setBusy(false)
  }

  async function testConnection() {
    setBusy(true)
    setTestStatus('Checking the connection…')
    try {
      await AppService.TestAIEndpoint()
      setTestStatus('Connection checked. The service accepted the request.')
    } catch (testError) {
      setTestStatus(describeError(testError))
    } finally {
      setBusy(false)
    }
  }

  function selectPreset(preset: string) {
    if (preset === 'openrouter') {
      setEndpointDraft(ONLINE_AI_DEFAULT_ENDPOINT)
      setModelDraft('')
    } else if (preset === 'groq') {
      setEndpointDraft(GROQ_DEFAULT_ENDPOINT)
      setModelDraft('')
    } else if (preset === 'cline') {
      setEndpointDraft(CLINE_DEFAULT_ENDPOINT)
      setModelDraft('')
    }
  }

  const consentLocked = busy || (!consented && (endpointUnsaved || modelMissing))
  const testBlockedReason = !active ? 'Select the online service as the text AI provider first.'
    : endpointUnsaved ? 'Save the connection first.'
    : !consented ? 'Allow sending chat content to this service first.'
    : keyState !== 'saved' ? 'Save an API key first.'
    : modelMissing ? 'Save a model first.'
    : undefined

  return (
    <section className="ai-online-settings">
      <form className="ai-settings-form" aria-label="Online API key" onSubmit={(event) => void saveKey(event)}>
        <h4>OpenRouter / Groq / Cline API key</h4>
        <p className="settings-note">{keyState === 'checking' ? 'Checking the keychain…' : keyState === 'saved' ? `A key is saved for ${onlineServiceLabelForEndpoint(endpoint)} in the OS keychain. It is never shown here.` : `Paste an OpenRouter (sk-or-…), Groq (gsk_…), or Cline (sk_…) token and click Save key — Pinger will detect the service, pick a default model (${OPENROUTER_DEFAULT_MODEL} / ${GROQ_DEFAULT_MODEL}), and enable it automatically.`}</p>
        <label><span>API key</span><input type="password" value={keyDraft} placeholder="sk-or-v1-..., gsk_..., or sk_..." autoComplete="off" spellCheck={false} autoCorrect="off" autoCapitalize="off" onChange={(event) => setKeyDraft(event.target.value)} /></label>
        <div className="ai-settings-actions">
          <button
            className="settings-command"
            type="submit"
            disabled={busy || keyDraft.trim() === ''}
          >Save key</button>
          <button className="settings-command" type="button" disabled={busy || endpointUnsaved || keyState !== 'saved'} onClick={() => void removeKey()}>Remove key</button>
        </div>
        {keyStatus && <p className="settings-note" role="status">{keyStatus}</p>}
      </form>
      <form className="ai-settings-form" aria-label="Online connection settings" onSubmit={(event) => void saveConnection(event)}>
        <h4>Online service</h4>
        <p className="settings-note">Built-in presets for OpenRouter, Groq, and Cline, or enter any OpenAI-compatible HTTPS endpoint and model ID.</p>
        <label><span>Service</span><select aria-label="Online AI service preset" value={presetValue} onChange={(event) => selectPreset(event.target.value)}>
          <option value="openrouter">OpenRouter (openrouter.ai)</option>
          <option value="groq">Groq (api.groq.com)</option>
          <option value="cline">Cline (api.cline.bot)</option>
          <option value="custom">Custom HTTPS endpoint</option>
        </select></label>
        <label><span>Online endpoint</span><input type="url" value={endpointDraft} placeholder={ONLINE_AI_DEFAULT_ENDPOINT} spellCheck={false} autoCorrect="off" autoCapitalize="off" onChange={(event) => setEndpointDraft(event.target.value)} /></label>
        <label><span>Online model{draftDefaultModel ? ' (optional)' : ''}</span><input type="text" value={modelDraft} placeholder={draftDefaultModel ? `${draftDefaultModel} (default)` : 'Model ID, for example provider/model-name'} spellCheck={false} autoCorrect="off" autoCapitalize="off" onChange={(event) => setModelDraft(event.target.value)} /></label>
        <div className="ai-settings-actions">
          <button className="settings-command" type="submit" disabled={busy}>Save connection</button>
        </div>
        {connectionStatus && <p className="settings-note" role="status">{connectionStatus}</p>}
      </form>
      <div className="ai-settings-form ai-online-consent">
        <h4>Sending chat content</h4>
        <label className="ai-consent-option">
          <input type="checkbox" checked={consented} disabled={consentLocked} onChange={(event) => void changeConsent(event.target.checked)} />
          <span>Allow Pinger to send chat content to this online service</span>
        </label>
        {consentStatus && <p className="settings-note" role="status">{consentStatus}</p>}
        <div className="ai-settings-actions">
          <button className="settings-command" type="button" disabled={busy || testBlockedReason !== undefined} title={testBlockedReason} onClick={() => void testConnection()}>Test connection</button>
        </div>
        {testStatus && <p className="settings-note" role="status">{testStatus}</p>}
      </div>
    </section>
  )
}
type FallbackKeyState = 'checking' | 'saved' | 'none'

export function OnlineFallbackSettings({ primaryEndpoint, serialized, onSave }: {
  primaryEndpoint: string
  serialized: string
  onSave: (key: string, value: string) => Promise<boolean>
}) {
  const services = useMemo(() => parseOnlineFallbackServices(serialized), [serialized])
  const [endpointDraft, setEndpointDraft] = useState('')
  const [modelDraft, setModelDraft] = useState('')
  const [keyDraft, setKeyDraft] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [keyChecks, setKeyChecks] = useState<Record<string, FallbackKeyState>>({})

  useEffect(() => {
    let current = true
    void (async () => {
      const next: Record<string, FallbackKeyState> = {}
      for (const service of services) {
        let stored: boolean
        try {
          stored = Boolean(await AppService.OnlineAIKeyStoredForEndpoint(service.endpoint))
        } catch {
          stored = false
        }
        next[service.endpoint] = stored ? 'saved' : 'none'
      }
      if (current) setKeyChecks(next)
    })()
    return () => {
      current = false
    }
    // Only re-check when the saved endpoint list changes; drafts and status must not trigger it.
  }, [serialized, services])

  async function addService(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setStatus('')
    const trimmedEndpoint = endpointDraft.trim()
    if (!validOnlineAIEndpoint(trimmedEndpoint)) {
      setStatus('Not saved. Use an HTTPS endpoint without a username, password, query, or fragment.')
      return
    }
    if (trimmedEndpoint === primaryEndpoint) {
      setStatus('Not saved. This service is already the primary online service.')
      return
    }
    if (services.some((service) => service.endpoint === trimmedEndpoint)) {
      setStatus('Not saved. This endpoint is already a backup service.')
      return
    }
    if (services.length >= MAX_FALLBACK_SERVICES) {
      setStatus(`Not saved. At most ${MAX_FALLBACK_SERVICES} backup services are allowed.`)
      return
    }
    setBusy(true)
    try {
      const trimmedKey = keyDraft.trim()
      if (trimmedKey !== '') {
        await AppService.SetOnlineAIKeyForEndpoint(trimmedEndpoint, trimmedKey)
      }
      const saved = await onSave('ai.online.fallback_services', serializeOnlineFallbackServices([
        ...services,
        { endpoint: trimmedEndpoint, model: modelDraft.trim(), consent: true },
      ]))
      if (saved) {
        setKeyChecks({ ...keyChecks, [trimmedEndpoint]: trimmedKey !== '' ? 'saved' : 'none' })
        setEndpointDraft('')
        setModelDraft('')
        setKeyDraft('')
        setStatus(trimmedKey !== ''
          ? `${onlineServiceLabelForEndpoint(trimmedEndpoint)} added as a backup with its key saved in the OS keychain.`
          : `${onlineServiceLabelForEndpoint(trimmedEndpoint)} added. Save an API key for it so Pinger can use it when the primary service fails.`)
      } else {
        setStatus('Not saved. Try again.')
      }
    } catch (keyError) {
      setStatus(`Not saved. ${describeError(keyError)}`)
    } finally {
      setBusy(false)
    }
  }

  async function toggleConsent(endpoint: string, granted: boolean) {
    setBusy(true)
    setStatus('')
    const saved = await onSave('ai.online.fallback_services', serializeOnlineFallbackServices(
      services.map((service) => service.endpoint === endpoint ? { ...service, consent: granted } : service),
    ))
    if (!saved) setStatus('Not saved. Try again.')
    setBusy(false)
  }

  async function removeService(endpoint: string) {
    setBusy(true)
    setStatus('')
    const saved = await onSave('ai.online.fallback_services', serializeOnlineFallbackServices(
      services.filter((service) => service.endpoint !== endpoint),
    ))
    if (!saved) setStatus('Not saved. Try again.')
    setBusy(false)
  }

  async function saveServiceKey(endpoint: string, key: string) {
    setBusy(true)
    setStatus('')
    try {
      await AppService.SetOnlineAIKeyForEndpoint(endpoint, key)
      setKeyChecks({ ...keyChecks, [endpoint]: 'saved' })
      setStatus(`Key saved in the OS keychain for ${onlineServiceLabelForEndpoint(endpoint)}.`)
    } catch (keyError) {
      setStatus(`Not saved. ${describeError(keyError)}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="ai-settings-form ai-online-fallback" aria-label="Backup AI services" onSubmit={(event) => void addService(event)}>
      <h4>Backup services (failover)</h4>
      <p className="settings-note">When the primary online service fails (network error, rate limit, or server error), Pinger tries these backup services in order. Each backup needs its own API key and its own consent. Pinger never falls back to a local model.</p>
      {services.length === 0
        ? <p className="settings-note">No backup services configured.</p>
        : (
          <ul className="settings-list">
            {services.map((service) => {
              const keyState = keyChecks[service.endpoint] ?? 'checking'
              return (
                <li key={service.endpoint} className="settings-list-item">
                  <div className="account-details">
                    <span>{onlineServiceLabelForEndpoint(service.endpoint)}</span>
                    <strong>{service.model.trim() || defaultOnlineModelForEndpoint(service.endpoint) || 'No model set'}</strong>
                  </div>
                  <span className="settings-note">{service.endpoint} · key: {keyState === 'checking' ? 'checking…' : keyState === 'saved' ? 'saved' : 'none saved'}</span>
                  <label className="ai-consent-option">
                    <input
                      type="checkbox"
                      checked={service.consent}
                      disabled={busy}
                      onChange={(event) => void toggleConsent(service.endpoint, event.target.checked)}
                    />
                    <span>Allow failover to this service</span>
                  </label>
                  {keyState === 'none' && (
                    <button
                      className="settings-command"
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        const key = window.prompt(`API key for ${onlineServiceLabelForEndpoint(service.endpoint)}`)
                        if (key !== null && key.trim() !== '') void saveServiceKey(service.endpoint, key.trim())
                      }}
                    >Save key</button>
                  )}
                  <button className="settings-command" type="button" disabled={busy} onClick={() => void removeService(service.endpoint)}>Remove</button>
                </li>
              )
            })}
          </ul>
        )}
      <label><span>Backup endpoint</span><input type="url" value={endpointDraft} placeholder={GROQ_DEFAULT_ENDPOINT} spellCheck={false} autoCorrect="off" autoCapitalize="off" onChange={(event) => setEndpointDraft(event.target.value)} /></label>
      <label><span>Model (optional)</span><input type="text" value={modelDraft} placeholder="Uses the service default, if known" spellCheck={false} autoCorrect="off" autoCapitalize="off" onChange={(event) => setModelDraft(event.target.value)} /></label>
      <label><span>API key (optional)</span><input type="password" value={keyDraft} placeholder="Key for this service, stored in the OS keychain" autoComplete="off" spellCheck={false} autoCorrect="off" autoCapitalize="off" onChange={(event) => setKeyDraft(event.target.value)} /></label>
      <div className="ai-settings-actions">
        <button className="settings-command" type="submit" disabled={busy || endpointDraft.trim() === '' || services.length >= MAX_FALLBACK_SERVICES}>Add backup service</button>
      </div>
      {status && <p className="settings-note" role="status">{status}</p>}
    </form>
  )
}
