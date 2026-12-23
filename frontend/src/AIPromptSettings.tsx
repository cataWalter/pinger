import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { AppService } from '../bindings/mychat/desktop'
import './i18n'
import type { AIFeatureDefault } from '../bindings/mychat/desktop/models.js'
import {
  AI_FEATURE_SPECS,
  AI_MAX_TOKENS_LIMIT,
  AI_PROMPT_MAX_CHARACTERS,
  AI_TEMPERATURE_MAX,
  AI_TEMPERATURE_MIN,
  aiFeatureDraftFromTuning,
  aiFeaturePreferenceEntries,
  aiFeatureResetEntries,
  tuningFromPreferences,
  validateAIFeatureDraft,
  type AIFeatureDraft,
  type AIFeatureTuning,
} from './aiSettings'
import { ErrorNotice } from './ErrorNotice'

type PromptCard = {
  id: string
  label: string
  description: string
  placeholders: string[]
  fixedRules: string
  defaults: AIFeatureTuning
}

type PromptGroup = {
  title: string
  cards: PromptCard[]
}

// Feature ids listed here appear under their group title; any other feature appears under Other.
const PROMPT_GROUPS: { titleKey: string, ids: string[] }[] = [
  { titleKey: 'aiPanels.prompts.writing', ids: ['ask_ai', 'local_chat', 'agent', 'draft_reply', 'continue_conversation', 'rewrite', 'shorten', 'suggested_replies', 'improve_draft'] },
  { titleKey: 'aiPanels.prompts.understanding', ids: ['explain', 'summarize', 'topics', 'conversation_analysis', 'language_tutor'] },
]

function groupPromptCards(cards: PromptCard[]): PromptGroup[] {
  const byID = new Map(cards.map((card) => [card.id, card]))
  const placed = new Set<string>()
  const groups = PROMPT_GROUPS.map((group) => ({
    title: group.titleKey,
    cards: group.ids.flatMap((id) => {
      const card = byID.get(id)
      if (!card) return []
      placed.add(id)
      return [card]
    }),
  }))
  groups.push({ title: 'aiPanels.prompts.other', cards: cards.filter((card) => !placed.has(card.id)) })
  return groups.filter((group) => group.cards.length > 0)
}

type SaveSetting = (key: string, value: boolean | string) => Promise<boolean>

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function AIPromptCard({ card, tuning, onSave }: {
  card: PromptCard
  tuning: AIFeatureTuning
  onSave: SaveSetting
}) {
  const { t } = useTranslation()
  const { prompt: savedPrompt, temperature: savedTemperature, maxTokens: savedMaxTokens } = tuning
  const [draft, setDraft] = useState<AIFeatureDraft>(() => aiFeatureDraftFromTuning(tuning))
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const customized = tuning.prompt !== card.defaults.prompt.trim()
    || tuning.temperature !== card.defaults.temperature
    || tuning.maxTokens !== card.defaults.maxTokens

  // Reset the draft only when the saved values change, so unrelated re-renders keep unsaved edits.
  useEffect(() => {
    setDraft(aiFeatureDraftFromTuning({ prompt: savedPrompt, temperature: savedTemperature, maxTokens: savedMaxTokens }))
  }, [savedPrompt, savedTemperature, savedMaxTokens])

  function updateDraft(field: keyof AIFeatureDraft, value: string) {
    setDraft((current) => ({ ...current, [field]: value }))
    setStatus('')
  }

  async function saveCard(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const problem = validateAIFeatureDraft(draft)
    if (problem) {
      setError(problem)
      setStatus('')
      return
    }
    setError('')
    setBusy(true)
    let saved = true
    for (const [key, value] of aiFeaturePreferenceEntries(card.id, draft, card.defaults)) {
      saved = await onSave(key, value)
      if (!saved) break
    }
    setBusy(false)
    setStatus(t(saved ? 'aiPanels.prompts.saved' : 'aiPanels.prompts.notSaved'))
  }

  async function resetCard() {
    setError('')
    setBusy(true)
    let saved = true
    for (const [key, value] of aiFeatureResetEntries(card.id)) {
      saved = await onSave(key, value)
      if (!saved) break
    }
    setBusy(false)
    setDraft(aiFeatureDraftFromTuning(card.defaults))
    setStatus(t(saved ? 'aiPanels.prompts.restored' : 'aiPanels.prompts.notRestored'))
  }

  return (
    <details className="ai-prompt-card" data-ai-feature={card.id}>
      <summary>
        <span className="ai-prompt-card-title">{card.label}</span>
        {customized && <span className="ai-prompt-card-badge">{t('aiPanels.prompts.customized')}</span>}
      </summary>
      <form className="ai-prompt-card-body" noValidate onSubmit={(event) => void saveCard(event)}>
        <p className="settings-note">{card.description}</p>
        {card.placeholders.length > 0 && <p className="settings-note">{t('aiPanels.prompts.placeholders', { items: card.placeholders.join(', ') })}</p>}
        <label>
          <span>{t('aiPanels.prompts.instructions')}</span>
          <textarea
            rows={5}
            spellCheck={false}
            autoCorrect="off"
            autoCapitalize="off"
            maxLength={AI_PROMPT_MAX_CHARACTERS}
            value={draft.prompt}
            placeholder={card.defaults.prompt}
            onChange={(event) => updateDraft('prompt', event.target.value)}
          />
        </label>
        <div className="ai-prompt-card-numbers">
          <label>
            <span>{t('aiPanels.prompts.temperature')}</span>
            <input
              type="number"
              min={AI_TEMPERATURE_MIN}
              max={AI_TEMPERATURE_MAX}
              step={0.05}
              value={draft.temperature}
              placeholder={t('aiPanels.prompts.defaultValue', { value: card.defaults.temperature })}
              onChange={(event) => updateDraft('temperature', event.target.value)}
            />
          </label>
          <label>
            <span>{t('aiPanels.prompts.maxTokens')}</span>
            <input
              type="number"
              min={0}
              max={AI_MAX_TOKENS_LIMIT}
              step={1}
              value={draft.maxTokens}
              placeholder={card.defaults.maxTokens > 0 ? t('aiPanels.prompts.defaultValue', { value: card.defaults.maxTokens }) : t('aiPanels.prompts.noLimit')}
              onChange={(event) => updateDraft('maxTokens', event.target.value)}
            />
          </label>
        </div>
        <p className="settings-note">{t('aiPanels.prompts.blankHelp', { minimum: AI_TEMPERATURE_MIN, maximum: AI_TEMPERATURE_MAX, limit: AI_MAX_TOKENS_LIMIT })}</p>
        {card.fixedRules && <p className="settings-note ai-prompt-fixed-rules">{t('aiPanels.prompts.fixedRules', { rules: card.fixedRules })}</p>}
        {error && <ErrorNotice message={error} onDismiss={() => setError('')} />}
        <div className="ai-settings-actions">
          <button className="settings-command" type="submit" disabled={busy}>{t('aiPanels.prompts.save')}</button>
          <button className="settings-command" type="button" disabled={busy} onClick={() => void resetCard()}>{t('aiPanels.prompts.reset')}</button>
        </div>
        {status && <p className="settings-note" role="status">{status}</p>}
      </form>
    </details>
  )
}

