import { afterEach, describe, expect, it } from 'vitest'
import { type Room } from '../bindings/mychat/desktop/models.js'
import { i18n } from './i18n'
import { needsReplyBadgeCount, notificationSoundEnabled, notificationText } from './notifications'
import { type MatrixNotification, type PreferenceValues } from './appTypes'

const roomWith = (overrides: Partial<Room>) => ({ id: '!room:example.org', unread: 0, muted: false, ...overrides }) as Room

const alert: MatrixNotification = {
  roomId: '!room:example.org',
  room: 'Test room',
  sender: 'Alice',
  body: 'Secret message',
  mention: false,
  category: 'direct',
}

afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('needsReplyBadgeCount', () => {
  const archivedKey = (roomID: string, accountID = '') => `room.archived.${accountID || 'primary'}.${roomID}`
  const needsReplyRoom = (overrides: Partial<Room>) => roomWith({ direct: true, unanswered: true, needsReply: true, accountId: 'primary', ...overrides })

  it('counts chats in Needs reply rather than unread messages', () => {
    const rooms = [
      needsReplyRoom({ id: '!a', unread: 3 }),
      needsReplyRoom({ id: '!b', unread: 1 }),
      roomWith({ id: '!unread-only', direct: true, unread: 9 }),
      roomWith({ id: '!answered', direct: true, unanswered: true, needsReply: false, unread: 5 }),
      needsReplyRoom({ id: '!group', direct: false, unread: 4 }),
    ]
    expect(needsReplyBadgeCount(rooms, {}, archivedKey)).toBe(2)
  })

  it('skips archived chats', () => {
    const rooms = [needsReplyRoom({ id: '!open' }), needsReplyRoom({ id: '!archived' })]
    expect(needsReplyBadgeCount(rooms, { [archivedKey('!archived', 'primary')]: true }, archivedKey)).toBe(1)
  })

  it('returns zero when the badge preference is disabled', () => {
    const rooms = [needsReplyRoom({ id: '!open' })]
    expect(needsReplyBadgeCount(rooms, { 'notifications.badge': false }, archivedKey)).toBe(0)
  })
})

describe('notificationSoundEnabled', () => {
  it.each([
    ['the sound toggle is off', { 'notifications.sound': false }],
    ['the volume is zero', { 'notifications.sound': true, 'notifications.volume': 0 }],
    ['the category tone is Silent', { 'notifications.sound': true, 'notifications.sound_direct': 'Silent' }],
  ])('is false when %s', (_, preferences) => {
    expect(notificationSoundEnabled(preferences, 'direct')).toBe(false)
  })

  it('is true when sound is on with a playable tone', () => {
    expect(notificationSoundEnabled({ 'notifications.sound': true }, 'direct')).toBe(true)
  })
})

describe('notificationText localization', () => {
  it('localizes the sender-only body in Italian', async () => {
    await i18n.changeLanguage('it')
    const preferences: PreferenceValues = { 'notifications.privacy': 'Sender only' }
    expect(notificationText(preferences, alert, 'Test room')).toEqual({
      title: 'Alice',
      subtitle: '',
      body: 'Nuovo messaggio',
    })
  })

  it('localizes the hidden-content title and body in Italian', async () => {
    await i18n.changeLanguage('it')
    const preferences: PreferenceValues = { 'notifications.privacy': 'Hidden content' }
    expect(notificationText(preferences, alert, 'Test room')).toEqual({
      title: 'Matrix',
      subtitle: '',
      body: 'Nuova attività',
    })
  })
})
