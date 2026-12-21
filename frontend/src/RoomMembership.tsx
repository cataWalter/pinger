import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, UserPlus, X } from 'lucide-react'
import './i18n'
import type { Invite } from '../bindings/mychat/desktop/models.js'
import { Avatar, describeError } from './appShared'
import { ErrorNotice } from './ErrorNotice'

export function parseMatrixIDList(text: string) {
  return text.split(/[\s,;]+/).map((value) => value.trim()).filter(Boolean)
}

export function sameInviteList(left: Invite[], right: Invite[]) {
  return left.length === right.length && left.every((invite, index) => {
    const other = right[index]
    return invite.roomId === other.roomId && invite.name === other.name && invite.inviter === other.inviter
      && invite.inviterName === other.inviterName && invite.direct === other.direct && invite.invitedAt === other.invitedAt
  })
}

export function InviteList({ invites, busyRoomID, onAccept, onDecline }: {
  invites: Invite[]
  busyRoomID: string
  onAccept: (invite: Invite) => void
  onDecline: (invite: Invite) => void
}) {
  const { t } = useTranslation()
  if (invites.length === 0) return null
  return (
    <section className="invite-list" aria-label={t('navigation.invitations')}>
      <div className="room-section-label"><span>{t('invites.sectionHeader')}</span><span>{invites.length.toString().padStart(2, '0')}</span></div>
      {invites.map((invite) => {
        const busy = busyRoomID === invite.roomId
        const inviter = invite.inviterName || invite.inviter
        const name = invite.name || invite.roomId
        return (
          <div className="invite-row" key={invite.roomId} aria-busy={busy}>
            {/* Invite state is unverified, so its avatar is not loaded. */}
            <Avatar label={name} className="room-avatar" />
            <span className="room-copy">
              <span className="room-name"><span className="room-name-text" title={name}>{name}</span></span>
              <span className="room-preview" title={invite.inviter}>{inviter ? t(invite.direct ? 'invites.wantsToChat' : 'invites.invitedBy', { inviter }) : t('invites.fallback')}</span>
            </span>
            <span className="invite-actions">
              <button type="button" aria-label={t('invites.acceptLabel', { name })} title={t('common.accept')} disabled={Boolean(busyRoomID)} onClick={() => onAccept(invite)}><Check size={14} /></button>
              <button type="button" className="is-decline" aria-label={t('invites.declineLabel', { name })} title={t('common.decline')} disabled={Boolean(busyRoomID)} onClick={() => onDecline(invite)}><X size={14} /></button>
            </span>
          </div>
        )
      })}
    </section>
  )
}

export function InvitePeopleForm({ onInvite }: { onInvite: (userIDs: string[]) => Promise<void> }) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const userIDs = parseMatrixIDList(draft)
    if (busy || userIDs.length === 0) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await onInvite(userIDs)
      setDraft('')
      setNotice(userIDs.length === 1 ? t('invites.invitedOne', { user: userIDs[0] }) : t('invites.invitedMany', { count: userIDs.length }))
    } catch (inviteError) {
      setError(describeError(inviteError))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="room-invite-form" onSubmit={(event) => void submit(event)}>
      <label className="room-agent-field"><span>{t('invites.invitePeople')}</span><input value={draft} placeholder="@name:example.org" spellCheck={false} autoCorrect="off" autoCapitalize="off" onChange={(event) => setDraft(event.target.value)} /></label>
      <button className="settings-command" type="submit" disabled={busy || !draft.trim()}><UserPlus size={14} />{busy ? t('invites.inviting') : t('invites.inviteAction')}</button>
      {error && <ErrorNotice message={error} onDismiss={() => setError('')} />}
      {notice && <p className="room-info-state" role="status">{notice}</p>}
    </form>
  )
}
