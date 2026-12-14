import { describe, expect, test } from 'bun:test'
import { threadForPhone } from '../lib/code-conversation.ts'
import type { ThreadEntry } from '../lib/code-threads.ts'

const entry = (id: string, kind: ThreadEntry['kind'], answered?: boolean): ThreadEntry =>
  ({ id, at: '2026-12-14T10:00:00.000Z', author: kind === 'request' ? 'you' : 'claude', kind, text: id, answered })

describe('threadForPhone', () => {
  test('a long thread keeps its summary and open questions besides the latest entries', () => {
    const thread = [
      entry('s', 'summary'), entry('q', 'needs_you'), entry('old', 'needs_you', true),
      ...['a', 'b', 'c', 'd'].map(id => entry(id, 'progress')),
    ]
    expect(threadForPhone(thread, 2).map(e => e.id)).toEqual(['s', 'q', 'c', 'd'])
  })

  test('a short thread is sent whole', () => {
    const thread = [entry('a', 'plan'), entry('b', 'done')]
    expect(threadForPhone(thread, 5).map(e => e.id)).toEqual(['a', 'b'])
  })
})
