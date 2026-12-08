import { afterEach, describe, expect, it } from 'vitest'
import { type Room } from '../bindings/mychat/desktop/models.js'
import { i18n } from './i18n'
import { notificationSoundEnabled, notificationText, unreadBadgeCount } from './notifications'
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

describe('unreadBadgeCount', () => {
  it('sums unread messages across rooms', () => {
    const rooms = [roomWith({ id: '!a', unread: 3 }), roomWith({ id: '!b', unread: 4 })]
    expect(unreadBadgeCount(rooms, {})).toBe(7)
  })

  it('skips rooms muted on the room or by a local mute preference', () => {
    const rooms = [
      roomWith({ id: '!server-muted', unread: 5, muted: true }),
      roomWith({ id: '!local-muted', unread: 6 }),
      roomWith({ id: '!open', unread: 2 }),
    ]
    expect(unreadBadgeCount(rooms, { 'room.muted.!local-muted': true })).toBe(2)
  })

  it('returns zero when the badge preference is disabled', () => {
    const rooms = [roomWith({ unread: 9 })]
    expect(unreadBadgeCount(rooms, { 'notifications.badge': false })).toBe(0)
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
