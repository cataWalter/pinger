import { type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { AppService } from '../bindings/mychat/desktop'
import { parseCustomEmoticonReplacements, replaceEmoticons } from './composerText'
import { createOptimisticMessage, describeError, preferenceBoolean, preferenceString, requestLocalAsset, type CaptureKind, type StagedAttachment, type StagedDroppedFile, mediaApprovalItemFromFile, maxVideoMessageMilliseconds, maxAttachmentBytes, preferredVideoMimeType, encodePcmWav, startPcmVoiceCapture, type PcmVoiceCapture } from './appShared'
import { describeSendError, preserveMessageKey } from './messages'
import { adjustMentionBindings, prepareMentionSend, type PreparedMentionSend } from './mentions'
import { deleteVolatileAIDraft, getVolatileAIDraft } from './volatileAIDrafts'
import { announce } from './announcer'
import { moveStagedAttachment, updateStagedAttachment } from './stagedAttachments'
import type { useMessageDispatch } from './useMessageDispatch'

export function useComposerActions(app: ReturnType<typeof useMessageDispatch>) {
  const { t } = useTranslation()
  const { activeAccountID, busy, composeDraftStore, dispatchMessage, editTarget, markRoomSentLocally, mentionBindings, messagesRef, preferences, replyTarget, roomDraftMentionsRef, roomDrafts, roomMembers, scrollTimelineToBottom, selectedAudioInputDeviceId, selectedRoom, selectedRoomID, selectedRoomRef, sendAttachmentFiles, sendableStagedAttachments, setAudioInputDevices, setBusy, setCaptureKind, setComposeText, setEditTarget, setError, setHistoryRevision, setMediaApproval, setMentionBindings, setMentionStart, setMessages, setReplyTarget, setStagedAttachments, setVoiceCaptureStatus, setVolatileAIDrafts, snapshot, stickToBottomRef, uploadAttachmentFile, volatileAIDrafts, voiceCaptureStatus, voiceChunksRef, voicePcmRef, voiceRecorderRef, voiceRoomIDRef, voiceStreamRef, voiceTimeoutRef } = app

  function stageAttachmentFiles(files: (File | StagedDroppedFile)[]) {
    const roomID = selectedRoomID
    if (!roomID) {
      setError(t('errors.selectRoomBeforeUpload'))
      return
    }
    setError('')
    const staged: StagedAttachment[] = []
    for (const entry of files) {
      if (entry instanceof File) {
        if (entry.size > maxAttachmentBytes) {
          setError(t('errors.attachmentTooLarge', { name: entry.name || 'Attachments' }))
          continue
        }
        staged.push({
          id: globalThis.crypto?.randomUUID?.() ?? `staged-${Date.now()}-${Math.random().toString(36).slice(2)}`,
          accountID: activeAccountID,
          roomID,
          file: entry,
          sizeBytes: entry.size,
          previewURL: entry.type.startsWith('image/') ? URL.createObjectURL(entry) : '',
        })
      } else {
        if ((entry.size ?? 0) > maxAttachmentBytes) {
          setError(t('errors.attachmentTooLarge', { name: entry.name || 'Attachments' }))
          continue
        }
        const placeholder = new File([], entry.name, { type: entry.type })
        staged.push({
          id: globalThis.crypto?.randomUUID?.() ?? `staged-${Date.now()}-${Math.random().toString(36).slice(2)}`,
          accountID: activeAccountID,
          roomID,
          file: placeholder,
          sizeBytes: entry.size ?? 0,
          previewURL: entry.type.startsWith('image/') ? (entry.previewUrl ?? '') : '',
          stagedToken: entry.token,
        })
      }
    }
    if (staged.length > 0) setStagedAttachments((current) => [...current, ...staged])
  }

  function removeStagedAttachment(item: StagedAttachment, skipBackendDelete = false) {
    if (item.previewURL.startsWith('blob:')) URL.revokeObjectURL(item.previewURL)
    if (item.stagedToken && !skipBackendDelete) {
      void fetch(`/media/ipc/staged/${encodeURIComponent(item.stagedToken)}`, { method: 'DELETE' }).catch(() => undefined)
    }
    setStagedAttachments((current) => current.filter((staged) => staged.id !== item.id))
  }

  // sendStagedAttachment uploads or sends one staged file. A failure marks only that file and rethrows, so the caller stops.
  async function sendStagedAttachment(roomID: string, item: StagedAttachment) {
    const name = item.file.name || t('composer.attachmentFallback')
    setStagedAttachments((current) => updateStagedAttachment(current, item.id, { status: 'sending', error: undefined }))
    try {
      if (item.stagedToken) {
        await requestLocalAsset(`/media/ipc/staged/${encodeURIComponent(item.stagedToken)}/send/${encodeURIComponent(roomID)}`, {
          method: 'POST',
        })
      } else {
        await uploadAttachmentFile(roomID, item.file)
      }
      setStagedAttachments((current) => updateStagedAttachment(current, item.id, { status: 'sent' }))
      announce(t('composer.attachmentSent', { name }))
    } catch (sendError) {
      setStagedAttachments((current) => updateStagedAttachment(current, item.id, { status: 'failed', error: describeSendError(sendError) }))
      throw sendError
    }
  }

  // retryStagedAttachment sends one failed file again. The text and the other queued files are left for the next send.
  async function retryStagedAttachment(item: StagedAttachment) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await sendStagedAttachment(item.roomID, item)
      removeStagedAttachment(item, true)
    } catch (retryError) {
      setError(describeSendError(retryError))
    } finally {
      setBusy(false)
    }
  }

  // moveStagedAttachmentItem shifts one attachment within its room's tray. A delta of -1 moves it earlier, and 1 moves it later.
  function moveStagedAttachmentItem(item: StagedAttachment, delta: number) {
    setStagedAttachments((current) => moveStagedAttachment(current, item.id, delta))
  }

  // sendComposerDraft uploads staged attachments, then sends the text message or edit.
  async function sendComposerDraft(roomID: string, prepared: PreparedMentionSend, attachments: StagedAttachment[]) {
    setBusy(true)
    setError('')
    let optimisticID = ''
    const sentAttachments: StagedAttachment[] = []
    const sentReplyTarget = replyTarget
    const sentEditTarget = editTarget
    const text = prepared.bodyText
    try {
      for (const item of attachments) {
        await sendStagedAttachment(roomID, item)
        sentAttachments.push(item)
      }
      if (!text) {
        stickToBottomRef.current = true
        scrollTimelineToBottom()
        setHistoryRevision((revision) => revision + 1)
        return
      }
      if (sentEditTarget) {
        if (prepared.mentionUserIDs.length > 0 && typeof AppService.EditMessageWithMentions === 'function') {
          await AppService.EditMessageWithMentions(roomID, prepared.wireText, sentEditTarget.id, prepared.mentionUserIDs)
        } else {
          await AppService.EditMessage(roomID, prepared.wireText, sentEditTarget.id)
        }
        setHistoryRevision((revision) => revision + 1)
      } else {
        const lastTimestamp = selectedRoomRef.current === roomID
          ? (messagesRef.current[messagesRef.current.length - 1]?.timestamp ?? 0)
          : 0
        const optimistic = createOptimisticMessage({
          sender: snapshot?.profile.userId ?? '',
          senderName: snapshot?.profile.displayName ?? '',
          body: prepared.bodyText,
          formattedBody: prepared.formattedBody,
          replyTo: sentReplyTarget,
          minTimestamp: lastTimestamp > 0 ? lastTimestamp + 1 : 0,
        })
        optimisticID = optimistic.transactionId
        stickToBottomRef.current = true
        if (selectedRoomRef.current === roomID) {
          setMessages((current) => [...current, optimistic])
        } else {
          scrollTimelineToBottom()
        }
        await dispatchMessage({ roomID, text: prepared.wireText, replyTo: sentReplyTarget, mentionUserIDs: prepared.mentionUserIDs })
        markRoomSentLocally(roomID, prepared.bodyText)
      }
      const nextDraft = sentEditTarget ? roomDrafts.get(roomID) ?? '' : ''
      const draftKey = `${activeAccountID}:${roomID}`
      if (!sentEditTarget) {
        roomDrafts.delete(roomID)
        roomDraftMentionsRef.current.delete(draftKey)
        if (getVolatileAIDraft(volatileAIDrafts, activeAccountID, roomID)) {
          setVolatileAIDrafts((current) => deleteVolatileAIDraft(current, activeAccountID, roomID))
        }
      }
      if (selectedRoomRef.current === roomID) {
        setComposeText(nextDraft)
        const restoredBindings = sentEditTarget && nextDraft
          ? (roomDraftMentionsRef.current.get(draftKey) ?? []).filter((b) => nextDraft.slice(b.start, b.end) === b.token)
          : []
        setMentionBindings(restoredBindings)
        setMentionStart(-1)
      }
      setReplyTarget((current) => current === sentReplyTarget ? null : current)
      setEditTarget((current) => current === sentEditTarget ? null : current)
      if (!sentEditTarget) stickToBottomRef.current = true
    } catch (sendError) {
      const errorText = describeSendError(sendError)
      if (optimisticID) {
        setMessages((current) => current.map((msg) => msg.transactionId === optimisticID ? preserveMessageKey(msg, { ...msg, sending: false, sendError: errorText }) : msg))
      }
      setError(errorText)
    } finally {
      for (const item of sentAttachments) removeStagedAttachment(item, true)
      setBusy(false)
    }
  }

  async function submitMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const roomID = selectedRoomID
    const draftText = composeDraftStore.getText()
    const customReplacements = parseCustomEmoticonReplacements(preferenceString(preferences, 'emoji.emoticon_replacements', ''))
    const text = (preferenceBoolean(preferences, 'emoji.replace_emoticons', true) ? replaceEmoticons(draftText, customReplacements) : draftText).trim()
    if (!roomID || (!text && sendableStagedAttachments.length === 0) || busy) return
    const adjustedBindings = adjustMentionBindings(draftText, text, mentionBindings)
    const prepared = prepareMentionSend(text, adjustedBindings, {
      members: roomMembers,
      allowRoomMention: Boolean(selectedRoom && !selectedRoom.direct),
    })
    await sendComposerDraft(roomID, prepared, sendableStagedAttachments)
  }

  function handleAttachmentInput(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (file) stageAttachmentFiles([file])
  }

  function finishVoiceNote(capture: PcmVoiceCapture) {
    const roomID = voiceRoomIDRef.current
    voicePcmRef.current = null
    if (voiceTimeoutRef.current !== null) window.clearTimeout(voiceTimeoutRef.current)
    voiceTimeoutRef.current = null
    setVoiceCaptureStatus('processing')
    try {
      const { samples, sampleRate } = capture.stop()
      voiceStreamRef.current?.getTracks().forEach((track) => track.stop())
      voiceStreamRef.current = null
      if (samples.length === 0) throw new Error(t('workspace.errors.noMicrophoneAudio'))
      const durationMilliseconds = Math.max(1, Math.round((samples.length / sampleRate) * 1000))
      const file = new File([encodePcmWav(samples, sampleRate)], `voice-note-${Date.now()}.wav`, { type: 'audio/wav' })
      const previewURL = typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : ''
      const revokePreview = () => {
        if (previewURL && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(previewURL)
      }
      setMediaApproval({
        items: [mediaApprovalItemFromFile(file.name, file, previewURL)],
        onApprove: () => {
          revokePreview()
          void sendAttachmentFiles([file], roomID, { kind: 'voice', durationMilliseconds }).finally(() => setVoiceCaptureStatus(null))
        },
        onCancel: () => {
          revokePreview()
          setVoiceCaptureStatus(null)
        },
      })
    } catch (recordError) {
      setError(describeError(recordError))
      setVoiceCaptureStatus(null)
    }
  }

  function stopRecording() {
    const capture = voicePcmRef.current
    if (capture) {
      finishVoiceNote(capture)
      return
    }
    const recorder = voiceRecorderRef.current
    if (!recorder || recorder.state === 'inactive') return
    if (voiceTimeoutRef.current !== null) window.clearTimeout(voiceTimeoutRef.current)
    voiceTimeoutRef.current = null
    recorder.stop()
  }

  async function startRecording(kind: CaptureKind) {
    if (!selectedRoomID || busy || voiceCaptureStatus) return
    if (!navigator.mediaDevices?.getUserMedia || (kind === 'video' ? typeof MediaRecorder === 'undefined' : typeof AudioContext === 'undefined')) {
      setError(t(kind === 'video' ? 'workspace.errors.videoRecordingUnsupported' : 'workspace.errors.voiceRecordingUnsupported'))
      return
    }
    let stream: MediaStream | null = null
    let audioContext: AudioContext | null = null
    try {
      audioContext = kind === 'voice' ? new AudioContext() : null
      const audioConstraints: MediaStreamConstraints['audio'] = selectedAudioInputDeviceId
        ? { deviceId: { exact: selectedAudioInputDeviceId } }
        : true
      const constraints: MediaStreamConstraints = kind === 'video'
        ? { audio: audioConstraints, video: { width: { ideal: 640 }, height: { ideal: 480 } } }
        : { audio: audioConstraints }
      stream = await navigator.mediaDevices.getUserMedia(constraints)
      void navigator.mediaDevices.enumerateDevices?.().then((devices) => {
        setAudioInputDevices(devices.filter((device) => device.kind === 'audioinput'))
      }).catch(() => { })
      voiceRoomIDRef.current = selectedRoomID
      voiceStreamRef.current = stream
      if (audioContext) {
        voicePcmRef.current = startPcmVoiceCapture(audioContext, stream)
      } else {
        const startedAt = Date.now()
        const mimeType = preferredVideoMimeType()
        const recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), videoBitsPerSecond: 1_000_000 })
        voiceChunksRef.current = []
        voiceRecorderRef.current = recorder
        recorder.ondataavailable = (event) => { if (event.data.size > 0) voiceChunksRef.current.push(event.data) }
        recorder.onstop = () => {
          const roomID = voiceRoomIDRef.current
          const chunks = voiceChunksRef.current
          voiceChunksRef.current = []
          voiceRecorderRef.current = null
          voiceStreamRef.current?.getTracks().forEach((track) => track.stop())
          voiceStreamRef.current = null
          if (voiceTimeoutRef.current !== null) window.clearTimeout(voiceTimeoutRef.current)
          voiceTimeoutRef.current = null
          if (chunks.length === 0) {
            setVoiceCaptureStatus(null)
            return
          }
          setVoiceCaptureStatus('processing')
          const durationMilliseconds = Math.max(1, Math.min(Date.now() - startedAt, maxVideoMessageMilliseconds))
          const extension = recorder.mimeType.includes('mp4') ? 'mp4' : 'webm'
          const file = new File(chunks, `video-message-${Date.now()}.${extension}`, { type: recorder.mimeType || `video/${extension}` })
          const previewURL = typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : ''
          const revokePreview = () => {
            if (previewURL && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(previewURL)
          }
          setMediaApproval({
            items: [mediaApprovalItemFromFile(file.name, file, previewURL)],
            onApprove: () => {
              revokePreview()
              void sendAttachmentFiles([file], roomID, { kind: 'video', durationMilliseconds }).finally(() => setVoiceCaptureStatus(null))
            },
            onCancel: () => {
              revokePreview()
              setVoiceCaptureStatus(null)
            },
          })
        }
        recorder.onerror = () => {
          voiceStreamRef.current?.getTracks().forEach((track) => track.stop())
          voiceStreamRef.current = null
          voiceRecorderRef.current = null
          if (voiceTimeoutRef.current !== null) window.clearTimeout(voiceTimeoutRef.current)
          voiceTimeoutRef.current = null
          setVoiceCaptureStatus(null)
          setError(t('workspace.errors.cameraRecordingFailed'))
        }
        recorder.start(250)
      }
      setError('')
      setCaptureKind(kind)
      setVoiceCaptureStatus('recording')
      voiceTimeoutRef.current = window.setTimeout(stopRecording, kind === 'video' ? maxVideoMessageMilliseconds : 4 * 60 * 1000)
    } catch (recordError) {
      stream?.getTracks().forEach((track) => track.stop())
      voiceStreamRef.current = null
      voiceRecorderRef.current = null
      void audioContext?.close().catch(() => { })
      setError(describeError(recordError))
    }
  }
  return { ...app, submitMessage, sendComposerDraft, stageAttachmentFiles, removeStagedAttachment, retryStagedAttachment, moveStagedAttachmentItem, handleAttachmentInput, startRecording, stopRecording }
}
