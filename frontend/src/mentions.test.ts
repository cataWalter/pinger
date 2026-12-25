import { describe, expect, it } from 'vitest'
import type { Member } from '../bindings/mychat/desktop/models.js'
import {
  ROOM_MENTION_ID,
  adjustMentionBindings,
  extractMentionBindingsFromMessage,
  filterMentionSuggestions,
  insertMention,
  mentionQueryAt,
  mentionTokenForMember,
  prepareMentionSend,
} from './mentions'

const members: Member[] = [
  { id: '@me:example.org', displayName: 'Me', avatar: '' },
  { id: '@alice:example.org', displayName: 'Alice Smith', avatar: 'mxc://example.org/alice' },
  { id: '@bob:example.org', displayName: 'Bob', avatar: '' },
  { id: '@carol:matrix.example.org', displayName: 'Carol', avatar: '' },
  { id: '@alex1:example.org', displayName: 'Alex', avatar: '' },
  { id: '@alex2:other.org', displayName: 'Alex', avatar: '' },
  { id: '@rawid:example.org', displayName: '@rawid:example.org', avatar: '' },
  { id: '@special:example.org', displayName: 'Alice [Admin] (Work) _Dev_', avatar: '' },
]

describe('mentionQueryAt', () => {
  it('triggers at start, after whitespace, and after opening punctuation', () => {
    expect(mentionQueryAt('@ali', 4)).toEqual({ start: 0, end: 4, query: 'ali' })
    expect(mentionQueryAt('Hey @ali', 8)).toEqual({ start: 4, end: 8, query: 'ali' })
    expect(mentionQueryAt('See (@ali', 9)).toEqual({ start: 5, end: 9, query: 'ali' })
    expect(mentionQueryAt('Quote "@Bob', 11)).toEqual({ start: 7, end: 11, query: 'Bob' })
    expect(mentionQueryAt('Hi @Alice Sm', 12)).toEqual({ start: 3, end: 12, query: 'Alice Sm' })
  })

  it('ignores emails, double @, leading space, and newlines', () => {
    expect(mentionQueryAt('user@example.org', 16)).toBeNull()
    expect(mentionQueryAt('@@alice', 7)).toBeNull()
    expect(mentionQueryAt('@ alice', 7)).toBeNull()
    expect(mentionQueryAt('@alice\nbob', 10)).toBeNull()
  })
})

describe('filterMentionSuggestions', () => {
  it('ranks display and localpart matches without matching homeserver domain noise', () => {
    // Query "ex" should NOT match everyone on example.org; only Alex (display/localpart) matches.
    const exResults = filterMentionSuggestions(members, 'ex', { currentUserID: '@me:example.org' })
    expect(exResults.map((s) => s.id)).toEqual(['@alex1:example.org', '@alex2:other.org'])

    // Explicit domain query with ":" matches full MXIDs.
    const serverResults = filterMentionSuggestions(members, ':other.org', { currentUserID: '@me:example.org' })
    expect(serverResults.map((s) => s.id)).toEqual(['@alex2:other.org'])
  })

  it('demotes the current user and avoids duplicate @@ or duplicate subtitles', () => {
    const emptyQuery = filterMentionSuggestions(members, '', { currentUserID: '@me:example.org' })
    expect(emptyQuery[emptyQuery.length - 1]?.id).toBe('@me:example.org')

    const raw = filterMentionSuggestions(members, 'rawid', { currentUserID: '@me:example.org' })
    expect(raw).toHaveLength(1)
    expect(raw[0].token).toBe('@rawid:example.org')
    expect(raw[0].subtitle).toBe('')
    expect(mentionTokenForMember({ id: '@x:example.org', displayName: '@handle' })).toBe('@handle')
  })

  it('includes @room only when allowRoomMention is enabled', () => {
    const groupResults = filterMentionSuggestions(members, 'roo', { allowRoomMention: true, roomMentionSubtitle: 'Notify everyone' })
    expect(groupResults.some((s) => s.id === ROOM_MENTION_ID && s.isRoom)).toBe(true)

    const dmResults = filterMentionSuggestions(members, 'roo', { allowRoomMention: false })
    expect(dmResults.some((s) => s.id === ROOM_MENTION_ID)).toBe(false)
  })
})

