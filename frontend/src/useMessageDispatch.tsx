import { AppService } from '../bindings/mychat/desktop'
import { i18n } from './i18n'
import { type MatrixNotification, type PreferenceValues, type OutgoingMessage, displayMessageBody, preferenceBoolean, preferenceString, preferenceNumber, playNotificationSound, notificationTone, type RecordedUpload, maxAttachmentBytes, requestLocalAsset } from './appShared'
import { describeSendError, describeUploadError } from './messages'
import type { useSessionActions } from './useSessionActions'

export function useMessageDispatch(app: ReturnType<typeof useSessionActions>) {
  const { activeAccountID, busy, editTarget, forwardBusy, forwardTargetRoomID, forwardingMessage, mediaApproval, preferences, preferencesRef, rooms, roomsRef, selectedRoomID, setAutoPlayNextMessageId, setBusy, setError, setForwardBusy, setForwardError, setForwardingMessage, setHistoryRevision, setMediaApproval, setSnapshot, snapshot, stagedAttachments, visibleMessages } = app

  async function dispatchMessage(message: OutgoingMessage) {
    if (message.replyTo) {
      if (message.mentionUserIDs.length > 0 && typeof AppService.SendReplyWithMentions === 'function') {
        await AppService.SendReplyWithMentions(message.roomID, message.text, message.replyTo.id, message.mentionUserIDs)
      } else {
        await AppService.SendReply(message.roomID, message.text, message.replyTo.id)
      }
    } else if (message.mentionUserIDs.length > 0) {
      await AppService.SendMessageWithMentions(message.roomID, message.text, message.mentionUserIDs)
    } else {
      await AppService.SendMessage(message.roomID, message.text)
    }
    const soundEffects = preferenceString(preferencesRef.current, 'sounds.effects', 'Off')
    if (soundEffects === 'Sent messages' || soundEffects === 'Incoming and sent messages') {
      playNotificationSound(preferenceNumber(preferencesRef.current, 'notifications.volume', 50), 'Soft')
    }
  }

  function markRoomSentLocally(roomID: string, previewText: string) {
    const sender = snapshot?.profile.userId ?? ''
    const now = Date.now()
    setSnapshot((current) => current ? {
      ...current,
      rooms: (current.rooms ?? []).map((candidate) => candidate.id === roomID ? {
        ...candidate,
        preview: previewText || candidate.preview,
        lastEventSender: sender || candidate.lastEventSender,
        lastEventAt: Math.max(candidate.lastEventAt, now),
        lastEventSeenAt: 0,
        lastSeen: Math.max(candidate.lastSeen, now),
        unanswered: false,
        needsReply: false,
      } : candidate),
    } : current)
  }

  async function confirmMessageForward() {
    if (!forwardingMessage || forwardBusy) return
    const destination = rooms.find((candidate) => candidate.id === forwardTargetRoomID)
    if (!destination) return
    const hasMedia = Boolean(forwardingMessage.mediaUri && !forwardingMessage.decryptionError)
    const body = displayMessageBody(forwardingMessage).trim()
    if (!hasMedia && !body) return
    setForwardBusy(true)
    setForwardError('')
    try {
      if (hasMedia) {
        await AppService.ForwardMedia(selectedRoomID, forwardingMessage.id, destination.id, body)
        setForwardingMessage(null)
        markRoomSentLocally(destination.id, body || 'matrix-attachment')
      } else {
        const sender = forwardingMessage.senderName || forwardingMessage.sender || i18n.t('errors.unknownSender')
        const forwardedText = `Forwarded from ${sender}:\n\n${body}`
        await dispatchMessage({ roomID: destination.id, text: forwardedText, replyTo: null, mentionUserIDs: [] })
        setForwardingMessage(null)
        markRoomSentLocally(destination.id, forwardedText)
      }
    } catch (sendError) {
      setForwardError(describeSendError(sendError))
    } finally {
      setForwardBusy(false)
    }
  }

  function notificationRoomName(notification: MatrixNotification) {
    return notification.room || roomsRef.current.find((room) => room.id === notification.roomId)?.name || notification.roomId
  }

  function notificationKey(notification: MatrixNotification) {
    return JSON.stringify([notification.accountId ?? activeAccountID, notification.roomId])
  }

  function playNotificationAlert(preferences: PreferenceValues, category: string) {
    if (!preferenceBoolean(preferences, 'notifications.sound')) return
    playNotificationSound(preferenceNumber(preferences, 'notifications.volume', 50), notificationTone(preferences, category))
  }

  function handleTimelineAudioEnded(messageID: string) {
    if (!preferenceBoolean(preferences, 'voice.autoplay_next')) return
    const index = visibleMessages.findIndex((message) => message.id === messageID)
    for (let nextIndex = index + 1; nextIndex < visibleMessages.length; nextIndex++) {
      const message = visibleMessages[nextIndex]
      const mime = message.mediaMime || ''
      if (message.mediaUri && !message.redacted && !message.decryptionError && (mime.startsWith('audio/') || message.mediaType === 'm.audio')) {
        setAutoPlayNextMessageId(message.id)
        return
      }
    }
    setAutoPlayNextMessageId(null)
  }

  // Staged files are sent with the next message and are held back while a message is being edited.
  const stagedRoomAttachments = stagedAttachments.filter((item) => item.accountID === activeAccountID && item.roomID === selectedRoomID)
  const sendableStagedAttachments = editTarget ? [] : stagedRoomAttachments

  // resolveMediaApproval closes the media approval dialog and runs the pending send only when approved. Cancelling keeps staged attachments in the composer.
  function resolveMediaApproval(approved: boolean) {
    const request = mediaApproval
    setMediaApproval(null)
    if (!request) return
    if (approved) request.onApprove()
    else request.onCancel?.()
  }

  async function uploadAttachmentFile(roomID: string, file: File, recording?: RecordedUpload) {
    const query = new URLSearchParams({
      filename: file.name,
      voiceNote: String(recording?.kind === 'voice'),
      videoMessage: String(recording?.kind === 'video'),
      durationMs: String(recording?.durationMilliseconds ?? 0),
    })
    // WKWebView can deliver a File body as an empty stream on the app's custom scheme; raw bytes arrive intact.
    const bytes = new Uint8Array(await file.arrayBuffer())
    await requestLocalAsset(`/media/ipc/attachment/${encodeURIComponent(roomID)}?${query}`, {
      method: 'POST',
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
      body: bytes,
    })
  }

  async function sendAttachmentFiles(files: File[], roomID = selectedRoomID, recording?: RecordedUpload) {
    if (files.length === 0) return
    if (!roomID) {
      setError(i18n.t('errors.selectRoomBeforeUpload'))
      return
    }
    if (busy) return
    setBusy(true)
    setError('')
    try {
      let uploadedAny = false
      for (const file of files) {
        if (file.size > maxAttachmentBytes) {
          setError(i18n.t('errors.attachmentTooLarge', { name: file.name || 'Attachments' }))
          continue
        }
        await uploadAttachmentFile(roomID, file, recording)
        uploadedAny = true
      }
      if (uploadedAny) setHistoryRevision((revision) => revision + 1)
    } catch (uploadError) {
      setError(describeUploadError(uploadError))
    } finally {
      setBusy(false)
    }
  }
  return { ...app, confirmMessageForward, dispatchMessage, markRoomSentLocally, notificationRoomName, notificationKey, playNotificationAlert, handleTimelineAudioEnded, stagedRoomAttachments, sendableStagedAttachments, resolveMediaApproval, uploadAttachmentFile, sendAttachmentFiles }
}
