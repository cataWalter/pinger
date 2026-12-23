import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { AppService } from '../bindings/mychat/desktop'
import './i18n'
import { describeError } from './appShared'
import { MAX_LOCAL_FALLBACK_ENDPOINTS, parseLocalFallbackEndpoints, serializeLocalFallbackEndpoints, validLocalAIEndpoint } from './aiSettings'

export function LocalAISettings({ endpoint, model, transcriptionModel, thinkingLevel, onSave }: {
  endpoint: string
  model: string
  transcriptionModel: string
  thinkingLevel: string
  onSave: (key: string, value: string) => Promise<boolean>
}) {
  const { t } = useTranslation()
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
    setStatus(t(saved ? 'settingsAI.local.saved' : 'settingsAI.local.invalid'))
    setBusy(false)
  }

  async function testEndpoint() {
    setBusy(true)
    setStatus(t('settingsAI.local.checking'))
    try {
      await AppService.TestAIEndpoint()
      setStatus(t('settingsAI.local.modelReady'))
    } catch (testError) {
      setStatus(describeError(testError))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="ai-settings-form ai-local-settings" onSubmit={(event) => void saveSettings(event)}>
      <h4>{t('settingsAI.local.title')}</h4>
      <p className="settings-note">{t('settingsAI.local.note')}</p>
      <label><span>{t('settingsAI.local.endpoint')}</span><input type="url" value={endpointDraft} placeholder="http://localhost:8080" spellCheck={false} autoCorrect="off" autoCapitalize="off" onChange={(event) => setEndpointDraft(event.target.value)} /></label>
      <label><span>{t('settingsAI.local.model')}</span><input type="text" value={modelDraft} placeholder={t('settingsAI.local.loadedModel')} spellCheck={false} autoCorrect="off" autoCapitalize="off" onChange={(event) => setModelDraft(event.target.value)} /></label>
      <label><span>{t('settingsAI.local.thinking')}</span><select aria-label={t('settingsAI.local.thinkingAria')} value={thinkingLevelDraft} onChange={(event) => setThinkingLevelDraft(event.target.value)}>
        <option value="none">{t('settingsAI.local.thinkingNone')}</option>
        <option value="low">{t('settingsAI.local.thinkingLow')}</option>
        <option value="medium">{t('settingsAI.local.thinkingMedium')}</option>
        <option value="high">{t('settingsAI.local.thinkingHigh')}</option>
      </select></label>
      <p className="settings-note">{t('settingsAI.local.thinkingNote')}</p>
      <label><span>{t('settingsAI.local.transcriptionModel')}</span><input type="text" value={transcriptionModelDraft} placeholder={t('settingsAI.local.modelAbove')} spellCheck={false} autoCorrect="off" autoCapitalize="off" onChange={(event) => setTranscriptionModelDraft(event.target.value)} /></label>
      <div className="ai-settings-actions">
        <button className="settings-command" type="submit" disabled={busy}>{t('settingsAI.local.save')}</button>
        <button
          className="settings-command"
          type="button"
          disabled={busy || !endpoint || endpointUnsaved}
          title={endpointUnsaved ? t('settingsAI.local.saveBeforeTest') : undefined}
          onClick={() => void testEndpoint()}
        >{t('settingsAI.local.test')}</button>
      </div>
      {status && <p className="settings-note" role="status">{status}</p>}
    </form>
  )
}
type LocalEndpointHealth = {
  status: string
  failureCount: number
}

