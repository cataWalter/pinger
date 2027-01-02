import { useCallback, useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Events } from '@wailsio/runtime'
import { type Room } from '../bindings/mychat/desktop/models.js'
import { SYSTEM_THEME_NAME, resolveThemeColors, themeIdForPreference } from './themes'
import { startupThemeName } from './startupTheme'
import { isLocalAIRoomID, localAIChatIDFromRoomID, localAIChatToRoom, localAIFavoritePreference, localAIPinnedPreference, localAIIncludeInAllPreference, localAIChatIcon, localAIRoomID } from './localAIChats'
import { filterMentionSuggestions } from './mentions'
import { type ChatExportProgressEvent, preferenceBoolean, preferenceString, isUnansweredRoom, isNeedsReplyRoom, compareRoomActivity, roomSearchRank } from './appShared'
import type { RoomContextMenuState } from './uiOverlayStore'
import type { useTimelineHistory } from './useTimelineHistory'

export function useInboxState(app: ReturnType<typeof useTimelineHistory>) {
  const { t } = useTranslation()
  const { activeAccountID, chatExport, editTarget, editTargetRef, imageSendRun, localAIChatId, localAIChatList, localAIChatOpen, mentionActiveIndex, mentionQuery, mentionStart, preferences, replyTarget, roomMembers, roomRefinements, roomScope, roomSelectionAnchorRef, rooms, search, selectedRoom, selectedRoomID, selectedRoomIDs, setAudioInputDevices, setChatExport, setImageSendRun, setMentionActiveIndex, setSelectedAudioInputDeviceId, setSelectedRoomIDs, setSystemPrefersDark, snapshot, systemPrefersDark } = app
  // Progress is only listened to while an image from the composer is generating.
  const imageRunRequestID = imageSendRun?.requestID ?? ''
  useEffect(() => {
    if (!imageRunRequestID) return
    return Events.On('local-ai:image-progress', (event: { data: unknown }) => {
      const update = event.data as { requestId?: string; stage?: string; step?: number; totalSteps?: number } | undefined
      if (update?.requestId !== imageRunRequestID) return
      setImageSendRun((current) => current?.requestID === imageRunRequestID
        ? { ...current, stage: update.stage ?? current.stage, step: update.step ?? current.step, totalSteps: update.totalSteps ?? current.totalSteps }
        : current)
    })
  }, [imageRunRequestID, setImageSendRun])
  // Export progress is only listened to while a room export is running.
  const runningChatExportRoomID = chatExport?.phase === 'running' ? chatExport.roomID : ''
  const chatExportForSelectedRoom = chatExport && chatExport.roomID === selectedRoom?.id ? chatExport : null
  useEffect(() => {
    if (!runningChatExportRoomID) return
    return Events.On('chat-export:progress', (event: { data: unknown }) => {
      const update = event.data as ChatExportProgressEvent | undefined
      if (update?.roomId !== runningChatExportRoomID) return
      setChatExport((current) => current?.phase === 'running' && current.roomID === runningChatExportRoomID
        ? { ...current, stage: update.stage }
        : current)
    })
  }, [runningChatExportRoomID, setChatExport])

  const audioInputDevicePreference = preferenceString(preferences, 'audio.input_device', '')
  useEffect(() => {
    setSelectedAudioInputDeviceId(audioInputDevicePreference)
  }, [audioInputDevicePreference, setSelectedAudioInputDeviceId])

  useEffect(() => {
    let active = true
    const mediaDevices = navigator.mediaDevices
    if (!mediaDevices?.enumerateDevices) return

    const refreshAudioInputDevices = () => {
      void mediaDevices.enumerateDevices().then((devices) => {
        if (active) setAudioInputDevices(devices.filter((device) => device.kind === 'audioinput'))
      }).catch(() => { })
    }
    refreshAudioInputDevices()
    mediaDevices.addEventListener?.('devicechange', refreshAudioInputDevices)
    return () => {
      active = false
      mediaDevices.removeEventListener?.('devicechange', refreshAudioInputDevices)
    }
  }, [setAudioInputDevices])
  editTargetRef.current = editTarget
  const archivedPreferenceKey = useCallback((roomID: string, accountID = '') => `room.archived.${accountID || activeAccountID || 'primary'}.${roomID}`, [activeAccountID])
  const localAIRooms = useMemo(() => localAIChatList.chats.map((chat) => localAIChatToRoom(chat, preferenceBoolean(preferences, localAIFavoritePreference(chat.id)), preferenceBoolean(preferences, localAIPinnedPreference(chat.id)))), [localAIChatList.chats, preferences])
  // Private model chats belong to no Matrix account, so they join the All list only when included.
  const localAIRoomsForList = useMemo(() => roomScope === 'local-ai' ? localAIRooms : localAIRooms.filter((room) => {
    const chatID = localAIChatIDFromRoomID(room.id)
    return chatID !== null && preferenceBoolean(preferences, localAIIncludeInAllPreference(chatID))
  }), [localAIRooms, preferences, roomScope])
  const localAIIconByRoomID = useMemo(() => new Map(localAIChatList.chats.map((chat) => [localAIRoomID(chat.id), localAIChatIcon(chat)] as const)), [localAIChatList.chats])
  const listRooms = useMemo(() => [...rooms, ...localAIRoomsForList], [rooms, localAIRoomsForList])
  const filteredRooms = useMemo(() => {
    const query = search.trim().toLowerCase()
    const today = Date.now()
    const pinFavorites = preferenceString(preferences, 'sidebar.pinned_style', 'Top of list') === 'Top of list'
    return listRooms.flatMap((room) => {
      const rank = query ? roomSearchRank(room, query) : 0
      if (rank === null) return []
      const localAI = isLocalAIRoomID(room.id)
      const archived = !localAI && preferenceBoolean(preferences, archivedPreferenceKey(room.id, room.accountId))
      const matchesArchive = roomScope === 'local-ai' ? localAI : roomScope === 'archived' ? archived : !archived || Boolean(query)
      const matchesRefinements = (!roomRefinements.unanswered || (!localAI && isUnansweredRoom(room)))
        && (!roomRefinements.needsReply || isNeedsReplyRoom(room))
        && (!roomRefinements.favorite || room.favorite)
      return matchesArchive && matchesRefinements ? [{ room, rank }] : []
    }).sort((left, right) => {
      const pinnedOrder = Number(right.room.pinned) - Number(left.room.pinned)
      if (pinnedOrder !== 0) return pinnedOrder
      if (left.rank !== right.rank) return left.rank - right.rank
      const favoriteOrder = pinFavorites
        ? Number(right.room.favorite) - Number(left.room.favorite)
        : 0
      return favoriteOrder || compareRoomActivity(left.room, right.room, today)
    }).map(({ room }) => room)
  }, [listRooms, search, preferences, roomScope, roomRefinements, archivedPreferenceKey])
  // The open private chat takes the highlight, because the Matrix selection is cleared while it is open.
  const activeListRoomID = localAIChatOpen ? (localAIChatId ? localAIRoomID(localAIChatId) : '') : selectedRoomID
  const needsReplyCount = useMemo(() => rooms.filter((room) => isNeedsReplyRoom(room) && !preferenceBoolean(preferences, archivedPreferenceKey(room.id, room.accountId))).length, [rooms, preferences, archivedPreferenceKey])
  const getRoomContextMenuState = useCallback((roomContextMenu: RoomContextMenuState) => {
    const contextMenuRooms = roomContextMenu
      ? (selectedRoomIDs.includes(roomContextMenu.roomID) ? selectedRoomIDs : [roomContextMenu.roomID])
        .map((roomID) => listRooms.find((room) => room.id === roomID))
        .filter((room): room is Room => Boolean(room))
      : []
    const contextMenuNeedsReplyAddRooms = contextMenuRooms.filter((room) => isUnansweredRoom(room) && !isNeedsReplyRoom(room))
    const contextMenuNeedsReplyAddCount = contextMenuNeedsReplyAddRooms.length
    const contextMenuIsBulk = contextMenuRooms.length > 1
    const contextMenuHasUnread = contextMenuRooms.some((room) => room.unread > 0 || room.markedUnread)
    const contextMenuNeedsArchive = contextMenuRooms.some((room) => !preferenceBoolean(preferences, archivedPreferenceKey(room.id, room.accountId)))
    const contextMenuNeedsPin = contextMenuRooms.some((room) => !room.pinned)
    const contextMenuNeedsFavorite = contextMenuRooms.some((room) => !room.favorite)
    const contextMenuNeedsMute = contextMenuRooms.some((room) => !room.muted)
    const contextMenuChatID = roomContextMenu ? localAIChatIDFromRoomID(roomContextMenu.roomID) : null
    const contextMenuLocalAIRoom = contextMenuChatID === null ? null : localAIRooms.find((room) => room.id === roomContextMenu?.roomID) ?? null
    const contextMenuLocalAIInAll = contextMenuChatID !== null && preferenceBoolean(preferences, localAIIncludeInAllPreference(contextMenuChatID))
    return { contextMenuRooms, contextMenuNeedsReplyAddRooms, contextMenuNeedsReplyAddCount, contextMenuIsBulk, contextMenuHasUnread, contextMenuNeedsArchive, contextMenuNeedsPin, contextMenuNeedsFavorite, contextMenuNeedsMute, contextMenuChatID, contextMenuLocalAIRoom, contextMenuLocalAIInAll }
  }, [archivedPreferenceKey, listRooms, localAIRooms, preferences, selectedRoomIDs])

  useEffect(() => {
    setSelectedRoomIDs([])
    roomSelectionAnchorRef.current = ''
  }, [roomScope, roomRefinements.unanswered, roomRefinements.needsReply, roomRefinements.favorite, search, roomSelectionAnchorRef, setSelectedRoomIDs])
  const mentionOptions = useMemo(() => {
    if (mentionStart < 0) return []
    return filterMentionSuggestions(roomMembers, mentionQuery, {
      currentUserID: snapshot?.profile.userId ?? '',
      allowRoomMention: Boolean(selectedRoom && !selectedRoom.direct),
      roomMentionSubtitle: t('composer.mentionRoomSubtitle'),
    })
  }, [mentionStart, roomMembers, mentionQuery, snapshot?.profile.userId, selectedRoom, t])

  useEffect(() => {
    if (mentionOptions.length === 0) {
      if (mentionActiveIndex !== 0) setMentionActiveIndex(0)
    } else if (mentionActiveIndex >= mentionOptions.length) {
      setMentionActiveIndex(mentionOptions.length - 1)
    }
  }, [mentionOptions.length, mentionActiveIndex, setMentionActiveIndex])
  const themePreference = preferenceString(preferences, 'appearance.theme', snapshot ? SYSTEM_THEME_NAME : startupThemeName())
  const themeChoice = themeIdForPreference(themePreference, systemPrefersDark)
  const { accentPalette, bubbleColor } = resolveThemeColors(
    themeChoice,
    preferenceString(preferences, 'appearance.accent_color', ''),
    preferenceString(preferences, 'appearance.bubble_color', ''),
  )
  const safeBubbleColor = bubbleColor
  const composerContextMessage = editTarget ?? replyTarget

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)')
    const updateSystemTheme = (event: MediaQueryListEvent) => setSystemPrefersDark(event.matches)
    setSystemPrefersDark(mediaQuery.matches)
    mediaQuery.addEventListener('change', updateSystemTheme)
    return () => mediaQuery.removeEventListener('change', updateSystemTheme)
  }, [setSystemPrefersDark])

  return { ...app, imageRunRequestID, runningChatExportRoomID, chatExportForSelectedRoom, audioInputDevicePreference, archivedPreferenceKey, localAIRooms, localAIRoomsForList, localAIIconByRoomID, listRooms, filteredRooms, activeListRoomID, needsReplyCount, getRoomContextMenuState, mentionOptions, themePreference, themeChoice, accentPalette, bubbleColor, safeBubbleColor, composerContextMessage }
}
