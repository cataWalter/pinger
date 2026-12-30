import type { FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { MAX_AGENT_INSTRUCTIONS_LENGTH, MAX_AGENT_NAME_LENGTH } from './aiPrompts'
import type { LocalAIAgentDraft } from './localAIChatTypes'
import { ErrorNotice } from './ErrorNotice'

type LocalAIAgentFormProps = {
  agentDraft: LocalAIAgentDraft
  agentError: string
  busy: boolean
  savingAgent: boolean
  onChange: (draft: LocalAIAgentDraft) => void
  onCancel: () => void
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
}

export default function LocalAIAgentForm({ agentDraft, agentError, busy, savingAgent, onChange, onCancel, onSubmit }: LocalAIAgentFormProps) {
  const { t } = useTranslation()
  return (
    <form className="ai-settings-form local-ai-agent-create" aria-label={t('workspaceAccessible.createAgent')} onSubmit={onSubmit}>
      <label>
        <span>{t('roomInfo.nameLabel')}</span>
        <input
          aria-label={t('workspaceAccessible.agentName')}
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="off"
          value={agentDraft.name}
          maxLength={MAX_AGENT_NAME_LENGTH}
          autoFocus
          onChange={(event) => onChange({ ...agentDraft, name: event.currentTarget.value })}
        />
      </label>
      <label>
        <span>{t('roomInfo.instructionsLabel')}</span>
        <textarea
          aria-label={t('workspaceAccessible.agentInstructions')}
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="off"
          value={agentDraft.instructions}
          maxLength={MAX_AGENT_INSTRUCTIONS_LENGTH}
          rows={3}
          onChange={(event) => onChange({ ...agentDraft, instructions: event.currentTarget.value })}
        />
      </label>
      {agentError && <ErrorNotice message={agentError} />}
      <div className="ai-settings-actions">
        <button className="settings-command" type="button" onClick={onCancel}>{t('common.cancel')}</button>
        <button className="settings-command" type="submit" disabled={busy || savingAgent || agentDraft.name.trim() === '' || agentDraft.instructions.trim() === ''}>{t('roomInfo.saveAgent')}</button>
      </div>
    </form>
  )
}
