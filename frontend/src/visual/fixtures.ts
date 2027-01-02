import type { Device, Invite, LocalAIChatMessage, LocalAIChatSummary, Member, Message, Room, TutorAnalysis } from '../../bindings/mychat/desktop/models.js'

export const NOW = new Date(2026, 9, 31, 16, 40).getTime()

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
export const ME = '@me:example.org'
const NORA = '@nora:example.org'
const PRIYA = '@priya:example.org'
const TOMAS = '@tomas:example.org'

function room(fields: Partial<Room> & { id: string; name: string }): Room {
  return {
    topic: '', avatar: '', preview: '', lastSeen: 0, direct: false, pinned: false, favorite: false, muted: false, unread: 0, markedUnread: false,
    mentions: 0, unanswered: false, needsReply: false, lastEventId: '', lastEventSender: '', lastEventAt: NOW, lastEventSeenAt: 0, bridge: '', accountId: 'primary', ...fields,
  }
}

export const rooms: Room[] = [
  room({ id: '!nora:example.org', name: 'Nora Bennett', topic: 'Coffee, markets, and weekend plans', avatar: 'mxc://example.org/nora', direct: true, pinned: true, preview: 'See you there.', lastEventId: '$own-last', lastEventSender: ME, lastEventSeenAt: NOW - MINUTE, lastEventAt: NOW - 2 * MINUTE }),
  room({ id: '!studio:example.org', name: 'Studio planning', topic: 'Weekly plan, reviews, and releases', favorite: true, unread: 8, mentions: 1, preview: 'Priya: can you confirm the slot for Thursday?', lastEventSender: PRIYA, lastEventAt: NOW - 6 * MINUTE }),
  room({ id: '!design:example.org', name: 'Design review and accessibility working group', unread: 124, preview: 'The updated conversation layout is ready to review.', lastEventSender: TOMAS, lastEventAt: NOW - 14 * MINUTE }),
  room({ id: '!family:example.org', name: 'Family', avatar: 'mxc://example.org/family', markedUnread: true, bridge: 'WhatsApp', preview: 'Dinner on Sunday?', lastEventSender: '@mum:example.org', lastEventAt: NOW - 45 * MINUTE }),
  room({ id: '!alerts:example.org', name: 'Build alerts', muted: true, unread: 3, preview: 'Nightly build finished in 12 minutes.', lastEventSender: '@bot:example.org', lastEventAt: NOW - 3 * 60 * MINUTE }),
  room({ id: '!sam:example.org', name: 'Sam Ortiz', avatar: 'mxc://example.org/sam', direct: true, bridge: 'Signal', preview: 'I sent the invoice again, the first one bounced.', lastEventSender: ME, lastEventAt: NOW - 5 * 60 * MINUTE }),
  room({ id: '!lena:example.org', name: 'Lena Fischer', direct: true, unanswered: true, needsReply: true, preview: 'Which day works best for you next week?', lastEventSender: '@lena:example.org', lastEventAt: NOW - DAY }),
  room({ id: '!book:example.org', name: 'Book club', preview: 'Next month: The Left Hand of Darkness', lastEventSender: '@ida:example.org', lastEventAt: NOW - 2 * DAY }),
  room({ id: '!climb:example.org', name: 'Climbing Tuesdays', preview: 'Hall opens at 18:00', lastEventSender: '@jon:example.org', lastEventAt: NOW - 3 * DAY }),
  room({ id: '!empty:example.org', name: 'Quiet room', topic: 'Nothing here yet', lastEventAt: NOW - 9 * DAY }),
]

export const invites: Invite[] = [
  { roomId: '!garden:example.org', name: 'Community garden', topic: '', avatar: '', inviter: '@ida:example.org', inviterName: 'Ida Holm', direct: false, invitedAt: NOW - 20 * MINUTE },
]

export const members: Member[] = [
  { id: ME, displayName: 'Me' },
  { id: NORA, displayName: 'Nora Bennett', avatar: 'mxc://example.org/nora' },
  { id: PRIYA, displayName: 'Priya Raman' },
  { id: TOMAS, displayName: 'Tomás Rivera' },
]