export function AIPromptSettings({ preferences, onSave }: {
  preferences: Readonly<Record<string, unknown>>
  onSave: SaveSetting
}) {
  const { t } = useTranslation()
  const [backendDefaults, setBackendDefaults] = useState<AIFeatureDefault[] | null>(null)
  const [loadError, setLoadError] = useState('')

  useEffect(() => {
    let active = true
    // Promise.resolve keeps a synchronous failure inside the same error path.
    Promise.resolve()
      .then(() => AppService.AIFeatureDefaults())
      .then((defaults) => {
        if (active) setBackendDefaults(defaults ?? [])
      })
      .catch((error: unknown) => {
        if (active) setLoadError(errorMessage(error))
      })
    return () => {
      active = false
    }
  }, [])

  const cards = useMemo<PromptCard[]>(() => [
    ...AI_FEATURE_SPECS.map((spec) => ({
      id: spec.id,
      label: t(`aiPanels.features.${spec.id}.label`, { defaultValue: spec.label }),
      description: t(`aiPanels.features.${spec.id}.description`, { defaultValue: spec.description }),
      placeholders: spec.placeholders,
      fixedRules: spec.fixedRules,
      defaults: { prompt: spec.prompt, temperature: spec.temperature, maxTokens: spec.maxTokens },
    })),
    ...(backendDefaults ?? []).map((item) => ({
      id: item.id,
      label: item.label,
      description: item.description,
      placeholders: [],
      fixedRules: '',
      defaults: { prompt: item.prompt, temperature: item.temperature, maxTokens: item.maxTokens },
    })),
  ], [backendDefaults, t])

  const groups = useMemo(() => groupPromptCards(cards), [cards])

  return (
    <section className="ai-prompts-settings" aria-label={t('aiPanels.prompts.label')}>
      <h4>{t('aiPanels.prompts.title')}</h4>
      <p className="settings-note">{t('aiPanels.prompts.note')}</p>
      {backendDefaults === null && !loadError && <p className="settings-note" role="status">{t('aiPanels.prompts.loading')}</p>}
      {loadError && <ErrorNotice message={t('aiPanels.prompts.loadError', { error: loadError })} />}
      {groups.map((group) => (
        <div className="ai-prompt-group" key={group.title}>
          <h5>{t(group.title)}</h5>
          {group.cards.map((card) => (
            <AIPromptCard
              key={card.id}
              card={card}
              tuning={tuningFromPreferences(preferences, card.id, card.defaults)}
              onSave={onSave}
            />
          ))}
        </div>
      ))}
    </section>
  )
}
