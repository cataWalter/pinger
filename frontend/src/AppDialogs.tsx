import { memo, Suspense, useMemo, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { Upload } from 'lucide-react'
import { AppService } from '../bindings/mychat/desktop'
import type { Room } from '../bindings/mychat/desktop/models.js'
import { languageName, roomLearningLanguageChoice, roomLearningLanguageKey, roomTutorLanguageChoice, roomTutorLanguageKey } from './aiSettings'
import { preferenceBoolean, rankQuickSwitcherRooms } from './appShared'
import { DialogPresence } from './DialogPresence'
import { useOverlays } from './AppDomainContexts'
import { useSettings } from './SettingsContext'
import { useQuickSwitcherIndex, useQuickSwitcherOpen, useQuickSwitcherQuery, type UIOverlayStore } from './uiOverlayStore'
import { SettingsDialog, AIResultDialogs, MediaApprovalDialog, GeneratedImageDialog, LeaveRoomDialog, RedactDialog, ForwardMessageDialog, MediaGalleryDialog, ImproveDraftDialog, QuickSwitcher, RoomInfoDialog, ThreadPanel, ProfilePhotoViewer, VerificationDialog } from './appLazyDialogs'
import { panelPlacement, sidebarWidthFromShell } from './panelDock'

const QuickSwitcherOverlay = memo(function QuickSwitcherOverlay({
  store,
  rooms,
  inputRef,
  onSelect,
  onClose,
}: {
  store: UIOverlayStore
  rooms: Room[]
  inputRef: RefObject<HTMLInputElement | null>
  onSelect: (roomID: string) => void
  onClose: () => void
}) {
  const query = useQuickSwitcherQuery(store)
  const activeIndex = useQuickSwitcherIndex(store)
  const results = useMemo(() => rankQuickSwitcherRooms(rooms, query), [rooms, query])
  return (
    <Suspense fallback={null}>
      <QuickSwitcher
        results={results}
        query={query}
        activeIndex={activeIndex}
        inputRef={inputRef}
        onQueryChange={store.setQuickSwitcherQuery}
        onActiveIndexChange={store.setQuickSwitcherIndex}
        onSelect={onSelect}
        onClose={onClose}
      />
    </Suspense>
  )
})

export const AppDialogs = memo(function AppDialogs() {
  const { t } = useTranslation()
  const app = useOverlays()
  const { settingsOpen, settingsTab } = useSettings()
  const { acceptAIResult, activeAccountID, activeThread, agentEditor, agentSettingsError, aiEnabled, aiPanel, analyzeWithLanguageTutor, applyImprovedDraft, approveGeneratedImage, archiveInactiveRooms, audioInputDevices, busy, closeAIResult, closeImproveDraft, closeLanguageTutor, closeMediaGallery, confirmMessageForward, createAgentProfile, deleteAgentProfile, editTarget, forwardBusy, forwardError, forwardTargetRoomID, forwardingMessage, generatedImageReview, historyRevision, inferChatGoal, improveDraft, inviteToSelectedRoom, languageRoles, languageTutorState, leaveConfirmOpen, leaveRoomError, leaveSelectedRoom, leavingRoom, mediaApproval, mediaGalleryError, mediaGalleryFilter, mediaGalleryItems, mediaGalleryLoading, mediaGalleryOpen, mediaGalleryScanned, messages, openMediaGallery, openMessageForward, persistRoomAgents, preferences, profilePhotoPreview, quickSwitcherInputRef, redactMessage, redactTarget, regenerateAIResult, resetAccountWorkspace, resolveMediaApproval, roomAgents, roomChatGoal, roomDrafts, roomInfoOpen, roomMembers, roomMembersError, roomMembersLoading, rooms, runImproveDraft, saveAgentProfile, saveChatGoal, selectedAudioInputDeviceId, selectedRoom, selectedRoomID, sendAIFollowUp, setAIFollowUp, setAgentEditor, setAgentSettingsError, setForwardTargetRoomID, setForwardingMessage, setGeneratedImageReview, setImproveDraftGoal, setLeaveConfirmOpen, setLeaveRoomError, setMediaGalleryFilter, setOpenThread, setPreference, setPreferenceWithTransition, setPreferences, setProfilePhotoPreview, setQuickSwitcherOpen, setRedactTarget, setRoomInfoOpen, setSettingsOpen, setSettingsTab, setStagedAttachments, showRoom, snapshot, snippets, stopAIRequest, stopImproveReview, uiOverlayStore, updateSnippets, useLanguageTutorDraft } = app
  const quickSwitcherOpen = useQuickSwitcherOpen(uiOverlayStore)
  // One docked panel at a time; an AI result or tutor owns the dock while open.
  const aiOpen = Boolean(aiPanel || languageTutorState)
  const dockSpace = { viewportWidth: typeof window !== 'undefined' ? window.innerWidth : 0, sidebarWidth: sidebarWidthFromShell() }
  const aiDocked = aiOpen && panelPlacement(dockSpace) === 'docked'
  const threadDocked = Boolean(activeThread) && panelPlacement({ ...dockSpace, hasOtherPanel: aiOpen }) === 'docked'
  return (
    <>
    {aiOpen && <Suspense fallback={null}>
      <AIResultDialogs
        aiPanel={aiPanel}
        languageTutorState={languageTutorState}
        docked={aiDocked}
        hasEditTarget={Boolean(editTarget)}
        languageRoles={languageRoles}
        onCloseAIResult={closeAIResult}
        onAcceptAIResult={acceptAIResult}
        onStopAIRequest={stopAIRequest}
        onRegenerateAIResult={regenerateAIResult}
        onFollowUpChange={setAIFollowUp}
        onSendFollowUp={sendAIFollowUp}
        onCloseLanguageTutor={closeLanguageTutor}
        onCheckLanguageTutorDraft={(text) => void analyzeWithLanguageTutor(text, 'draft')}
        onUseLanguageTutorDraft={useLanguageTutorDraft}
      />
    </Suspense>}
    {improveDraft && <Suspense fallback={null}>
      <ImproveDraftDialog session={improveDraft} spellCheck={preferenceBoolean(preferences, 'composer.spellcheck')} onGoalChange={setImproveDraftGoal} onRun={() => void runImproveDraft()} onStop={stopImproveReview} onUse={applyImprovedDraft} onClose={closeImproveDraft} />
    </Suspense>}
    <DialogPresence open={settingsOpen}>
    {settingsOpen && (
      <Suspense fallback={null}>
        <SettingsDialog
          tab={settingsTab}
          profile={snapshot.profile}
          preferences={preferences}
          snippets={snippets}
          rooms={rooms}
          audioInputDevices={audioInputDevices}
          selectedAudioInputDeviceId={selectedAudioInputDeviceId}
          onArchiveInactiveRooms={archiveInactiveRooms}
          onTabChange={setSettingsTab}
          onClose={() => setSettingsOpen(false)}
          onLogout={async () => {
            await AppService.Logout()
            roomDrafts.clearAccount()
            setStagedAttachments((current) => current.filter((item) => {
              if (item.accountID !== activeAccountID) return true
              if (item.previewURL.startsWith('blob:')) URL.revokeObjectURL(item.previewURL)
              return false
            }))
            setSettingsOpen(false)
            try {
              resetAccountWorkspace(await AppService.Snapshot())
            } catch {
              // The app is closing after logout from the final account.
            }
          }}
          onPreferenceChange={setPreferenceWithTransition}
          onPreferencesChange={setPreferences}
          onSnippetsChange={updateSnippets}
        />
      </Suspense>
    )}
    </DialogPresence>
    <DialogPresence open={roomInfoOpen && !!selectedRoom}>
    {roomInfoOpen && selectedRoom && <Suspense fallback={null}>
      <RoomInfoDialog
        room={selectedRoom}
        chatGoal={roomChatGoal}
        aiEnabled={aiEnabled}
        spellCheck={preferenceBoolean(preferences, 'composer.spellcheck')}
        onInferChatGoal={inferChatGoal}
        onSaveChatGoal={saveChatGoal}
        agents={roomAgents}
        agentEditor={agentEditor}
        agentSettingsError={agentSettingsError}
        members={roomMembers}
        membersLoading={roomMembersLoading}
        membersError={roomMembersError}
        onClose={() => setRoomInfoOpen(false)}
        onAgentEditorChange={setAgentEditor}
        onDefaultAgentChange={(agentID) => void persistRoomAgents({ ...roomAgents, defaultAgentId: agentID })}
        onEditAgent={(agent) => { setAgentSettingsError(''); setAgentEditor(agent) }}
        onDeleteAgent={(agent) => void deleteAgentProfile(agent)}
        onSaveAgent={(event) => void saveAgentProfile(event)}
        onCreateAgent={createAgentProfile}
        onInvite={inviteToSelectedRoom}
        onLeave={() => { setLeaveRoomError(''); setLeaveConfirmOpen(true) }}
        learningLanguage={roomLearningLanguageChoice(preferences, selectedRoom.id)}
        explanationLanguage={roomTutorLanguageChoice(preferences, selectedRoom.id)}
        languageOptions={languageRoles.languages}
        defaultLearningLanguageName={languageName(languageRoles.learning, languageRoles.languages)}
        defaultExplanationLanguageName={languageName(languageRoles.defaultLanguage, languageRoles.languages)}
        onLearningLanguageChange={(code) => void setPreference(roomLearningLanguageKey(selectedRoom.id), code)}
        onExplanationLanguageChange={(code) => void setPreference(roomTutorLanguageKey(selectedRoom.id), code)}
      />
    </Suspense>}
    </DialogPresence>
    {activeThread && <Suspense fallback={null}>
      <ThreadPanel
        key={activeThread.rootID}
        roomID={activeThread.roomID}
        rootID={activeThread.rootID}
        rootMessage={messages.find((message) => message.id === activeThread.rootID)}
        revision={historyRevision}
        currentUserID={snapshot?.profile.userId ?? ''}
        preferences={preferences}
        docked={Boolean(threadDocked)}
        dropHandlerRef={app.threadDropRef}
        members={activeThread.roomID === selectedRoomID ? roomMembers : []}
        membersLoading={activeThread.roomID === selectedRoomID ? roomMembersLoading : false}
        isDirectRoom={Boolean(rooms.find((room) => room.id === activeThread.roomID)?.direct)}
        roomDrafts={roomDrafts}
        canForward={rooms.some((room) => room.id !== activeThread.roomID)}
        onForwardMessage={activeThread.roomID === selectedRoomID ? openMessageForward : undefined}
        onClose={() => setOpenThread(null)}
      />
    </Suspense>}
    {forwardingMessage && <Suspense fallback={null}>
      <ForwardMessageDialog
        message={forwardingMessage}
        destinations={rooms.filter((room) => room.id !== selectedRoomID)}
        targetRoomID={forwardTargetRoomID}
        busy={forwardBusy}
        error={forwardError}
        onTargetChange={setForwardTargetRoomID}
        onClose={() => setForwardingMessage(null)}
        onConfirm={() => void confirmMessageForward()}
      />
    </Suspense>}
    <DialogPresence open={mediaGalleryOpen && !!selectedRoom}>
    {mediaGalleryOpen && selectedRoom && <Suspense fallback={null}>
      <MediaGalleryDialog
        roomID={selectedRoom.id}
        roomName={selectedRoom.name || selectedRoom.id}
        items={mediaGalleryItems}
        filter={mediaGalleryFilter}
        loading={mediaGalleryLoading}
        scanned={mediaGalleryScanned}
        error={mediaGalleryError}
        preferences={preferences}
        onFilterChange={setMediaGalleryFilter}
        onClose={closeMediaGallery}
        onRetry={() => void openMediaGallery()}
      />
    </Suspense>}
    </DialogPresence>
    {mediaApproval && <Suspense fallback={null}>
      <MediaApprovalDialog request={mediaApproval} onResolve={resolveMediaApproval} />
    </Suspense>}
    {generatedImageReview && <Suspense fallback={null}>
      <GeneratedImageDialog review={generatedImageReview} onDiscard={() => setGeneratedImageReview(null)} onApprove={() => void approveGeneratedImage()} />
    </Suspense>}
    <DialogPresence open={leaveConfirmOpen && !!selectedRoom}>
    {leaveConfirmOpen && selectedRoom && <Suspense fallback={null}>
      <LeaveRoomDialog roomName={selectedRoom.name || selectedRoom.id} error={leaveRoomError} leaving={leavingRoom} onCancel={() => setLeaveConfirmOpen(false)} onConfirm={() => void leaveSelectedRoom()} />
    </Suspense>}
    </DialogPresence>
    <DialogPresence open={!!redactTarget}>
    {redactTarget && <Suspense fallback={null}>
      <RedactDialog busy={busy} onCancel={() => setRedactTarget(null)} onConfirm={() => void redactMessage()} />
    </Suspense>}
    </DialogPresence>
    <DialogPresence open={quickSwitcherOpen}>
    {quickSwitcherOpen && <QuickSwitcherOverlay
      store={uiOverlayStore}
      rooms={rooms}
      inputRef={quickSwitcherInputRef}
      onSelect={(roomID) => { showRoom(roomID); setQuickSwitcherOpen(false) }}
      onClose={() => setQuickSwitcherOpen(false)}
    />}
    </DialogPresence>
    <DialogPresence open={!!profilePhotoPreview}>{profilePhotoPreview && <Suspense fallback={null}><ProfilePhotoViewer source={profilePhotoPreview.source} label={profilePhotoPreview.label} onClose={() => setProfilePhotoPreview(null)} /></Suspense>}</DialogPresence>
    {snapshot.verification && <Suspense fallback={null}><VerificationDialog key={snapshot.verification.transactionId} verification={snapshot.verification} /></Suspense>}
    <div className="drop-overlay" role="status"><div><Upload size={21} /><span>{selectedRoom ? t('dropOverlay.addFilesTo', { room: selectedRoom.name || selectedRoom.id }) : t('dropOverlay.selectRoomToUpload')}</span></div></div>
    </>
  )
})