let cursor = 0
function message(fields: Partial<Message> & { id: string }): Message {
  cursor += 1
  return {
    transactionId: '', sender: NORA, senderName: 'Nora Bennett', avatar: 'mxc://example.org/nora', body: '', formattedBody: '', replyToEventId: '', replyToSender: '', replyToPreview: '',
    threadRootId: '', timestamp: NOW, seenAt: 0, timelineCursor: cursor, sending: false, sendError: '', own: false, reactions: {}, reacted: {}, mediaUri: '', mediaType: '', mediaMime: '',
    mediaSize: 0, mediaWidth: 0, mediaHeight: 0, mediaDurationMs: 0, encrypted: false, decryptionError: '', edited: false, editHistory: [], redacted: false, ...fields,
  }
}

const own = { sender: ME, senderName: 'Me', avatar: '', own: true }
const priya = { sender: PRIYA, senderName: 'Priya Raman', avatar: '' }
const tomas = { sender: TOMAS, senderName: 'Tomás Rivera', avatar: '' }

const directMessages: Message[] = [
  message({ id: '$old', body: 'Did the train make it on time?', timestamp: NOW - DAY - 40 * MINUTE }),
  message({ id: '$old-own', ...own, body: 'Two minutes early, for once.', timestamp: NOW - DAY - 38 * MINUTE }),
  message({ id: '$lovely', body: 'Found a lovely place for Saturday.', timestamp: NOW - 52 * MINUTE }),
  message({ id: '$tables', body: 'Small tables, good coffee, and a terrace by the water.', timestamp: NOW - 51 * MINUTE, reactions: { '❤️': 1, '☕': 2 }, reacted: { '☕': true } }),
  message({ id: '$photo', body: 'terrace.jpg', timestamp: NOW - 50 * MINUTE, mediaUri: 'mxc://example.org/terrace', mediaType: 'm.image', mediaMime: 'image/jpeg', mediaSize: 482_000, mediaWidth: 960, mediaHeight: 640 }),
  message({ id: '$perfect', ...own, body: 'That sounds perfect.', timestamp: NOW - 30 * MINUTE }),
  message({ id: '$market', ...own, body: 'Shall we go after the market? I want to pick up bread and some flowers first, so maybe closer to eleven.', timestamp: NOW - 29 * MINUTE, edited: true }),
  message({ id: '$eleven', body: 'Yes! I can be there around 11. The address is on https://example.org/terrace', timestamp: NOW - 12 * MINUTE }),
  message({ id: '$voice', body: 'voice-note.ogg', timestamp: NOW - 11 * MINUTE, mediaUri: 'mxc://example.org/voice', mediaType: 'm.audio', mediaMime: 'audio/ogg', mediaSize: 64_000, mediaDurationMs: 14_000 }),
  message({ id: '$own-last', ...own, body: 'See you there.', timestamp: NOW - 2 * MINUTE, seenAt: NOW - MINUTE, replyToEventId: '$eleven', replyToSender: 'Nora Bennett', replyToPreview: 'Yes! I can be there around 11.' }),
]

const threadRoot = message({ id: '$thread-root', ...priya, body: 'Can we move the release review to Thursday morning?', timestamp: NOW - 95 * MINUTE })
export const threadMessages: Message[] = [
  threadRoot,
  message({ id: '$thread-1', ...tomas, body: 'Thursday works. I need the notes by Wednesday evening though.', timestamp: NOW - 90 * MINUTE, threadRootId: '$thread-root' }),
  message({ id: '$thread-2', ...own, body: 'I can send them on Tuesday.', timestamp: NOW - 88 * MINUTE, threadRootId: '$thread-root', reactions: { '👍': 2 }, reacted: {} }),
  message({ id: '$thread-3', ...priya, body: 'Great, booking 9:30.', timestamp: NOW - 80 * MINUTE, threadRootId: '$thread-root' }),
]

