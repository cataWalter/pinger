import { fireEvent, screen, within } from '@testing-library/react'
import { vi } from 'vitest'
import type { Message, Room, Snapshot } from '../bindings/mychat/desktop/models.js'

export const harness = {
  eventHandlers: new Map<string, (event: { data: unknown }) => void>(),
  markdownRenderCount: 0,
  service: {
    Snapshot: vi.fn(),
    Login: vi.fn(),
    Verify: vi.fn(),
    OpenExternalURL: vi.fn(),
    Logout: vi.fn(),
    History: vi.fn(),
    SearchMessages: vi.fn(),
    RoomMembers: vi.fn(),
    SetActiveRoom: vi.fn(),
    UpdateVisibleRange: vi.fn(),
    SetRoomUnanswered: vi.fn(),
    SetTyping: vi.fn(),
    MarkRead: vi.fn(),
    MarkUnread: vi.fn(),
    SetBooleanPreference: vi.fn(),
    SetStringPreference: vi.fn(),
    SetStringPreferences: vi.fn(),
    NativeNotificationsSupported: vi.fn(),
    NotificationPermission: vi.fn(),
    RequestNotificationPermission: vi.fn(),
    OpenNotificationSettings: vi.fn(),
    SetNeedsReplyBadge: vi.fn(() => Promise.resolve()),
    SendNotification: vi.fn(),
    SendMessage: vi.fn(),
    SendReply: vi.fn(),
    SendReplyWithMentions: vi.fn(),
    EditMessage: vi.fn(),
    EditMessageWithMentions: vi.fn(),
    SendMessageWithMentions: vi.fn(),
    ForwardMedia: vi.fn(),
    SaveMedia: vi.fn(),
    RevealFile: vi.fn(),
    React: vi.fn(),
    RemoveReaction: vi.fn(),
    StartDirectChat: vi.fn(),
    AcceptInvite: vi.fn(),
    DeclineInvite: vi.fn(),
    InviteToRoom: vi.fn(),
    URLPreview: vi.fn(),
    ThreadMessages: vi.fn(),
    SendThreadReply: vi.fn(),
    SendThreadReplyWithMentions: vi.fn(),
    AIComplete: vi.fn(),
    AICancel: vi.fn(),
    AIGenerateReplyDraft: vi.fn(),
    AIDetectChatLanguage: vi.fn(),
    AISuggestReplies: vi.fn(),
    AIInferChatGoal: vi.fn(),
    AIInferDraftGoal: vi.fn(),
    AIImproveDraft: vi.fn(),
    GenerateRoomImage: vi.fn(),
    SendRoomImage: vi.fn(),
    AIFeatureDefaults: vi.fn(),
    LocalAIChat: vi.fn(),
    ListLocalAIChats: vi.fn(),
    LoadLocalAIChatMessages: vi.fn(),
    CreateLocalAIChat: vi.fn(),
    GenerateLocalAIChatTitle: vi.fn(),
    AppendLocalAIChatMessage: vi.fn(),
    TruncateLocalAIChat: vi.fn(),
    SetLocalAIChatAgent: vi.fn(),
    RenameLocalAIChat: vi.fn(),
    DeleteLocalAIChat: vi.fn(),
    ListLocalAIChatFolders: vi.fn(),
    CreateLocalAIChatFolder: vi.fn(),
    RenameLocalAIChatFolder: vi.fn(),
    DeleteLocalAIChatFolder: vi.fn(),
    ReorderLocalAIChatFolders: vi.fn(),
    SetLocalAIChatFolder: vi.fn(),
    ExportLocalAIChat: vi.fn(),
    ChooseDownloadFolder: vi.fn(),
    ExportRoomChat: vi.fn(),
    CancelChatExport: vi.fn(),
    AITranscribeMedia: vi.fn(),
    TestAIEndpoint: vi.fn(),
    StorageUsage: vi.fn(),
    MediaCacheUsage: vi.fn(),
    ExportProfileBackup: vi.fn(),
    PrepareProfileRestore: vi.fn(),
    CommitProfileRestore: vi.fn(),
    CancelProfileRestore: vi.fn(),
    PendingProfileWebStorage: vi.fn(),
    CompleteProfileWebStorageRestore: vi.fn(),
    AccountCleanupPending: vi.fn().mockResolvedValue(false),
    RetryAccountCleanup: vi.fn(),
    ClearMediaCache: vi.fn(),
    OptimizeDatabase: vi.fn(),
    RoomStorageUsage: vi.fn(),
    ClearCachedMedia: vi.fn(),
    ExportRecentMessagesForAllChats: vi.fn(),
    AppVersion: vi.fn(),
    AppBuildInfo: vi.fn(),
    CheckForUpdates: vi.fn(),
    Devices: vi.fn(),
    SetDeviceBlocked: vi.fn(),
    RevokeDevice: vi.fn(),
    StartSessionVerification: vi.fn(),
    AcceptSessionVerification: vi.fn(),
    ConfirmSessionVerification: vi.fn(),
    CancelSessionVerification: vi.fn(),
    SetMenuState: vi.fn(),
  },
  tutorService: {
    Analyze: vi.fn(),
  },
}

