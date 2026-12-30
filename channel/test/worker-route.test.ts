/**
 * Which session answers: the quick Haiku session (Sage/Bella small talk) or the main one. Runs with `bun test`.
 */

import { describe, expect, test } from 'bun:test'
import { chooseTarget, pushRecent, recentBlock } from '../lib/worker-route.ts'

const plain = { text: 'Tell me a joke about cats', hasImage: false }

describe('choosing the session', () => {
  test('a short plain question goes to the quick session when it is running', () => {
    expect(chooseTarget(plain, true)).toBe('quick')
    expect(chooseTarget({ ...plain, head: 'bella', mode: 'General' }, true)).toBe('quick')
  })

  test('without a quick session everything goes to the main one', () => {
    expect(chooseTarget(plain, false)).toBe('main')
  })

  test('photos, photo answers, Atlas, expert modes and specialist topics stay with the main session', () => {
    expect(chooseTarget({ ...plain, hasImage: true }, true)).toBe('main')
    expect(chooseTarget({ ...plain, inReplyTo: 'abc' }, true)).toBe('main')
    expect(chooseTarget({ ...plain, head: 'atlas' }, true)).toBe('main')
    expect(chooseTarget({ ...plain, mode: 'Baking' }, true)).toBe('main')
    expect(chooseTarget({ ...plain, text: 'Why does my sourdough not rise?' }, true)).toBe('main')
    expect(chooseTarget({ ...plain, text: 'Council: should I buy it?' }, true)).toBe('main')
    expect(chooseTarget({ ...plain, text: 'word '.repeat(100) }, true)).toBe('main')
  })

  test('Google Docs and Drive requests go to the main session (the connectors are only there)', () => {
    expect(chooseTarget({ ...plain, text: 'Make me a Google Doc with my shopping ideas' }, true)).toBe('main')
    expect(chooseTarget({ ...plain, text: 'Save that in my Google Drive' }, true)).toBe('main')
    expect(chooseTarget({ ...plain, text: 'Put this in a document for me' }, true)).toBe('main')
    expect(chooseTarget({ ...plain, text: 'Who was the first doctor on the moon?' }, true)).toBe('quick')
  })

  test('photo edits go to the main session (photo_edit is only there)', () => {
    expect(chooseTarget({ ...plain, text: 'Enhance that last photo' }, true)).toBe('main')
    expect(chooseTarget({ ...plain, text: 'Crop it to the sign and sharpen it' }, true)).toBe('main')
    expect(chooseTarget({ ...plain, text: 'Blur the faces in it' }, true)).toBe('main')
  })

  test('code mode always goes to the main session', () => {
    expect(chooseTarget({ ...plain, text: 'new code project' }, true)).toBe('main')
    expect(chooseTarget({ ...plain, text: '[Code: Tip Calc] make it blue' }, true)).toBe('main')
    expect(chooseTarget({ ...plain, text: '[Code] New project: Dice' }, true)).toBe('main')
    expect(chooseTarget({ ...plain, text: 'open my tip calc project' }, true)).toBe('main')
    expect(chooseTarget(plain, true)).toBe('quick')
    expect(chooseTarget({ ...plain, text: "What's a good app for budgeting?" }, true)).toBe('quick')
    expect(chooseTarget({ ...plain, text: 'What is on the TV program tonight?' }, true)).toBe('quick')
  })
})

describe('recent conversation for a session switch', () => {
  test('keeps the last six lines, shortened', () => {
    const lines = Array.from({ length: 8 }, (_, i) => `line ${i}`).reduce(pushRecent, [] as string[])
    expect(lines).toEqual(['line 2', 'line 3', 'line 4', 'line 5', 'line 6', 'line 7'])
    expect(pushRecent([], 'x'.repeat(300))[0]).toHaveLength(201)
  })

  test('the block is empty without lines', () => {
    expect(recentBlock([])).toBe('')
    expect(recentBlock(['User: hi', 'Balaur: hello'])).toBe('[Recent conversation, for context: User: hi / Balaur: hello]\n')
  })
})
