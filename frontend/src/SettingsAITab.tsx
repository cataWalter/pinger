import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { AppService } from '../bindings/mychat/desktop'
import { type Room } from '../bindings/mychat/desktop/models.js'
import { describeError, preferenceBoolean, preferenceString, type PreferenceValues } from './appShared'
import { EMPTY_CHAT_AGENTS, parseChatAgents, serializeChatAgents, type ChatAgentCollection } from './aiPrompts'
import { CLINE_DEFAULT_ENDPOINT, GROQ_DEFAULT_ENDPOINT, GROQ_DEFAULT_MODEL, MAX_FALLBACK_SERVICES, MAX_LOCAL_FALLBACK_ENDPOINTS, ONLINE_AI_DEFAULT_ENDPOINT, OPENROUTER_DEFAULT_MODEL, defaultOnlineModelForEndpoint, detectOnlineEndpointFromKey, isClineEndpoint, isGroqEndpoint, isOpenRouterEndpoint, onlineAIConsented, onlineAIEndpointOf, onlineServiceLabelForEndpoint, parseLocalFallbackEndpoints, parseOnlineFallbackServices, resolveLanguageRoles, serializeLocalFallbackEndpoints, serializeOnlineFallbackServices, textAIConfigured, textAIProviderOf, validLocalAIEndpoint, validOnlineAIEndpoint } from './aiSettings'
import { LanguageSettings } from './LanguageSettings'
import { AIPromptSettings } from './AIPromptSettings'
import LocalAIAgentSettings from './LocalAIAgentSettings'
import { PreferenceToggle, SettingsAdvanced, SettingsSection } from './SettingsControls'

type AISettingsTabProps = {
  preferences: PreferenceValues
  rooms: Room[]
  onPreferenceChange: (key: string, value: boolean | string) => Promise<boolean>
  onPreferencesChange: (entries: Record<string, string>) => Promise<boolean>
}

export function AISettingsTab({ preferences, rooms, onPreferenceChange, onPreferencesChange }: AISettingsTabProps) {
  const localAIAgents = useMemo<ChatAgentCollection>(() => parseChatAgents(preferenceString(preferences, 'ai.local_agents', JSON.stringify(EMPTY_CHAT_AGENTS))), [preferences])
  const textProvider = textAIProviderOf(preferences)

  return (
    <SettingsSection title="AI" description="Choose where text AI runs, then configure the local endpoint and the instructions and tuning for each AI feature. AI replies are drafts and are never sent automatically.">
      <div className="integration-status" aria-label="AI status">
        <div className="account-details"><span>Text AI</span><strong>{textProvider === 'online' ? 'Online service' : 'Local model'}</strong></div>
        <div className="account-details"><span>Status</span><strong>{textAIConfigured(preferences) ? 'Ready' : 'Not set up'}</strong></div>
      </div>
      <div className="ai-settings-form ai-provider-settings">
        <h4>Text AI provider</h4>
        <p className="settings-note">Replies, the Language Tutor, and chat goals use this provider. Language detection, voice transcription, and image generation always stay on this computer.</p>
        <label><span>Provider</span><select aria-label="Text AI provider" value={textProvider} onChange={(event) => void onPreferenceChange('ai.provider', event.target.value)}>
          <option value="local">Local model on this computer</option>
          <option value="online">Online service (OpenRouter, Groq, Cline, and compatible)</option>
        </select></label>
      </div>
      <LocalAISettings
        active={textProvider === 'local'}
        endpoint={preferenceString(preferences, 'ai.endpoint', '')}
        model={preferenceString(preferences, 'ai.model', '')}
        transcriptionModel={preferenceString(preferences, 'ai.transcription_model', '')}
        thinkingLevel={preferenceString(preferences, 'ai.thinking_level', 'none')}
        onSave={onPreferenceChange}
      />
      <LocalFallbackSettings
        primaryEndpoint={preferenceString(preferences, 'ai.endpoint', '')}
        serialized={preferenceString(preferences, 'ai.local.fallback_endpoints', '')}
        onSave={onPreferenceChange}
      />
      <OnlineAISettings
        active={textProvider === 'online'}
        endpoint={onlineAIEndpointOf(preferences)}
        model={preferenceString(preferences, 'ai.online.model', '')}
        consented={onlineAIConsented(preferences)}
        onSave={onPreferenceChange}
      />
      <OnlineFallbackSettings
        primaryEndpoint={onlineAIEndpointOf(preferences)}
        serialized={preferenceString(preferences, 'ai.online.fallback_services', '')}
        onSave={onPreferenceChange}
      />
      <SettingsAdvanced description="Local image generation: model paths, size, and sampling.">
        <ImageGenerationSettings
          binaryPath={preferenceString(preferences, 'ai.image.binary_path', '')}
          modelPath={preferenceString(preferences, 'ai.image.model_path', '')}
          idleMinutes={preferenceString(preferences, 'ai.image.idle_minutes', '3')}
          size={preferenceString(preferences, 'ai.image.size', '512x512')}
          steps={preferenceString(preferences, 'ai.image.steps', '')}
          guidanceScale={preferenceString(preferences, 'ai.image.cfg_scale', '')}
          sampler={preferenceString(preferences, 'ai.image.sampler', '')}
          negativePrompt={preferenceString(preferences, 'ai.image.negative_prompt', '')}
          onSave={onPreferenceChange}
        />
      </SettingsAdvanced>
      <LocalAIAgentSettings agents={localAIAgents} onSave={(collection) => onPreferenceChange('ai.local_agents', serializeChatAgents(collection))} />
      <PreferenceToggle label="Detect the learning language of unarchived chats automatically (local model only)" checked={preferenceBoolean(preferences, 'ai.detect_chat_language')} onChange={(value) => onPreferenceChange('ai.detect_chat_language', value)} />
      <LanguageSettings roles={resolveLanguageRoles(preferences)} preferences={preferences} rooms={rooms} onPreferencesChange={onPreferencesChange} />
      <AIPromptSettings preferences={preferences} onSave={onPreferenceChange} />
    </SettingsSection>
  )
}