describe('insertMention and adjustMentionBindings', () => {
  it('tracks duplicate display names independently and adjusts spans across edits', () => {
    const first = insertMention('Hi @al', 3, 6, { id: '@alex1:example.org', token: '@Alex' }, [])
    expect(first.text).toBe('Hi @Alex ')
    expect(first.caret).toBe(9)

    const withSecondTrigger = `${first.text}and @al`
    const second = insertMention(
      withSecondTrigger,
      withSecondTrigger.length - 3,
      withSecondTrigger.length,
      { id: '@alex2:other.org', token: '@Alex' },
      first.bindings,
    )
    expect(second.text).toBe('Hi @Alex and @Alex ')
    expect(second.bindings).toEqual([
      { start: 3, end: 8, token: '@Alex', userID: '@alex1:example.org' },
      { start: 13, end: 18, token: '@Alex', userID: '@alex2:other.org' },
    ])

    // Typing before the mentions shifts both spans.
    const prefixedText = `Well, ${second.text}`
    const shifted = adjustMentionBindings(second.text, prefixedText, second.bindings)
    expect(shifted).toEqual([
      { start: 9, end: 14, token: '@Alex', userID: '@alex1:example.org' },
      { start: 19, end: 24, token: '@Alex', userID: '@alex2:other.org' },
    ])

    // Deleting a character inside the first mention drops only the first binding.
    const damagedText = 'Hi @Ale and @Alex '
    const afterDamage = adjustMentionBindings(second.text, damagedText, second.bindings)
    expect(afterDamage).toEqual([
      { start: 12, end: 17, token: '@Alex', userID: '@alex2:other.org' },
    ])

    // Wrapping a mention in bold markdown preserves the binding.
    const bolded = adjustMentionBindings('Hi @Alice ', 'Hi **@Alice** ', [{ start: 3, end: 9, token: '@Alice', userID: '@alice:example.org' }])
    expect(bolded).toEqual([{ start: 5, end: 11, token: '@Alice', userID: '@alice:example.org' }])
  })
})

describe('prepareMentionSend', () => {
  it('formats markdown pills, escapes special display names, and builds optimistic formattedBody', () => {
    const special = members.find((m) => m.id === '@special:example.org')!
    const token = mentionTokenForMember(special)
    const text = `Hey ${token} check this`
    const prepared = prepareMentionSend(text, [{ start: 4, end: 4 + token.length, token, userID: special.id }], { members })

    expect(prepared.bodyText).toBe(text)
    expect(prepared.wireText).toBe('Hey [@Alice \\[Admin\\] \\(Work\\) \\_Dev\\_](https://matrix.to/#/@special:example.org) check this')
    expect(prepared.mentionUserIDs).toEqual(['@special:example.org'])
    expect(prepared.formattedBody).toBe('Hey <a href="https://matrix.to/#/@special:example.org">@Alice [Admin] (Work) _Dev_</a> check this')
  })

  it('resolves manually typed MXIDs and @room while skipping code, links, emails, and raw commands', () => {
    const text = 'Ping @bob:example.org and @room but not `@carol:matrix.example.org`, ```\n@alice:example.org\n```, [Bob](https://matrix.to/#/@bob:example.org), or bob@example.org'
    const prepared = prepareMentionSend(text, [], { members, allowRoomMention: true })
    expect(prepared.mentionUserIDs).toEqual(['@bob:example.org', ROOM_MENTION_ID])
    expect(prepared.wireText).toContain('[@bob:example.org](https://matrix.to/#/@bob:example.org)')
    expect(prepared.wireText).toContain('`@carol:matrix.example.org`')
    expect(prepared.wireText).toContain('```\n@alice:example.org\n```')
    expect(prepared.formattedBody).toBe('')

    // Direct rooms ignore @room even if passed as a binding.
    const dmPrepared = prepareMentionSend('Hello @room', [{ start: 6, end: 11, token: '@room', userID: ROOM_MENTION_ID }], { members, allowRoomMention: false })
    expect(dmPrepared.mentionUserIDs).toEqual([])
    expect(dmPrepared.wireText).toBe('Hello @room')

    // Raw commands bypass linkification.
    const rawPrepared = prepareMentionSend('/plain Hey @Alice', [{ start: 11, end: 17, token: '@Alice', userID: '@alice:example.org' }], { members })
    expect(rawPrepared.wireText).toBe('/plain Hey @Alice')
    expect(rawPrepared.mentionUserIDs).toEqual([])
  })
})

describe('extractMentionBindingsFromMessage', () => {
  it('extracts user mentions from formattedBody while ignoring mx-reply fallback links', () => {
    const body = 'Hey @Alice Smith and @Bob check with @room'
    const formattedBody = '<mx-reply><blockquote><a href="https://matrix.to/#/@carol:example.org">Carol</a>: old</blockquote></mx-reply>Hey <a href="https://matrix.to/#/@alice:example.org">@Alice Smith</a> and <a href="matrix:u/bob:example.org">@Bob</a> check with @room'
    const bindings = extractMentionBindingsFromMessage(body, formattedBody)
    expect(bindings).toEqual([
      { start: 4, end: 16, token: '@Alice Smith', userID: '@alice:example.org' },
      { start: 21, end: 25, token: '@Bob', userID: '@bob:example.org' },
      { start: 37, end: 42, token: '@room', userID: ROOM_MENTION_ID },
    ])
  })
})
