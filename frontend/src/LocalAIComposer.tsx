import type { ChangeEvent, ClipboardEvent, FormEvent, KeyboardEvent, RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { FileText, ImagePlus, Paperclip, Send, Square, X } from 'lucide-react'
import type { LocalAIChatAttachment } from '../bindings/mychat/desktop/models.js'
import { LOCAL_AI_ATTACHMENT_LIMIT, LOCAL_AI_ATTACHMENT_ACCEPT } from './localAIChats'
import { localAIImageURL } from './localAIChatUtils'
import { ErrorNotice } from './ErrorNotice'

type LocalAIComposerProps = {
  composerRef: RefObject<HTMLTextAreaElement | null>
  fileInputRef: RefObject<HTMLInputElement | null>
  draft: string
  onDraftChange: (value: string) => void
  attachments: LocalAIChatAttachment[]
  onRemoveAttachment: (index: number) => void
  onFileInput: (event: ChangeEvent<HTMLInputElement>) => void
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void
  onPaste: (event: ClipboardEvent<HTMLTextAreaElement>) => void
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  onGenerateImage: () => void
  generating: boolean
  stopping: boolean
  onStop: () => void
  canSend: boolean
  busy: boolean
  loading: boolean
  composerError: string
  runElsewhere: boolean
  imageElsewhere: boolean
  spellCheck?: boolean
}

export default function LocalAIComposer({
  composerRef,
  fileInputRef,
  draft,
  onDraftChange,
  attachments,
  onRemoveAttachment,
  onFileInput,
  onKeyDown,
  onPaste,
  onSubmit,
  onGenerateImage,
  generating,
  stopping,
  onStop,
  canSend,
  busy,
  loading,
  composerError,
  runElsewhere,
  imageElsewhere,
  spellCheck = false,
}: LocalAIComposerProps) {
  const { t } = useTranslation()
  return (
    <form className="local-ai-composer" onSubmit={onSubmit}>
      {composerError && <ErrorNotice message={composerError} />}
      {runElsewhere && <p className="local-ai-notice" role="status">{t('settingsLabels.localAIComposer.runElsewhere')}</p>}
      {imageElsewhere && <p className="local-ai-notice" role="status">{t('settingsLabels.localAIComposer.imageElsewhere')}</p>}
      <div className="local-ai-composer-row">
        {attachments.length > 0 && (
          <ul className="local-ai-attachment-list is-pending" aria-label={t('settingsLabels.localAIComposer.pendingAttachments')}>
            {attachments.map((attachment, index) => (
              <li key={`${attachment.name}:${index}`}>
                {attachment.kind === 'image' && attachment.data ? (
                  <img className="local-ai-attachment-thumb" src={localAIImageURL(attachment)} alt="" />
                ) : (
                  <FileText size={12} />
                )}
                <span>{attachment.name}</span>
                <button className="icon-button" type="button" aria-label={t('settingsLabels.localAIComposer.removeAttachment', { name: attachment.name })} onClick={() => onRemoveAttachment(index)} disabled={busy}><X size={12} /></button>
              </li>
            ))}
          </ul>
        )}
        <textarea
          ref={composerRef}
          value={draft}
          onChange={(event) => onDraftChange(event.currentTarget.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          placeholder={t('settingsLabels.localAIComposer.placeholder')}
          spellCheck={spellCheck}
          autoCorrect={spellCheck ? 'on' : 'off'}
          autoCapitalize={spellCheck ? 'sentences' : 'off'}
          aria-label={t('settingsLabels.localAIComposer.ariaLabel')}
          rows={1}
          disabled={loading}
        />
        <div className="local-ai-composer-footer">
          <div className="local-ai-composer-tools">
            <button className="icon-button" type="button" aria-label={t('settingsLabels.localAIComposer.attachFiles')} title={t('settingsLabels.localAIComposer.attachTitle')} onClick={() => fileInputRef.current?.click()} disabled={busy || attachments.length >= LOCAL_AI_ATTACHMENT_LIMIT}>
              <Paperclip size={16} />
            </button>
            <input ref={fileInputRef} type="file" multiple accept={LOCAL_AI_ATTACHMENT_ACCEPT} hidden onChange={onFileInput} />
            <button className="icon-button" type="button" aria-label={t('settingsLabels.localAIComposer.generateImage')} title={t('settingsLabels.localAIComposer.generateImageTitle')} onClick={onGenerateImage} disabled={busy || draft.trim() === ''}>
              <ImagePlus size={16} />
            </button>
            <span className="local-ai-composer-hint" aria-hidden="true">{t('settingsLabels.localAIComposer.hint')}</span>
          </div>
          {generating ? (
            <button className="local-ai-stop" type="button" aria-label={t('settingsLabels.localAIComposer.stop')} title={t('settingsLabels.localAIComposer.stop')} onClick={onStop} disabled={stopping}>
              <Square size={12} fill="currentColor" />
            </button>
          ) : (
            <button className="send-button" type="submit" aria-label={t('settingsLabels.localAIComposer.send')} disabled={!canSend}>
              <Send size={16} />
            </button>
          )}
        </div>
      </div>
    </form>
  )
}
