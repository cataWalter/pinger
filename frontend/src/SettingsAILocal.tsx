import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { AppService } from '../bindings/mychat/desktop'
import { describeError } from './appShared'
import { MAX_LOCAL_FALLBACK_ENDPOINTS, parseLocalFallbackEndpoints, serializeLocalFallbackEndpoints, validLocalAIEndpoint } from './aiSettings'

export function LocalAISettings({ active, endpoint, model, transcriptionModel, thinkingLevel, onSave }: {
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
export function LocalFallbackSettings({ primaryEndpoint, serialized, onSave }: {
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
