import { useTranslation } from 'react-i18next'
import { Paperclip } from 'lucide-react'
import { DialogScrim, DialogSurface } from './DialogSurface'
import { formatBytes, type MediaApprovalRequest } from './appShared'
import { ErrorNotice } from './ErrorNotice'

export function MediaApprovalDialog({ request, onResolve }: { request: MediaApprovalRequest; onResolve: (approved: boolean) => void }) {
  const { t } = useTranslation()
  const mediaKindKey = { image: 'mediaImage', video: 'mediaVideo', audio: 'mediaAudio', file: 'mediaFile' } as const
  return (
    <DialogScrim variant="modal" className="confirm-scrim">
      <DialogSurface className="confirm-dialog media-approval-dialog" role="alertdialog" labelledBy="media-approval-title" onClose={() => onResolve(false)}>
        <h2 id="media-approval-title">{t('workspace.dialogs.mediaApprovalTitle')}</h2>
        <p>{t('workspace.dialogs.mediaApprovalNote')}</p>
        <ul className="media-approval-list" aria-label={t('workspace.dialogs.mediaList')}>
          {request.items.map((item) => (
            <li key={item.key} className={item.previewURL && (item.kind === 'audio' || item.kind === 'video') ? 'is-playable' : undefined}>
              <div className="media-approval-row">
                {item.previewURL && item.kind === 'image' ? <img src={item.previewURL} alt="" /> : <Paperclip size={14} />}
                <span className="media-approval-name" title={item.name}>{item.name}</span>
                <small>{t(`workspace.dialogs.${mediaKindKey[item.kind]}`)} · {formatBytes(item.sizeBytes)}</small>
              </div>
              {item.previewURL && item.kind === 'audio' && <audio className="media-approval-player" controls src={item.previewURL} />}
              {item.previewURL && item.kind === 'video' && <video className="media-approval-player" controls playsInline src={item.previewURL} />}
            </li>
          ))}
        </ul>
        <div><button type="button" onClick={() => onResolve(false)}>{t('common.cancel')}</button><button type="button" onClick={() => onResolve(true)}>{t('workspace.dialogs.approveSend')}</button></div>
      </DialogSurface>
    </DialogScrim>
  )
}

export function GeneratedImageDialog({ review, onDiscard, onApprove }: { review: { prompt: string; encoded: string }; onDiscard: () => void; onApprove: () => void }) {
  const { t } = useTranslation()
  return (
    <DialogScrim variant="modal" className="confirm-scrim">
      <DialogSurface className="confirm-dialog generated-image-dialog" role="alertdialog" labelledBy="generated-image-title" onClose={onDiscard}>
        <h2 id="generated-image-title">{t('workspace.dialogs.generatedImageTitle')}</h2>
        <p>{t('workspace.dialogs.generatedImageNote')}</p>
        <figure className="generated-image-preview">
          <img src={`data:image/png;base64,${review.encoded}`} alt={t('workspace.dialogs.generatedImageAlt')} />
          <figcaption>{review.prompt}</figcaption>
        </figure>
        <div><button type="button" onClick={onDiscard}>{t('workspace.dialogs.discard')}</button><button type="button" onClick={onApprove}>{t('workspace.dialogs.approveSend')}</button></div>
      </DialogSurface>
    </DialogScrim>
  )
}

export function LeaveRoomDialog({ roomName, error, leaving, onCancel, onConfirm }: { roomName: string; error: string; leaving: boolean; onCancel: () => void; onConfirm: () => void }) {
  const { t } = useTranslation()
  return (
    <DialogScrim variant="modal" className="confirm-scrim">
      <DialogSurface className="confirm-dialog" role="alertdialog" labelledBy="leave-room-title" onClose={onCancel}>
        <h2 id="leave-room-title">{t('workspace.dialogs.leaveTitle')}</h2>
        <p>{t('workspace.dialogs.leaveDescription', { room: roomName })}</p>
        {error && <ErrorNotice message={error} />}
        <div><button type="button" disabled={leaving} onClick={onCancel}>{t('common.cancel')}</button><button className="is-danger" type="button" disabled={leaving} onClick={onConfirm}>{leaving ? t('workspace.dialogs.leaving') : t('workspace.dialogs.leave')}</button></div>
      </DialogSurface>
    </DialogScrim>
  )
}

export function RedactDialog({ busy, onCancel, onConfirm }: { busy: boolean; onCancel: () => void; onConfirm: () => void }) {
  const { t } = useTranslation()
  return (
    <DialogScrim variant="modal" className="confirm-scrim">
      <DialogSurface className="confirm-dialog" role="alertdialog" labelledBy="redact-title" onClose={onCancel}>
        <h2 id="redact-title">{t('workspace.dialogs.redactTitle')}</h2>
        <p>{t('workspace.dialogs.redactDescription')}</p>
        <div><button type="button" onClick={onCancel}>{t('common.cancel')}</button><button className="is-danger" type="button" disabled={busy} onClick={onConfirm}>{busy ? t('workspace.dialogs.deleting') : t('workspace.dialogs.delete')}</button></div>
      </DialogSurface>
    </DialogScrim>
  )
}