function LocalAISettings({ active, endpoint, model, transcriptionModel, thinkingLevel, onSave }: {
  active: boolean
  endpoint: string
  model: string
  transcriptionModel: string
  thinkingLevel: string
  onSave: (key: string, value: string) => Promise<boolean>
}) {
  const [endpointDraft, setEndpointDraft] = useState(endpoint)
  const [modelDraft, setModelDraft] = useState(model)
  const [transcriptionModelDraft, setTranscriptionModelDraft] = useState(transcriptionModel)
  const [thinkingLevelDraft, setThinkingLevelDraft] = useState(thinkingLevel)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const endpointUnsaved = endpointDraft.trim() !== endpoint

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setStatus('')
    let saved = await onSave('ai.endpoint', endpointDraft.trim())
    if (saved) saved = await onSave('ai.model', modelDraft.trim())
    if (saved) saved = await onSave('ai.thinking_level', thinkingLevelDraft)
    if (saved) saved = await onSave('ai.transcription_model', transcriptionModelDraft.trim())
    setStatus(saved ? 'AI settings saved.' : 'Not saved. Use a localhost HTTP URL without a path, such as http://localhost:8080.')
    setBusy(false)
  }

  async function testEndpoint() {
    setBusy(true)
    setStatus('Checking the endpoint…')
    try {
      await AppService.TestAIEndpoint()
      setStatus('Model is loaded and ready.')
    } catch (testError) {
      setStatus(describeError(testError))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="ai-settings-form ai-local-settings" onSubmit={(event) => void saveSettings(event)}>
      <h4>Local model</h4>
      <p className="settings-note">Use a llama-server or other OpenAI-compatible server on this computer, such as <code>http://localhost:8080</code>. Pinger accepts only localhost or loopback addresses here. Voice transcription (<code>/v1/audio/transcriptions</code>) uses this endpoint too, so audio stays on this computer. Results are suggestions and no Matrix message is sent automatically.</p>
      <label><span>Endpoint</span><input type="url" value={endpointDraft} placeholder="http://localhost:8080" spellCheck={false} autoCorrect="off" autoCapitalize="off" onChange={(event) => setEndpointDraft(event.target.value)} /></label>
      <label><span>Model name (optional)</span><input type="text" value={modelDraft} placeholder="Uses the loaded model" spellCheck={false} autoCorrect="off" autoCapitalize="off" onChange={(event) => setModelDraft(event.target.value)} /></label>
      <label><span>Thinking level</span><select aria-label="Model thinking level" value={thinkingLevelDraft} onChange={(event) => setThinkingLevelDraft(event.target.value)}>
        <option value="none">None</option>
        <option value="low">Low</option>
        <option value="medium">Medium</option>
        <option value="high">High</option>
      </select></label>
      <p className="settings-note">Gemma 4 12B supports thinking on or off; Low, Medium, and High all enable its model-default thinking. Other chat templates may honor the selected level. Thinking uses the response token budget.</p>
      <label><span>Transcription model (optional)</span><input type="text" value={transcriptionModelDraft} placeholder="Uses the model above" spellCheck={false} autoCorrect="off" autoCapitalize="off" onChange={(event) => setTranscriptionModelDraft(event.target.value)} /></label>
      <div className="ai-settings-actions">
        <button className="settings-command" type="submit" disabled={busy}>Save</button>
        {active && (
          <button
            className="settings-command"
            type="button"
            disabled={busy || !endpoint || endpointUnsaved}
            title={endpointUnsaved ? 'Save the endpoint before testing' : undefined}
            onClick={() => void testEndpoint()}
          >Test endpoint</button>
        )}
      </div>
      {status && <p className="settings-note" role="status">{status}</p>}
    </form>
  )
}

