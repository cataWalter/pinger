import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Bot, Check, Pencil, Plus, Trash2 } from 'lucide-react'
import './i18n'
import {
    MAX_AGENT_INSTRUCTIONS_LENGTH,
    MAX_AGENT_NAME_LENGTH,
    MAX_CHAT_AGENTS,
    type ChatAgentCollection,
    type ChatAgentProfile,
} from './aiPrompts'
import { localAIErrorMessage } from './localAIChats'
import { ErrorNotice } from './ErrorNotice'

type AgentDraft = {
    id: string
    name: string
    instructions: string
}

export type LocalAIAgentSettingsProps = {
    agents: ChatAgentCollection
    onSave: (collection: ChatAgentCollection) => Promise<boolean>
}

function createAgentID() {
    return globalThis.crypto?.randomUUID?.() ?? `agent-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

export default function LocalAIAgentSettings({ agents, onSave }: LocalAIAgentSettingsProps) {
    const { t } = useTranslation()
    const [agentDraft, setAgentDraft] = useState<AgentDraft | null>(null)
    const [confirming, setConfirming] = useState('')
    const [status, setStatus] = useState('')
    const [busy, setBusy] = useState(false)

    async function persistAgents(collection: ChatAgentCollection) {
        setStatus('')
        setBusy(true)
        try {
            const saved = await onSave(collection)
            if (!saved) setStatus(t('aiPanels.agents.saveFailed'))
            return saved
        } catch (saveError) {
            setStatus(localAIErrorMessage(saveError, t('aiPanels.agents.saveFailed')))
            return false
        } finally {
            setBusy(false)
        }
    }

    async function saveAgentDraft(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        if (!agentDraft) return
        const name = agentDraft.name.trim()
        const instructions = agentDraft.instructions.trim()
        if (!name || Array.from(name).length > MAX_AGENT_NAME_LENGTH) {
            setStatus(t('aiPanels.agents.nameRange', { count: MAX_AGENT_NAME_LENGTH }))
            return
        }
        if (!instructions || Array.from(instructions).length > MAX_AGENT_INSTRUCTIONS_LENGTH) {
            setStatus(t('aiPanels.agents.instructionsRange', { count: MAX_AGENT_INSTRUCTIONS_LENGTH }))
            return
        }
        const isNew = agentDraft.id === ''
        if (isNew && agents.agents.length >= MAX_CHAT_AGENTS) {
            setStatus(t('aiPanels.agents.limit', { count: MAX_CHAT_AGENTS }))
            return
        }
        const id = isNew ? createAgentID() : agentDraft.id
        const nextAgents = isNew
            ? [...agents.agents, { id, name, instructions }]
            : agents.agents.map((agent) => (agent.id === id ? { id, name, instructions } : agent))
        if (await persistAgents({ ...agents, agents: nextAgents })) setAgentDraft(null)
    }

    async function deleteAgent(agent: ChatAgentProfile) {
        const key = `agent:${agent.id}`
        if (confirming !== key) {
            setConfirming(key)
            return
        }
        setConfirming('')
        await persistAgents({
            ...agents,
            agents: agents.agents.filter((item) => item.id !== agent.id),
            defaultAgentId: agents.defaultAgentId === agent.id ? '' : agents.defaultAgentId,
        })
    }

    return (
        <section className="local-ai-agent-settings" aria-labelledby="local-ai-agents-heading">
            <div className="local-ai-agent-heading">
                <h4 id="local-ai-agents-heading">{t('aiPanels.agents.title')}</h4>
                <button
                    className="settings-command"
                    type="button"
                    disabled={busy || agents.agents.length >= MAX_CHAT_AGENTS}
                    onClick={() => {
                        setStatus('')
                        setAgentDraft({ id: '', name: '', instructions: '' })
                    }}
                >
                    <Plus size={13} />
                    <span>{t('aiPanels.agents.add')}</span>
                </button>
            </div>
            <p className="settings-note">{t('aiPanels.agents.note')}</p>
            {status && <ErrorNotice message={status} onDismiss={() => setStatus('')} />}
            <label className="local-ai-default-agent">
                <span>{t('aiPanels.agents.default')}</span>
                <select
                    value={agents.defaultAgentId}
                    disabled={busy || agents.agents.length === 0}
                    onChange={(event) => void persistAgents({ ...agents, defaultAgentId: event.currentTarget.value })}
                >
                    <option value="">{t('aiPanels.agents.noDefault')}</option>
                    {agents.agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
                </select>
            </label>
            {agentDraft && (
                <form className="ai-settings-form local-ai-agent-form" aria-label={agentDraft.id ? t('aiPanels.agents.edit') : t('aiPanels.agents.new')} onSubmit={(event) => void saveAgentDraft(event)}>
                    <label>
                        <span>{t('aiPanels.agents.name')}</span>
                        <input
                            aria-label={t('aiPanels.agents.nameInput')}
                            value={agentDraft.name}
                            maxLength={MAX_AGENT_NAME_LENGTH}
                            autoFocus
                            onChange={(event) => setAgentDraft({ ...agentDraft, name: event.currentTarget.value })}
                        />
                    </label>
                    <label>
                        <span>{t('aiPanels.agents.instructions')}</span>
                        <textarea
                            aria-label={t('aiPanels.agents.instructionsInput')}
                            value={agentDraft.instructions}
                            maxLength={MAX_AGENT_INSTRUCTIONS_LENGTH}
                            rows={4}
                            onChange={(event) => setAgentDraft({ ...agentDraft, instructions: event.currentTarget.value })}
                        />
                    </label>
                    <div className="ai-settings-actions">
                        <button className="settings-command" type="button" onClick={() => setAgentDraft(null)}>{t('aiPanels.agents.cancel')}</button>
                        <button className="settings-command" type="submit" disabled={busy || agentDraft.name.trim() === '' || agentDraft.instructions.trim() === ''}>{t('aiPanels.agents.save')}</button>
                    </div>
                </form>
            )}
            {agents.agents.length === 0 && !agentDraft && <p className="settings-note">{t('aiPanels.agents.none')}</p>}
            <ul className="local-ai-agent-list" aria-label={t('aiPanels.agents.list')}>
                {agents.agents.map((agent) => {
                    const confirmingDelete = confirming === `agent:${agent.id}`
                    return (
                        <li key={agent.id} className="local-ai-agent-row">
                            <Bot size={14} />
                            <span className="local-ai-agent-name">{agent.name}</span>
                            {agent.id === agents.defaultAgentId && <span className="local-ai-agent-default">{t('aiPanels.agents.defaultBadge')}</span>}
                            <div className="local-ai-agent-actions">
                                <button type="button" aria-label={t('aiPanels.agents.editNamed', { name: agent.name })} title={t('aiPanels.agents.edit')} disabled={busy} onClick={() => {
                                    setStatus('')
                                    setAgentDraft({ id: agent.id, name: agent.name, instructions: agent.instructions })
                                }}>
                                    <Pencil size={12} />
                                </button>
                                <button
                                    type="button"
                                    className={confirmingDelete ? 'is-confirming' : undefined}
                                    aria-label={confirmingDelete ? t('aiPanels.agents.confirmDeleteNamed', { name: agent.name }) : t('aiPanels.agents.deleteNamed', { name: agent.name })}
                                    title={confirmingDelete ? t('aiPanels.agents.confirmDelete') : t('aiPanels.agents.delete')}
                                    disabled={busy}
                                    onClick={() => void deleteAgent(agent)}
                                >
                                    {confirmingDelete ? <Check size={12} /> : <Trash2 size={12} />}
                                </button>
                            </div>
                        </li>
                    )
                })}
            </ul>
        </section>
    )
}