export const clipboardSetText = vi.fn()

export const room: Room = {
  id: '!room:example.org',
  name: 'Test room',
  topic: '',
  avatar: '',
  preview: '',
  lastSeen: 0,
  direct: true,
  pinned: false,
  favorite: false,
  muted: false,
  unread: 0,
  markedUnread: false,
  mentions: 0,
  unanswered: false,
  needsReply: false,
  lastEventId: '',
  lastEventSender: '',
  lastEventAt: 0,
  lastEventSeenAt: 0,
  accountId: 'primary',
  bridge: '',
}

export const secondRoom: Room = { ...room, id: '!second:example.org', name: 'Second room', unanswered: true, needsReply: true }

export function message(id: string, body: string, timestamp: number): Message {
  return {
    id,
    transactionId: '',
    sender: '@alice:example.org',
    senderName: 'Alice',
    avatar: '',
    body,
    formattedBody: '',
    replyToEventId: '',
    replyToSender: '',
    replyToPreview: '',
    threadRootId: '',
    timestamp,
    seenAt: 0,
    timelineCursor: timestamp,
    sending: false,
    sendError: '',
    own: false,
    reactions: {},
    reacted: {},
    mediaUri: '',
    mediaType: '',
    mediaMime: '',
    mediaSize: 0,
    mediaWidth: 0,
    mediaHeight: 0,
    mediaDurationMs: 0,
    encrypted: false,
    decryptionError: '',
    edited: false,
    editHistory: [],
    redacted: false,
  }
}

// Message actions live in a right-click menu now, so tests open it the same way
// a user would.
export function openMessageMenu(container: HTMLElement, eventID = '$latest') {
  const row = container.querySelector<HTMLElement>(`[data-event-id="${eventID}"]`)
  if (!row) throw new Error(`Missing timeline row for ${eventID}`)
  fireEvent.contextMenu(row, { clientX: 48, clientY: 48 })
}

export function menuCommand(label: string) {
  const direct = screen.queryByRole('button', { name: label })
  if (direct) return direct
  const roomCommands = ['Media gallery', 'Export chat', 'Add to Favorites', 'Remove from Favorites', 'Mute room', 'Unmute room']
  const aiCommands = [
    'Analyze draft with Language Tutor',
    'Suggest replies',
    'Improve draft with AI',
    'Continue conversation',
    'Generate image from draft',
    'Summarize with AI',
    'Clear message translations',
  ]
  const menuName = roomCommands.includes(label)
    ? 'Room actions'
    : aiCommands.includes(label) || label.startsWith('Translate messages received since your last message')
      ? 'AI tools'
      : null
  if (!menuName) return screen.getByRole('button', { name: label })
  if (!screen.queryByRole('menu', { name: menuName })) fireEvent.click(screen.getByRole('button', { name: menuName }))
  return within(screen.getByRole('menu', { name: menuName })).getByRole(/Favorites|Mute room|Unmute room/.test(label) ? 'menuitemcheckbox' : 'menuitem', { name: label })
}

export const suggestedReplyFixture = [
  { tone: 'Brief', text: 'Sounds good!', translation: 'Sounds good!' },
  { tone: 'Playful', text: 'Maybe later?', translation: 'Maybe later?' },
  { tone: 'Witty', text: 'Let me check and tell you.', translation: 'Let me check and tell you.' },
  { tone: 'Warm', text: 'Thanks, that means a lot.', translation: 'Thanks, that means a lot.' },
  { tone: 'Curious', text: 'What time works for you?', translation: 'What time works for you?' },
  { tone: 'Empathetic', text: 'That sounds tough. Want to talk?', translation: 'That sounds tough. Want to talk?' },
  { tone: 'Diplomatic', text: 'Let us see what works for everyone.', translation: 'Let us see what works for everyone.' },
  { tone: 'Assertive', text: 'Let us lock in a time today.', translation: 'Let us lock in a time today.' },
  { tone: 'Intriguing', text: 'I have an idea I want your take on.', translation: 'I have an idea I want your take on.' },
  { tone: 'Practical', text: 'Thursday at 6 works. Should I book it?', translation: 'Thursday at 6 works. Should I book it?' },
]

export const snapshot: Snapshot = {
  loggedIn: true,
  needsVerification: false,
  verification: null,
  syncReady: true,
  connectionState: 'connected',
  pendingEvents: 0,
  profile: {
    userId: '@me:example.org',
    displayName: 'Me',
    homeserver: 'https://example.org',
    deviceId: 'DEVICE',
    avatarUri: '',
    verified: true,
  },
  accountId: 'primary',
  rooms: [room],
  invites: [],
  slidingSyncListCounts: { main: 1 },
  preferences: {},
}

export function emitMatrixUpdate(update: Record<string, unknown>) {
  harness.eventHandlers.get('matrix:batch_update')?.({
    data: {
      new_messages: [],
      read_receipts: [],
      typing_updates: [],
      room_deltas: [{ update }],
    },
  })
}