type LocalEndpointHealth = {
  status: string
  failureCount: number
}

const localHealthLabels: Record<string, string> = {
  healthy: 'Healthy',
  degraded: 'Recent failures',
  cooldown: 'Paused after repeated failures',
  unknown: 'Not checked yet',
  invalid: 'Invalid endpoint',
}

function localHealthText(entry: LocalEndpointHealth | undefined) {
  if (!entry) return 'Checking…'
  const label = localHealthLabels[entry.status] ?? entry.status
  return entry.status === 'degraded' || entry.status === 'cooldown' ? `${label} (${entry.failureCount} failures)` : label
}

// loadLocalEndpointHealth returns health keyed by the raw endpoint string, mapped by index from the backend response.
async function loadLocalEndpointHealth(endpoints: string[]): Promise<Record<string, LocalEndpointHealth>> {
  if (endpoints.length === 0) return {}
  try {
    const statuses = (await AppService.LocalAIEndpointHealth(endpoints)) ?? []
    const next: Record<string, LocalEndpointHealth> = {}
    endpoints.forEach((endpoint, index) => {
      const entry = statuses[index]
      if (entry) next[endpoint] = { status: entry.status, failureCount: entry.failureCount }
    })
    return next
  } catch {
    return {}
  }
}

// Backup local servers are localhost-only, so this editor never sends content online.
function LocalFallbackSettings({ primaryEndpoint, serialized, onSave }: {
  primaryEndpoint: string
  serialized: string
  onSave: (key: string, value: string) => Promise<boolean>
}) {
  const endpoints = useMemo(() => parseLocalFallbackEndpoints(serialized), [serialized])
  const primary = primaryEndpoint.trim()
  const rows = primary === '' ? endpoints.map((entry) => entry.endpoint) : [primary, ...endpoints.map((entry) => entry.endpoint)]
  const rowsKey = rows.join('\n')
  const [endpointDraft, setEndpointDraft] = useState('')
  const [modelDraft, setModelDraft] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [health, setHealth] = useState<Record<string, LocalEndpointHealth>>({})

  useEffect(() => {
    let current = true
    void loadLocalEndpointHealth(rowsKey === '' ? [] : rowsKey.split('\n')).then((next) => {
      if (current) setHealth(next)
    })
    return () => {
      current = false
    }
    // Re-check only when the configured servers change; drafts and status must not trigger it.
  }, [rowsKey])

  async function addEndpoint(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setStatus('')
    const trimmedEndpoint = endpointDraft.trim()
    if (!validLocalAIEndpoint(trimmedEndpoint)) {
      setStatus('Not saved. Use a localhost HTTP URL without a path, such as http://localhost:8081.')
      return
    }
    if (trimmedEndpoint === primary) {
      setStatus('Not saved. This server is already the primary local model.')
      return
    }
    if (endpoints.some((entry) => entry.endpoint === trimmedEndpoint)) {
      setStatus('Not saved. This endpoint is already a backup server.')
      return
    }
    if (endpoints.length >= MAX_LOCAL_FALLBACK_ENDPOINTS) {
      setStatus(`Not saved. At most ${MAX_LOCAL_FALLBACK_ENDPOINTS} backup servers are allowed.`)
      return
    }
    setBusy(true)
    const saved = await onSave('ai.local.fallback_endpoints', serializeLocalFallbackEndpoints([
      ...endpoints,
      { endpoint: trimmedEndpoint, model: modelDraft.trim() },
    ]))
    if (saved) {
      setEndpointDraft('')
      setModelDraft('')
      setStatus(`${trimmedEndpoint} added as a backup server. Use Test server to check it.`)
    } else {
      setStatus('Not saved. Try again.')
    }
    setBusy(false)
  }

  async function removeEndpoint(endpoint: string) {
    setBusy(true)
    setStatus('')
    const saved = await onSave('ai.local.fallback_endpoints', serializeLocalFallbackEndpoints(
      endpoints.filter((entry) => entry.endpoint !== endpoint),
    ))
    if (!saved) setStatus('Not saved. Try again.')
    setBusy(false)
  }

  async function testEndpoint(endpoint: string) {
    setBusy(true)
    setStatus(`Checking ${endpoint}…`)
    try {
      await AppService.TestLocalAIEndpoint(endpoint)
      setStatus(`${endpoint} is loaded and ready.`)
    } catch (testError) {
      setStatus(describeError(testError))
    } finally {
      setHealth(await loadLocalEndpointHealth(rows))
      setBusy(false)
    }
  }

  return (
    <form className="ai-settings-form ai-local-fallback" aria-label="Backup local AI servers" onSubmit={(event) => void addEndpoint(event)}>
      <h4>Local servers (failover)</h4>
      <p className="settings-note">When the local model fails, Pinger tries these servers in order. Each one must run on this computer (localhost or a loopback address). Pinger never sends local AI content to an online service.</p>
      <ul className="settings-list" aria-label="Local AI servers">
        {primary !== '' && (
          <li className="settings-list-item">
            <div className="account-details"><span>Primary</span><strong>{primary}</strong></div>
            <span className="settings-note">{localHealthText(health[primary])}</span>
            <button className="settings-command" type="button" disabled={busy} onClick={() => void testEndpoint(primary)}>Test server</button>
          </li>
        )}
        {endpoints.map((entry) => (
          <li key={entry.endpoint} className="settings-list-item">
            <div className="account-details"><span>Backup</span><strong>{entry.model || 'Uses the primary model name'}</strong></div>
            <span className="settings-note">{entry.endpoint} · {localHealthText(health[entry.endpoint])}</span>
            <button className="settings-command" type="button" disabled={busy} onClick={() => void testEndpoint(entry.endpoint)}>Test server</button>
            <button className="settings-command" type="button" disabled={busy} onClick={() => void removeEndpoint(entry.endpoint)}>Remove</button>
          </li>
        ))}
      </ul>
      {endpoints.length === 0 && <p className="settings-note">No backup servers configured.</p>}
      <label><span>Backup endpoint</span><input type="url" value={endpointDraft} placeholder="http://localhost:8081" spellCheck={false} autoCorrect="off" autoCapitalize="off" onChange={(event) => setEndpointDraft(event.target.value)} /></label>
      <label><span>Model name (optional)</span><input type="text" value={modelDraft} placeholder="Uses the primary model name" spellCheck={false} autoCorrect="off" autoCapitalize="off" onChange={(event) => setModelDraft(event.target.value)} /></label>
      <div className="ai-settings-actions">
        <button className="settings-command" type="submit" disabled={busy || endpointDraft.trim() === '' || endpoints.length >= MAX_LOCAL_FALLBACK_ENDPOINTS}>Add backup server</button>
      </div>
      {status && <p className="settings-note" role="status">{status}</p>}
    </form>
  )
}

