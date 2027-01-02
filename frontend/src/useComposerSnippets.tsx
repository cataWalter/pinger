import { useLayoutEffect, useRef } from 'react'
import { AppService } from '../bindings/mychat/desktop'
import { type Invite } from '../bindings/mychat/desktop/models.js'
import { formatComposerText, insertEmoji, type ComposerFormat } from './composerText'
import { adjustMentionBindings, insertMention, type MentionBinding, type MentionSuggestion } from './mentions'
import { saveSnippets, type Snippet } from './snippets'
import { useSnippetExpander } from './useSnippetExpander'
import { describeError } from './appShared'
import { i18n } from './i18n'
import { getVolatileAIDraft, updateVolatileAIDraft } from './volatileAIDrafts'
import { deleteStoredSuggestedReplies } from './volatileSuggestedReplies'
import type { useMessageAIActions } from './useMessageAIActions'

export function useComposerSnippets(app: ReturnType<typeof useMessageAIActions>) {
  const { activeAccountID, aiPanel, closeLanguageTutor, composeDraftStore, composeTextRef, composerEmojiSelectionRef, composerInputRef, editTarget, emojiMatch, emojiOptions, focusTimelineMessage, handleTimelineAudioEnded, inviteBusyRoomID, languageTutorState, mentionBindings, mentionEnd, mentionOptions, mentionStart, openMessageContextMenu, openThreadPanel, removeReaction, roomDraftMentionsRef, roomDrafts, selectedRoomID, selectedRoomRef, sendReaction, setAIPanel, setComposeText, setEditTarget, setEmojiMatch, setEmojiPickerOpen, setError, setInviteBusyRoomID, setMentionBindings, setMentionQuery, setMentionStart, setReplyTarget, setSnapshot, setSnippets, setSuggestedReplies, setVolatileAIDrafts, setVolatileSuggestedReplies, showRoom, snippets, startDirectChat, timelineMessageActionsRef, updateEmojiQuery, updateMentionQuery, volatileAIDrafts } = app

  function setComposeDraft(text: string, nextBindings?: MentionBinding[]) {
    const previousText = composeDraftStore.getText()
    composeTextRef.current = text
    setComposeText(text)
    if (nextBindings !== undefined) {
      setMentionBindings(nextBindings)
      if (!editTarget && selectedRoomID) {
        const draftKey = `${activeAccountID}:${selectedRoomID}`
        if (nextBindings.length > 0) roomDraftMentionsRef.current.set(draftKey, nextBindings)
        else roomDraftMentionsRef.current.delete(draftKey)
      }
    } else if (previousText !== text) {
      setMentionBindings((current) => {
        const adjusted = current.length === 0 ? current : adjustMentionBindings(previousText, text, current)
        if (!editTarget && selectedRoomID) {
          const draftKey = `${activeAccountID}:${selectedRoomID}`
          if (adjusted.length > 0) roomDraftMentionsRef.current.set(draftKey, adjusted)
          else roomDraftMentionsRef.current.delete(draftKey)
        }
        return adjusted
      })
    }
    if (!editTarget && selectedRoomID) {
      if (getVolatileAIDraft(volatileAIDrafts, activeAccountID, selectedRoomID)) {
        setVolatileAIDrafts((current) => updateVolatileAIDraft(current, activeAccountID, selectedRoomID, text))
      } else if (text) roomDrafts.set(selectedRoomID, text)
      else roomDrafts.delete(selectedRoomID)
    }
  }

  timelineMessageActionsRef.current = {
    onOpenContextMenu: openMessageContextMenu,
    onFocusMessage: focusTimelineMessage,
    onAudioEnded: handleTimelineAudioEnded,
    onUseTranscript: (text) => {
      setComposeDraft(text)
      composerInputRef.current?.focus()
    },
    onSendReaction: sendReaction,
    onRemoveReaction: removeReaction,
    onStartDirectChat: startDirectChat,
    onOpenThread: openThreadPanel,
  }
  const snippetExpander = useSnippetExpander({
    getValue: () => composeDraftStore.getText(),
    snippets,
    roomID: selectedRoomID,
    inputRef: composerInputRef,
    setValue: setComposeDraft,
    onExpanded: () => {
      setEmojiMatch(null)
      setMentionStart(-1)
    },
    onUndo: (value, caret) => {
      updateMentionQuery(value, caret)
      updateEmojiQuery(value, caret)
    },
  })
  const snippetOptions = snippetExpander.suggestions
  const snippetMatch = snippetExpander.match
  const snippetMenuVisible = snippetExpander.visible
    && !(mentionStart >= 0 && mentionOptions.length > 0)
    && emojiOptions.length === 0

  const pendingMentionCaretRef = useRef<{ text: string; caret: number } | null>(null)

  useLayoutEffect(() => {
    const pending = pendingMentionCaretRef.current
    if (!pending) return
    const input = composerInputRef.current
    if (!input || composeTextRef.current !== pending.text) {
      pendingMentionCaretRef.current = null
      return
    }
    if (input.value !== pending.text) return
    pendingMentionCaretRef.current = null
    input.focus()
    input.setSelectionRange(pending.caret, pending.caret)
  })

  function applyMention(suggestion: MentionSuggestion) {
    if (mentionStart < 0) return
    const currentText = composeDraftStore.getText()
    const inserted = insertMention(currentText, mentionStart, mentionEnd, suggestion, mentionBindings)
    pendingMentionCaretRef.current = { text: inserted.text, caret: inserted.caret }
    setComposeDraft(inserted.text, inserted.bindings)
    setMentionStart(-1)
    setMentionQuery('')
  }

  function useLanguageTutorDraft(text: string) {
    const draft = text.trim()
    if (languageTutorState?.mode !== 'draft' || !draft || editTarget) return
    if (languageTutorState.accountID !== activeAccountID || languageTutorState.roomID !== selectedRoomRef.current) {
      closeLanguageTutor()
      return
    }
    setComposeDraft(draft)
    closeLanguageTutor()
    requestAnimationFrame(() => composerInputRef.current?.focus())
  }

  // useSuggestedReply fills the composer with the chosen option. It does not send the message or change the reply target.
  function useSuggestedReply(text: string) {
    setSuggestedReplies(null)
    if (selectedRoomID) setVolatileSuggestedReplies((current) => deleteStoredSuggestedReplies(current, activeAccountID, selectedRoomID))
    setComposeDraft(text)
    requestAnimationFrame(() => composerInputRef.current?.focus())
  }

  function acceptAIResult() {
    if (!aiPanel?.result || aiPanel.busy || editTarget || aiPanel.acceptAction.kind === 'none') return
    // Never drop a result into a different room than the one it was requested in. The panel stays open so nothing is lost.
    if (aiPanel.roomID && aiPanel.roomID !== selectedRoomRef.current) {
      setError(i18n.t('workspace.errors.aiResultOtherChat'))
      return
    }
    if (aiPanel.acceptAction.kind === 'reply') {
      setEditTarget(null)
      setReplyTarget(aiPanel.acceptAction.target)
    }
    setComposeDraft(aiPanel.result)
    setAIPanel(null)
    composerInputRef.current?.focus()
  }

  function updateSnippets(next: Snippet[]) {
    setSnippets(next)
    saveSnippets(next)
  }

  function applyEmojiSuggestion(emoji: string) {
    if (!emojiMatch) return
    const currentText = composeDraftStore.getText()
    const { text, caret } = insertEmoji(currentText, emojiMatch.start, emojiMatch.end, emoji)
    setComposeDraft(text)
    setEmojiMatch(null)
    requestAnimationFrame(() => {
      const input = composerInputRef.current
      if (!input) return
      input.focus()
      input.setSelectionRange(caret, caret)
    })
  }

  function toggleComposerEmojiPicker() {
    const input = composerInputRef.current
    const valueLength = composeTextRef.current.length
    const start = Math.max(0, Math.min(input?.selectionStart ?? valueLength, valueLength))
    const end = Math.max(start, Math.min(input?.selectionEnd ?? start, valueLength))
    composerEmojiSelectionRef.current = { start, end }
    setEmojiPickerOpen((open) => !open)
  }

  function insertPickedEmoji(emoji: string) {
    const currentText = composeTextRef.current
    const start = Math.min(composerEmojiSelectionRef.current.start, currentText.length)
    const end = Math.max(start, Math.min(composerEmojiSelectionRef.current.end, currentText.length))
    const nextText = currentText.slice(0, start) + emoji + currentText.slice(end)
    const caret = start + emoji.length
    setComposeDraft(nextText)
    setEmojiPickerOpen(false)
    setEmojiMatch(null)
    requestAnimationFrame(() => {
      const input = composerInputRef.current
      if (!input) return
      input.focus()
      input.setSelectionRange(caret, caret)
    })
  }

  function applyFormatting(format: ComposerFormat) {
    const input = composerInputRef.current
    const currentText = composeDraftStore.getText()
    const start = input?.selectionStart ?? currentText.length
    const end = input?.selectionEnd ?? currentText.length
    const result = formatComposerText(currentText, start, end, format)
    setComposeDraft(result.text)
    requestAnimationFrame(() => {
      const target = composerInputRef.current
      if (!target) return
      target.focus()
      target.setSelectionRange(result.selectionStart, result.selectionEnd)
    })
  }

  async function acceptInvite(invite: Invite) {
    if (inviteBusyRoomID) return
    setInviteBusyRoomID(invite.roomId)
    try {
      const roomID = await AppService.AcceptInvite(invite.roomId)
      setSnapshot(await AppService.Snapshot())
      showRoom(roomID)
    } catch (inviteError) {
      setError(describeError(inviteError))
    } finally {
      setInviteBusyRoomID('')
    }
  }

  async function declineInvite(invite: Invite) {
    if (inviteBusyRoomID) return
    setInviteBusyRoomID(invite.roomId)
    try {
      await AppService.DeclineInvite(invite.roomId)
      setSnapshot((current) => current ? { ...current, invites: (current.invites ?? []).filter((candidate) => candidate.roomId !== invite.roomId) } : current)
    } catch (inviteError) {
      setError(describeError(inviteError))
    } finally {
      setInviteBusyRoomID('')
    }
  }

  return { ...app, snippetExpander, snippetOptions, snippetMatch, snippetMenuVisible, applyMention, useLanguageTutorDraft, useSuggestedReply, acceptAIResult, setComposeDraft, updateSnippets, applyEmojiSuggestion, toggleComposerEmojiPicker, insertPickedEmoji, applyFormatting, acceptInvite, declineInvite }
}
