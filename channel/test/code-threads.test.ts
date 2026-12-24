/**
 * Code conversations: the thread store – append, read, answers, condensing into archives, the changelog.
 */

import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, writeFileSync, appendFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  appendChangelog, appendEntry, cleanKinds, compactThread, readArchive, readThread, threadDir,
} from '../lib/code-threads.ts'
import { ARCHIVE_NAME } from '../lib/patterns.ts'

const fresh = (): string => mkdtempSync(join(tmpdir(), 'thread-'))
const NOW = new Date('2026-12-14T10:00:00.000Z')
const later = (minutes: number): Date => new Date(NOW.getTime() + minutes * 60_000)

describe('appending and reading', () => {
  test('entries come back in order with id and time', () => {
    const dir = fresh()
    appendEntry(dir, { author: 'you', kind: 'request', text: 'Make the buttons bigger' }, NOW)
    appendEntry(dir, { author: 'claude', kind: 'plan', text: 'Resizing buttons.', head: 'bella' }, later(1))
    appendEntry(dir, { author: 'claude', kind: 'done', text: 'Buttons are 30% bigger.' }, later(2))
    const entries = readThread(dir)
    expect(entries.map(e => e.kind)).toEqual(['request', 'plan', 'done'])
    expect(entries[1]?.head).toBe('bella')
    expect(entries[0]?.at).toBe(NOW.toISOString())
    expect(entries[0]?.id).toMatch(/^c-[0-9a-z]+-[0-9a-f]{4}$/)
    expect(readThread(dir, 1, 2).map(e => e.kind)).toEqual(['plan'])
  })

  test('a broken line is skipped and a missing thread is empty', () => {
    const dir = fresh()
    expect(readThread(dir)).toEqual([])
    appendEntry(dir, { author: 'you', kind: 'request', text: 'a' }, NOW)
    appendFileSync(join(dir, 'thread.jsonl'), '{not json\n')
    appendEntry(dir, { author: 'claude', kind: 'done', text: 'b' }, NOW)
    expect(readThread(dir).map(e => e.text)).toEqual(['a', 'b'])
  })

  test('an answer marks its question answered', () => {
    const dir = fresh()
    const question = appendEntry(dir, { author: 'claude', kind: 'needs_you', text: 'Keep the old colours?' }, NOW)
    appendEntry(dir, { author: 'you', kind: 'answer', text: 'yes', replyTo: question.id }, later(1))
    expect(readThread(dir)[0]?.answered).toBe(true)
  })

  test('kinds are allowlisted', () => {
    expect(cleanKinds(['done', 'nope', 'plan'])).toEqual(['done', 'plan'])
    expect(cleanKinds('x')).toBeNull()
  })

  test('each project has its own folder under the state folder', () => {
    expect(threadDir('/state', 'Tip Calc')).toBe(join('/state', 'code-threads', 'Tip Calc'))
  })
})

describe('condensing', () => {
  function thirty(dir: string): string {
    const ids = Array.from({ length: 30 }, (_, i) => appendEntry(dir, i === 2
      ? { author: 'claude', kind: 'needs_you', text: 'Which colour?', options: ['Red', 'Blue'] }
      : { author: 'claude', kind: 'progress', text: `step ${i}` }, later(i)).id)
    return ids[2] ?? ''
  }

  test('older entries move into an archive; the last ones and open questions stay', () => {
    const dir = fresh()
    const questionId = thirty(dir)
    const result = compactThread(dir, 'Built the tip calc; colour still open.', 20, later(60))
    expect(result.count).toBe(9)
    expect(result.archive).toMatch(ARCHIVE_NAME)
    const live = readThread(dir)
    expect(live).toHaveLength(22)
    expect(live[0]).toMatchObject({ kind: 'summary', author: 'claude', archive: result.archive, count: 9, text: 'Built the tip calc; colour still open.' })
    expect(live[1]?.id).toBe(questionId)
    expect(live[2]?.text).toBe('step 10')
    expect(readArchive(dir, result.archive).map(e => e.text)).toEqual(['step 0', 'step 1', ...Array.from({ length: 7 }, (_, i) => `step ${i + 3}`)])
  })

  test('nothing more to condense right after', () => {
    const dir = fresh()
    thirty(dir)
    compactThread(dir, 'S', 20, later(60))
    expect(() => compactThread(dir, 'S', 20, later(61))).toThrow(/Nothing to condense/)
  })

  test('a failed archive write leaves the thread exactly as it was', () => {
    const dir = fresh()
    thirty(dir)
    const before = readFileSync(join(dir, 'thread.jsonl'), 'utf8')
    expect(() => compactThread(dir, 'S', 20, later(60), () => { throw new Error('disk full') })).toThrow()
    expect(readFileSync(join(dir, 'thread.jsonl'), 'utf8')).toBe(before)
  })

  test('archive names are allowlisted', () => {
    const dir = fresh()
    writeFileSync(join(dir, 'thread.jsonl'), '')
    expect(() => readArchive(dir, '../thread.jsonl')).toThrow()
    expect(() => readArchive(dir, 'archive-1.jsonl.gz')).toThrow()
  })
})

describe('changelog', () => {
  test('each Done is added under a dated heading', () => {
    const dir = fresh()
    appendChangelog(dir, 'Buttons are bigger.', NOW)
    appendChangelog(dir, 'Added dark mode.', later(5))
    const text = readFileSync(join(dir, 'CHANGELOG.md'), 'utf8')
    expect(text.startsWith('# Changelog')).toBe(true)
    expect(text.match(/## 2026-12-14 10:0\d/g)).toHaveLength(2)
    expect(text).toContain('Added dark mode.')
  })
})
