/**
 * Saved conversations: turns and meta on the PC, and the block that brings a Claude session up to date.
 */

import { describe, expect, test } from 'bun:test'
import { appendFileSync, mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  appendTurns, deleteConversation, isConversationId, listMetas, readMeta, readTurns, setTitle, type Turn,
} from '../lib/conversations.ts'

const fresh = (): string => mkdtempSync(join(tmpdir(), 'conv-'))
const ID = 'c-20261215-0a1b2c3d'
const OTHER = 'c-20261215-ffff0000'
const NOW = new Date('2026-12-15T08:14:00.000Z')
const at = (minutes: number): string => new Date(NOW.getTime() + minutes * 60_000).toISOString()

const ask: Turn = { id: 'p-aaa111', at: at(0), author: 'you', text: 'How long do I bake sourdough?' }
const answer: Turn = { id: 's-bbb222', at: at(1), author: 'claude', text: 'About 45 minutes at 230 °C.', head: 'bella' }

describe('storing turns', () => {
  test('appends turns and keeps meta', () => {
    const root = fresh()
    const meta = appendTurns(root, ID, [ask, answer], NOW)
    expect(readTurns(root, ID).map(t => t.id)).toEqual(['p-aaa111', 's-bbb222'])
    expect(meta?.preview).toBe('About 45 minutes at 230 °C.')
    expect(meta?.heads.bella).toBe(1)
    expect(meta?.title).toBe('How long do I bake')
    expect(meta?.turns).toBe(2)
    expect(readMeta(root, ID)?.updated).toBe(at(1))
  })

  test('ignores turns it already has', () => {
    const root = fresh()
    appendTurns(root, ID, [ask, answer], NOW)
    expect(appendTurns(root, ID, [ask], NOW)).toBeNull()
    expect(readTurns(root, ID)).toHaveLength(2)
  })

  test('sorts appended turns by time', () => {
    const root = fresh()
    appendTurns(root, ID, [answer], NOW)
    appendTurns(root, ID, [ask], NOW)
    expect(readTurns(root, ID).map(t => t.id)).toEqual(['p-aaa111', 's-bbb222'])
  })

  test('skips a broken line', () => {
    const root = fresh()
    appendTurns(root, ID, [ask], NOW)
    appendFileSync(join(root, ID, 'thread.jsonl'), '{oops\n')
    appendTurns(root, ID, [answer], NOW)
    expect(readTurns(root, ID).map(t => t.id)).toEqual(['p-aaa111', 's-bbb222'])
  })

  test('refuses bad ids', () => {
    expect(isConversationId('../etc')).toBe(false)
    expect(isConversationId(ID)).toBe(true)
    expect(() => appendTurns(fresh(), '../x', [ask], NOW)).toThrow('Unknown conversation')
    expect(appendTurns(fresh(), ID, [{ ...ask, id: '../x' }], NOW)).toBeNull()
  })

  test('titles', () => {
    const root = fresh()
    appendTurns(root, ID, [ask], NOW)
    expect(setTitle(root, ID, 'Sourdough Starter Ratios')?.title).toBe('Sourdough Starter Ratios')
    expect(setTitle(root, ID, 'x'.repeat(41))).toBeNull()
    expect(setTitle(root, ID, 'Brötchen backen')?.title).toBe('Brötchen backen')
  })

  test('lists most recent first and deletes', () => {
    const root = fresh()
    appendTurns(root, ID, [ask], NOW)
    appendTurns(root, OTHER, [{ ...answer, at: at(30) }], NOW)
    expect(listMetas(root).map(m => m.id)).toEqual([OTHER, ID])
    expect(deleteConversation(root, OTHER)).toBe(true)
    expect(listMetas(root).map(m => m.id)).toEqual([ID])
    expect(deleteConversation(root, '../x')).toBe(false)
  })
})