const groupMessages: Message[] = [
  ...threadMessages,
  message({ id: '$checklist', ...tomas, body: 'Here is what is left before we ship:\n\n- **Minimum window** size\n- Long room names\n- `prefers-reduced-motion`\n\n1. Test\n2. Tag\n3. Announce', timestamp: NOW - 60 * MINUTE }),
  message({ id: '$code', ...tomas, body: '```ts\nexport function rowHeight(zoom: number) {\n  return Math.round((52 * zoom) / 100) // includes the gap\n}\n```', timestamp: NOW - 59 * MINUTE }),
  message({ id: '$quote', ...priya, body: '> Long room names\n\nThese still wrap on the small window. See https://example.org/terrace for the screenshots.', timestamp: NOW - 40 * MINUTE }),
  message({ id: '$file', ...priya, body: 'release-notes.pdf', timestamp: NOW - 39 * MINUTE, mediaUri: 'mxc://example.org/notes', mediaType: 'm.file', mediaMime: 'application/pdf', mediaSize: 1_240_000 }),
  message({ id: '$group-own', ...own, body: 'I will take the long names. The rest looks good to me.', timestamp: NOW - 25 * MINUTE }),
  message({ id: '$failed', ...own, body: 'Adding the notes now.', timestamp: NOW - 24 * MINUTE, sendError: 'The homeserver did not answer.' }),
  message({ id: '$slot', ...priya, body: 'Can you confirm the slot for Thursday?', timestamp: NOW - 6 * MINUTE, replyToEventId: '$group-own', replyToSender: 'Me', replyToPreview: 'I will take the long names. The rest looks good to me.' }),
  message({ id: '$video', ...tomas, body: 'walkthrough.mp4', timestamp: NOW - 5 * MINUTE, mediaUri: 'mxc://example.org/walkthrough', mediaType: 'm.video', mediaMime: 'video/mp4', mediaSize: 8_400_000, mediaWidth: 1280, mediaHeight: 720, mediaDurationMs: 42_000 }),
]

const lenaMessages: Message[] = [
  message({ id: '$lena', sender: '@lena:example.org', senderName: 'Lena Fischer', avatar: '', body: 'Which day works best for you next week?', timestamp: NOW - DAY }),
]

export function historyFor(roomID: string): Message[] {
  if (roomID === '!nora:example.org') return directMessages
  if (roomID === '!studio:example.org') return groupMessages
  if (roomID === '!lena:example.org') return lenaMessages
  return []
}

export const searchResults = [
  { roomID: '!nora:example.org', message: directMessages[6] },
  { roomID: '!studio:example.org', message: groupMessages[6] },
]

export const localChats: LocalAIChatSummary[] = [
  { id: 'chat-word', title: 'Origin of the word "merak"', agentId: '', folderId: '', kind: 'chat', preview: 'It comes from Arabic and reached Turkish through Persian.', unanswered: false, updatedAt: NOW - 10 * MINUTE },
  { id: 'chat-summary', title: 'Studio planning summary', agentId: '', folderId: '', kind: 'summary', preview: 'Three open decisions and two owners.', unanswered: false, updatedAt: NOW - 3 * 60 * MINUTE },
  { id: 'chat-agent', title: 'Release notes helper', agentId: 'writer', folderId: '', kind: 'chat', preview: 'Here is a shorter version.', unanswered: false, updatedAt: NOW - 2 * DAY },
]

export const localChatMessages: LocalAIChatMessage[] = [
  { seq: 1, role: 'user', content: 'Where does the word "merak" come from, and how is it used today?', status: 'complete', createdAt: NOW - 12 * MINUTE, attachments: [] },
  { seq: 2, role: 'assistant', content: 'It comes from **Arabic** *maraqq* and reached Turkish through Persian.\n\n- In Turkish it means *curiosity* or *worry*.\n- In Serbian it means the joy you take in small things.\n\n```text\nMerak ettim. = I was curious.\n```', status: 'complete', createdAt: NOW - 11 * MINUTE, attachments: [] },
  { seq: 3, role: 'user', content: 'Give me one more example.', status: 'complete', createdAt: NOW - 10 * MINUTE, attachments: [] },
  { seq: 4, role: 'assistant', content: '*Merak etme* means "do not worry".', status: 'complete', createdAt: NOW - 10 * MINUTE, attachments: [] },
]

export const tutorAnalysis: TutorAnalysis = {
  detected_language: 'it',
  corrected_text: 'Merhaba, nasılsın? Umarım bugün iyisindir.',
  translation: 'Hello, how are you? I hope you are well today.',
  grammar_notes: ['"Umarım" introduces a hope, so the verb takes the "-dir" ending.'],
  vocabulary: [{ term: 'umarım', meaning: 'I hope', example: 'Umarım yakında görüşürüz.' }],
  text_to_insert: '',
}

export const devices: Device[] = [
  { id: 'PINGERMAC', displayName: 'Pinger on macOS', lastSeenIp: '192.0.2.10', lastSeenAt: NOW - MINUTE, current: true, verified: true, blocked: false },
  { id: 'PHONE', displayName: 'Element on iPhone', lastSeenIp: '192.0.2.24', lastSeenAt: NOW - 3 * 60 * MINUTE, current: false, verified: true, blocked: false },
  { id: 'OLDWEB', displayName: 'Element Web', lastSeenIp: '198.51.100.7', lastSeenAt: NOW - 40 * DAY, current: false, verified: false, blocked: false },
]