type OnlineKeyState = 'checking' | 'saved' | 'none'

function OnlineAISettings({ active, endpoint, model, consented, onSave }: {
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

function OnlineFallbackSettings({ primaryEndpoint, serialized, onSave }: {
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

const imageIdleMinuteOptions = ['1', '3', '5', '10', '30']
const imageSizeOptions = ['512x512', '512x768', '768x512', '768x768', '768x1024', '1024x768', '1024x1024']
// An empty value means the engine's own default, which is what Pinger sends when the preference is unset.
const imageStepOptions = ['', '4', '8', '12', '20', '30', '40']
const imageGuidanceOptions = ['', '1', '3', '5', '7', '9']
const imageSamplerOptions = ['', 'euler', 'euler_a', 'heun', 'dpm2', 'dpm++2m', 'lcm']

function ImageGenerationSettings({ binaryPath, modelPath, idleMinutes, size, steps, guidanceScale, sampler, negativePrompt, onSave }: {
  binaryPath: string
  modelPath: string
  idleMinutes: string
  size: string
  steps: string
  guidanceScale: string
  sampler: string
  negativePrompt: string
  onSave: (key: string, value: string) => Promise<boolean>
}) {
  const [binaryDraft, setBinaryDraft] = useState(binaryPath)
  const [modelDraft, setModelDraft] = useState(modelPath)
  const [idleDraft, setIdleDraft] = useState(idleMinutes || '3')
  const [sizeDraft, setSizeDraft] = useState(size || '512x512')
  const [stepsDraft, setStepsDraft] = useState(steps)
  const [guidanceDraft, setGuidanceDraft] = useState(guidanceScale)
  const [samplerDraft, setSamplerDraft] = useState(sampler)
  const [negativeDraft, setNegativeDraft] = useState(negativePrompt)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setStatus('')
    let saved = await onSave('ai.image.binary_path', binaryDraft.trim())
    if (saved) saved = await onSave('ai.image.model_path', modelDraft.trim())
    if (saved) saved = await onSave('ai.image.idle_minutes', idleDraft)
    if (saved) saved = await onSave('ai.image.size', sizeDraft)
    if (saved) saved = await onSave('ai.image.steps', stepsDraft)
    if (saved) saved = await onSave('ai.image.cfg_scale', guidanceDraft)
    if (saved) saved = await onSave('ai.image.sampler', samplerDraft)
    if (saved) saved = await onSave('ai.image.negative_prompt', negativeDraft.trim())
    setStatus(saved ? 'Image settings saved.' : 'Not saved. Check the values; paths must be absolute.')
    setBusy(false)
  }

  return (
    <form className="ai-settings-form" aria-label="Image generation settings" onSubmit={(event) => void saveSettings(event)}>
      <h4>Image generation</h4>
      <p className="settings-note">Generate images in the local AI chat with a stable-diffusion.cpp <code>sd-server</code> that you install yourself, along with its model checkpoint. Pinger starts the engine on 127.0.0.1 when you press Generate image, stops it after the idle timeout, and sends prompts only to that local process.</p>
      <label><span>Image engine binary</span><input type="text" value={binaryDraft} placeholder="/path/to/sd-server" spellCheck={false} autoCorrect="off" autoCapitalize="off" onChange={(event) => setBinaryDraft(event.target.value)} /></label>
      <label><span>Image model checkpoint</span><input type="text" value={modelDraft} placeholder="/path/to/model.safetensors" spellCheck={false} autoCorrect="off" autoCapitalize="off" onChange={(event) => setModelDraft(event.target.value)} /></label>
      <label><span>Stop after idle</span><select aria-label="Image engine idle timeout" value={idleDraft} onChange={(event) => setIdleDraft(event.target.value)}>
        {imageIdleMinuteOptions.map((minutes) => <option key={minutes} value={minutes}>{minutes === '1' ? '1 minute' : `${minutes} minutes`}</option>)}
      </select></label>
      <label><span>Image size</span><select aria-label="Image size" value={sizeDraft} onChange={(event) => setSizeDraft(event.target.value)}>
        {imageSizeOptions.map((option) => <option key={option} value={option}>{option}</option>)}
      </select></label>
      <label><span>Sampling steps</span><select aria-label="Image steps" value={stepsDraft} onChange={(event) => setStepsDraft(event.target.value)}>
        {imageStepOptions.map((option) => <option key={option || 'default'} value={option}>{option === '' ? 'Default (20)' : `${option} steps`}</option>)}
      </select></label>
      <label><span>Guidance scale</span><select aria-label="Image guidance scale" value={guidanceDraft} onChange={(event) => setGuidanceDraft(event.target.value)}>
        {imageGuidanceOptions.map((option) => <option key={option || 'default'} value={option}>{option === '' ? 'Default' : option}</option>)}
      </select></label>
      <label><span>Sampler</span><select aria-label="Image sampler" value={samplerDraft} onChange={(event) => setSamplerDraft(event.target.value)}>
        {imageSamplerOptions.map((option) => <option key={option || 'default'} value={option}>{option === '' ? 'Model default' : option}</option>)}
      </select></label>
      <label><span>Default negative prompt</span><textarea rows={2} maxLength={1000} value={negativeDraft} placeholder="Things to avoid in every image" spellCheck={false} onChange={(event) => setNegativeDraft(event.target.value)} /></label>
      <div className="ai-settings-actions">
        <button className="settings-command" type="submit" disabled={busy}>Save image settings</button>
      </div>
      {status && <p className="settings-note" role="status">{status}</p>}
    </form>
  )
}
