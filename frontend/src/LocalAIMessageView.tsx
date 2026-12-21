import { memo } from 'react'
import { useTranslation } from 'react-i18next'
import { Copy, FileText, Pencil, RotateCw, Sparkles } from 'lucide-react'
import './i18n'
import type { LocalAIChatMessage } from '../bindings/mychat/desktop/models.js'
import { isLocalAIImageTurn } from './localAIChats'
import LocalAIMarkdown from './LocalAIMarkdown'
import { localAIImageURL } from './localAIChatUtils'
import type { LocalAIMessageActions } from './localAIChatTypes'

type LocalAIMessageViewProps = {
  message: LocalAIChatMessage
  idle: boolean
  imagePrompt: boolean
  editContent: string | null
  actionsRef: { current: LocalAIMessageActions }
}

export default memo(function LocalAIMessageView({ message, idle, imagePrompt, editContent, actionsRef }: LocalAIMessageViewProps) {
  const { t } = useTranslation()
  const isUser = message.role === 'user'
  const imageTurn = isLocalAIImageTurn(message)
  const attachments = message.attachments ?? []
  if (editContent !== null) {
    return (
      <article className="local-ai-message is-user is-editing">
        <div className="local-ai-message-header">
          <span className="local-ai-message-label">{t('localAI.you')}</span>
        </div>
        <textarea className="local-ai-edit-input" aria-label={t('localAI.editMessage')} spellCheck={false} autoCorrect="off" autoCapitalize="off" value={editContent} onChange={(event) => actionsRef.current.editChange(event.currentTarget.value)} rows={3} />
        <div className="local-ai-edit-actions">
          <button type="button" onClick={() => actionsRef.current.cancelEdit()}>{t('common.cancel')}</button>
          <button type="button" onClick={() => actionsRef.current.saveEdit()} disabled={editContent.trim() === '' && attachments.length === 0}>{t('localAI.saveAndSend')}</button>
        </div>
      </article>
    )
  }
  // User bubbles have no visible label, so their actions sit beside the bubble instead of widening it.
  const actions = (
    <div className="local-ai-message-actions">
      {message.content && <button className="icon-button" type="button" aria-label={t('localAI.copyMessage')} title={t('localAI.copy')} onClick={() => actionsRef.current.copy(message)}><Copy size={13} /></button>}
      {idle && !isUser && !imageTurn && <button className="icon-button" type="button" aria-label={t('localAI.regenerateResponse')} title={t('localAI.regenerate')} onClick={() => actionsRef.current.regenerate(message)}><RotateCw size={13} /></button>}
      {idle && isUser && !imagePrompt && <button className="icon-button" type="button" aria-label={t('localAI.editMessage')} title={t('localAI.edit')} onClick={() => actionsRef.current.startEdit(message)}><Pencil size={13} /></button>}
    </div>
  )
  return (
    <article className={`local-ai-message is-${message.role}`} aria-label={isUser ? t('localAI.you') : undefined}>
      {!isUser && (
        <div className="local-ai-message-header">
          <span className="local-ai-message-label">
            <span className="local-ai-avatar" aria-hidden="true"><Sparkles size={12} /></span>
            <span>{t('settings.tabs.ai')}{message.status === 'stopped' && t('localAI.stoppedSuffix')}</span>
          </span>
          {actions}
        </div>
      )}
      {attachments.length > 0 && (
        <ul className="local-ai-attachment-list" aria-label={t('localAI.attachments')}>
          {attachments.map((attachment, index) => (
            attachment.kind === 'image' && attachment.data ? (
              <li key={`${attachment.name}:${index}`} className="is-image"><img className="local-ai-message-image" src={localAIImageURL(attachment)} alt={attachment.name} /></li>
            ) : (
              <li key={`${attachment.name}:${index}`}><FileText size={12} /><span>{attachment.name}</span></li>
            )
          ))}
        </ul>
      )}
      {message.content && (isUser ? (
        <div className="local-ai-user-text">{message.content}</div>
      ) : (
        <LocalAIMarkdown body={message.content} />
      ))}
      {isUser && actions}
    </article>
  )
})
