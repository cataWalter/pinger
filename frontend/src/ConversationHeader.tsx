import { memo, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, BellOff, Check, Globe, Languages, MoreHorizontal, Search, Sparkles, Star, UsersRound, Download, EyeOff, Images } from 'lucide-react'
import { languageName, roomLearningLanguageChoice, roomLearningLanguageKey, roomTutorLanguageChoice, roomTutorLanguageKey } from './aiSettings'
import { onlineAIEndpointOf, onlineServiceLabelForEndpoint, textAIProviderOf } from './aiProvider'
import { ActionMenu } from './appShared'
import { RoomLanguageMenu } from './RoomLanguageMenu'
import { LOCAL_AI_TITLE_CHARACTERS } from './localAIChats'
import { Avatar, preferenceBoolean, isDirectLikeRoom, isNeedsReplyRoom, IconTooltip } from './appShared'
import { useSessionRooms } from './AppDomainContexts'

const COMPACT_HEADER_QUERY = '(max-width: 430px)'

function useCompactHeader() {
  const [compact, setCompact] = useState(() => window.matchMedia?.(COMPACT_HEADER_QUERY).matches ?? false)
  useEffect(() => {
    const media = window.matchMedia?.(COMPACT_HEADER_QUERY)
    if (!media) return
    const update = () => setCompact(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  return compact
}

export const ConversationHeader = memo(function ConversationHeader() {
  const { t } = useTranslation()
  const { activeAccountID, chatExport, exportSelectedRoomChat, languageRoles, loadingHistory, localAIActiveChat, localAIChatOpen, localAIRenameDraft, markRoomAnswered, openMediaGallery, openRoomInfo, preferences, saveLocalAIRename, selectedRoom, selectedRoomAvatar, selectedRoomAvatarSource, selectedRoomID, setLocalAIRenameDraft, setMobilePane, setPreference, setProfilePhotoPreview, setSearchOpen } = useSessionRooms()
  const compactHeader = useCompactHeader()
  const [languageMenuOpen, setLanguageMenuOpen] = useState(false)
  const onlineAI = localAIChatOpen && textAIProviderOf(preferences) === 'online'
  const providerName = onlineAI ? onlineServiceLabelForEndpoint(onlineAIEndpointOf(preferences)) : ''
  const roomLanguageMenu = selectedRoom ? <RoomLanguageMenu
    showTrigger={!compactHeader}
    open={languageMenuOpen}
    onOpenChange={setLanguageMenuOpen}
    learningLanguage={roomLearningLanguageChoice(preferences, selectedRoom.id)}
    explanationLanguage={roomTutorLanguageChoice(preferences, selectedRoom.id)}
    learningDefaultName={languageName(languageRoles.learning, languageRoles.languages)}
    explanationDefaultName={languageName(languageRoles.defaultLanguage, languageRoles.languages)}
    languages={languageRoles.languages}
    onLearningLanguageChange={(code) => void setPreference(roomLearningLanguageKey(selectedRoom.id), code)}
    onExplanationLanguageChange={(code) => void setPreference(roomTutorLanguageKey(selectedRoom.id), code)}
  /> : null
  return (
    <header className="conversation-header">
      <button className="mobile-back-button icon-button" type="button" aria-label={t('workspaceHeader.backToRooms')} title={t('workspaceHeader.backToRooms')} onClick={() => setMobilePane('rooms')}>
        <ArrowLeft size={17} />
      </button>
      {preferenceBoolean(preferences, 'privacy.incognito') && <span className="content-blur-indicator" role="status" aria-label={t('workspaceHeader.contentBlurOn')} title={t('workspaceHeader.contentBlurOn')}><EyeOff size={14} /></span>}
      {localAIChatOpen ? (
        <>
          <span className="conversation-ai-mark" aria-hidden="true"><Sparkles size={20} /></span>
          <div className="conversation-title">
            {localAIRenameDraft === null ? <h2>{localAIActiveChat?.title || t('workspaceHeader.aiChat')}</h2> : <input className="local-ai-title-input" aria-label={t('workspaceAccessible.chatTitle')} spellCheck={false} autoCorrect="off" autoCapitalize="off" value={localAIRenameDraft} maxLength={LOCAL_AI_TITLE_CHARACTERS} autoFocus onChange={(event) => setLocalAIRenameDraft(event.currentTarget.value)} onBlur={() => setLocalAIRenameDraft(null)} onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault()
                setLocalAIRenameDraft(null)
              } else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault()
                void saveLocalAIRename(event.currentTarget.value)
              }
            }} />}
            <span>{t('workspaceHeader.notSharedWithRooms')}</span>
          </div>
          <span className="conversation-ai-route" title={t(onlineAI ? 'workspaceHeader.onlineRouteTitle' : 'workspaceHeader.localRouteTitle')}>
            {onlineAI ? <Globe size={14} aria-hidden="true" /> : <Sparkles size={14} aria-hidden="true" />}
            <span>{onlineAI ? (providerName === 'Online AI' ? t('workspaceHeader.onlineAI') : `${providerName} · ${t('workspaceHeader.online')}`) : t('workspaceHeader.localModel')}</span>
          </span>
        </>
      ) : selectedRoom ? (
        <>
          {selectedRoomAvatarSource ? (
            <button
              className="profile-photo-trigger"
              type="button"
              aria-label={t('workspaceHeader.profilePhotoFor', { room: selectedRoom.name || selectedRoom.id })}
              title={t('workspaceHeader.openProfilePhoto')}
              onClick={() => setProfilePhotoPreview({ source: selectedRoomAvatarSource, label: selectedRoom.name || selectedRoom.id })}
            >
              <Avatar uri={selectedRoomAvatar} label={selectedRoom.name || selectedRoom.id} className="conversation-room-avatar" />
            </button>
          ) : (
            <Avatar uri={selectedRoomAvatar} label={selectedRoom.name || selectedRoom.id} className="conversation-room-avatar" />
          )}
          <div className="conversation-title">
            <h2>{selectedRoom.name || selectedRoom.id}</h2>
            {!isDirectLikeRoom(selectedRoom) && selectedRoom.topic && <span title={selectedRoom.topic}>{selectedRoom.topic}</span>}
          </div>
          <span className="conversation-state-icons">
            {selectedRoom.favorite && <Star size={13} fill="currentColor" aria-label={t('workspaceHeader.favoriteRoom')} />}
            {selectedRoom.muted && <BellOff size={13} aria-label={t('workspaceHeader.notificationsMuted')} />}
          </span>
          <div className="conversation-actions">
            <div className="conversation-action-group" role="group" aria-label={t('workspaceHeader.utilities')}>
              <IconTooltip label={t('workspace.search.title')}>
                <button className="icon-button" type="button" aria-label={t('workspace.search.title')} onClick={() => setSearchOpen(true)}>
                  <Search size={16} />
                </button>
              </IconTooltip>
            </div>
            <div className="conversation-action-group" role="group" aria-label={t('workspaceHeader.roomControls')}>
              {isNeedsReplyRoom(selectedRoom) && <IconTooltip label={t('workspaceHeader.markAnswered')}><button className="icon-button" type="button" aria-label={t('workspaceHeader.markAnswered')} onClick={() => void markRoomAnswered(selectedRoom.id)}><Check size={16} /></button></IconTooltip>}
            </div>
            {!compactHeader && <div className="conversation-action-group" role="group" aria-label={t('workspaceHeader.roomLanguage')}>
              {roomLanguageMenu}
            </div>}
            <div className="conversation-action-group" role="group" aria-label={t('workspaceHeader.roomDetails')}>
              {!compactHeader && <IconTooltip label={t('workspaceHeader.roomDetails')}>
                <button className="icon-button" type="button" aria-label={t('workspaceHeader.roomDetails')} onClick={() => void openRoomInfo()}>
                  <UsersRound size={16} />
                </button>
              </IconTooltip>}
              <ActionMenu key={`${activeAccountID}:${selectedRoomID}`} label={t('workspaceHeader.roomActions')} icon={<MoreHorizontal size={16} />} items={[
                ...(compactHeader ? [
                  { label: t('workspaceHeader.roomDetails'), icon: <UsersRound size={16} />, onSelect: () => void openRoomInfo() },
                  { label: t('workspaceHeader.roomLanguage'), icon: <Languages size={16} />, onSelect: () => setLanguageMenuOpen(true) },
                ] : []),
                { label: t('workspaceHeader.mediaGallery'), icon: <Images size={16} />, onSelect: () => void openMediaGallery(), disabled: loadingHistory },
                { label: t('workspaceHeader.exportChat'), icon: <Download size={16} />, onSelect: () => void exportSelectedRoomChat(), disabled: chatExport?.phase === 'running' },
                { label: t(selectedRoom.favorite ? 'workspaceHeader.removeFavorite' : 'workspaceHeader.addFavorite'), icon: <Star size={16} />, active: selectedRoom.favorite, onSelect: () => void setPreference(`room.favorite.${selectedRoom.id}`, !selectedRoom.favorite) },
                { label: t(selectedRoom.muted ? 'workspaceHeader.unmuteRoom' : 'workspaceHeader.muteRoom'), icon: <BellOff size={16} />, active: selectedRoom.muted, onSelect: () => void setPreference(`room.muted.${selectedRoom.id}`, !selectedRoom.muted) },
              ]} />
            </div>
          </div>
          {compactHeader && roomLanguageMenu}
        </>
      ) : (
        <>
          <div className="conversation-title">
            <h2>Pinger</h2>
            <span>{t('workspaceHeader.chooseRoom')}</span>
          </div>
          <div className="conversation-actions">
            <div className="conversation-action-group" role="group" aria-label={t('workspaceHeader.utilities')}>
              <IconTooltip label={t('workspace.search.title')}>
                <button className="icon-button" type="button" aria-label={t('workspace.search.title')} onClick={() => setSearchOpen(true)}>
                  <Search size={16} />
                </button>
              </IconTooltip>
            </div>
          </div>
        </>
      )}
    </header>
  )
})