function localHealthText(entry: LocalEndpointHealth | undefined, t: TFunction) {
  if (!entry) return t('settingsAI.fallback.checking')
  const labelKey = ['healthy', 'degraded', 'cooldown', 'unknown', 'invalid'].includes(entry.status)
    ? `settingsAI.fallback.${entry.status}`
    : null
  const label = labelKey ? t(labelKey) : entry.status
  return entry.status === 'degraded' || entry.status === 'cooldown'
    ? `${label} (${t('settingsAI.fallback.failures', { count: entry.failureCount })})`
    : label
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
  const { t } = useTranslation()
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
      setStatus(t('settingsAI.fallback.invalidEndpoint'))
      return
    }
    if (trimmedEndpoint === primary) {
      setStatus(t('settingsAI.fallback.alreadyPrimary'))
      return
    }
    if (endpoints.some((entry) => entry.endpoint === trimmedEndpoint)) {
      setStatus(t('settingsAI.fallback.alreadyBackup'))
      return
    }
    if (endpoints.length >= MAX_LOCAL_FALLBACK_ENDPOINTS) {
      setStatus(t('settingsAI.fallback.limit', { count: MAX_LOCAL_FALLBACK_ENDPOINTS }))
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
      setStatus(t('settingsAI.fallback.added', { endpoint: trimmedEndpoint }))
    } else {
      setStatus(t('settingsAI.fallback.notSaved'))
    }
    setBusy(false)
  }

  async function removeEndpoint(endpoint: string) {
    setBusy(true)
    setStatus('')
    const saved = await onSave('ai.local.fallback_endpoints', serializeLocalFallbackEndpoints(
      endpoints.filter((entry) => entry.endpoint !== endpoint),
    ))
    if (!saved) setStatus(t('settingsAI.fallback.notSaved'))
    setBusy(false)
  }

  async function testEndpoint(endpoint: string) {
    setBusy(true)
    setStatus(t('settingsAI.fallback.checkingServer', { endpoint }))
    try {
      await AppService.TestLocalAIEndpoint(endpoint)
      setStatus(t('settingsAI.fallback.serverReady', { endpoint }))
    } catch (testError) {
      setStatus(describeError(testError))
    } finally {
      setHealth(await loadLocalEndpointHealth(rows))
      setBusy(false)
    }
  }

  return (
    <form className="ai-settings-form ai-local-fallback" aria-label={t('settingsAI.fallback.formLabel')} onSubmit={(event) => void addEndpoint(event)}>
      <h4>{t('settingsAI.fallback.title')}</h4>
      <p className="settings-note">{t('settingsAI.fallback.note')}</p>
      <ul className="settings-list" aria-label={t('settingsAI.fallback.listLabel')}>
        {primary !== '' && (
          <li className="settings-list-item">
            <div className="account-details"><span>{t('settingsAI.fallback.primary')}</span><strong>{primary}</strong></div>
            <span className="settings-note">{localHealthText(health[primary], t)}</span>
            <button className="settings-command" type="button" disabled={busy} onClick={() => void testEndpoint(primary)}>{t('settingsAI.fallback.test')}</button>
          </li>
        )}
        {endpoints.map((entry) => (
          <li key={entry.endpoint} className="settings-list-item">
            <div className="account-details"><span>{t('settingsAI.fallback.backup')}</span><strong>{entry.model || t('settingsAI.fallback.primaryModel')}</strong></div>
            <span className="settings-note">{entry.endpoint} · {localHealthText(health[entry.endpoint], t)}</span>
            <button className="settings-command" type="button" disabled={busy} onClick={() => void testEndpoint(entry.endpoint)}>{t('settingsAI.fallback.test')}</button>
            <button className="settings-command" type="button" disabled={busy} onClick={() => void removeEndpoint(entry.endpoint)}>{t('settingsAI.fallback.remove')}</button>
          </li>
        ))}
      </ul>
      {endpoints.length === 0 && <p className="settings-note">{t('settingsAI.fallback.none')}</p>}
      <label><span>{t('settingsAI.fallback.endpoint')}</span><input type="url" value={endpointDraft} placeholder="http://localhost:8081" spellCheck={false} autoCorrect="off" autoCapitalize="off" onChange={(event) => setEndpointDraft(event.target.value)} /></label>
      <label><span>{t('settingsAI.fallback.model')}</span><input type="text" value={modelDraft} placeholder={t('settingsAI.fallback.primaryModel')} spellCheck={false} autoCorrect="off" autoCapitalize="off" onChange={(event) => setModelDraft(event.target.value)} /></label>
      <div className="ai-settings-actions">
        <button className="settings-command" type="submit" disabled={busy || endpointDraft.trim() === '' || endpoints.length >= MAX_LOCAL_FALLBACK_ENDPOINTS}>{t('settingsAI.fallback.add')}</button>
      </div>
      {status && <p className="settings-note" role="status">{status}</p>}
    </form>
  )
}
