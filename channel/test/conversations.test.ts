/**
 * Saved conversations: turns and meta on the PC, and the block that brings a Claude session up to date.
 */

import { describe, expect, test } from 'bun:test'
import { appendFileSync, mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  appendTurns, deleteConversation, hydrationBlock, isConversationId, listMetas, readMeta, readTurns, setTitle, type Turn,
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

  test('a half-written last line does not swallow the next turn', () => {
    const root = fresh()
    appendTurns(root, ID, [ask], NOW)
    appendFileSync(join(root, ID, 'thread.jsonl'), '{"id":"p-broken1","au')
    appendTurns(root, ID, [answer], NOW)
    expect(readTurns(root, ID).map(t => t.id)).toEqual(['p-aaa111', 's-bbb222'])
  })

  test('a stored line with an id but no text is skipped, later turns still save', () => {
    const root = fresh()
    appendTurns(root, ID, [ask], NOW)
    appendFileSync(join(root, ID, 'thread.jsonl'), '{"id":"p-ccc333","author":"you"}\n')
    expect(() => appendTurns(root, ID, [answer], NOW)).not.toThrow()
    expect(readTurns(root, ID).map(t => t.id)).toEqual(['p-aaa111', 's-bbb222'])
  })

  test('turns from the phone keep no PC paths; buttons and photo names are cleaned', () => {
    const root = fresh()
    const forged = { ...ask, photo: '/etc/passwd', files: ['/etc/shadow'], phonePhoto: 'x'.repeat(500), actions: [{ type: 'bogus', label: 'x' }] }
    appendTurns(root, ID, [forged], NOW, 'phone')
    const [turn] = readTurns(root, ID)
    expect(turn?.photo).toBeUndefined()
    expect(turn?.files).toBeUndefined()
    expect(turn?.actions).toBeUndefined()
    expect(turn?.phonePhoto).toHaveLength(120)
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

describe('bringing a session up to date', () => {
  const turn = (n: number, text = `turn ${n}`): Turn => ({
    id: `p-turn${String(n).padStart(4, '0')}`, at: at(n), author: n % 2 ? 'claude' : 'you', text, ...(n % 2 ? { head: 'sage' } : {}),
  })
  const meta = (turns: number, extra = {}) => ({
    id: ID, title: 'Sourdough Starter Ratios', created: at(0), updated: at(turns), preview: '', heads: {}, turns, ...extra,
  })

  test('new conversation asks for a title', () => {
    expect(hydrationBlock(null, [], undefined)).toContain('[New conversation')
  })

  test('up-to-date session gets nothing', () => {
    const turns = [turn(0), turn(1)]
    expect(hydrationBlock(meta(2), turns, 'p-turn0001')).toBe('')
  })

  test('missed turns only', () => {
    const turns = [turn(0, 'first'), turn(1, 'second'), turn(2, 'third'), turn(3, 'fourth')]
    const block = hydrationBlock(meta(4), turns, 'p-turn0001')
    expect(block).toContain('third')
    expect(block).toContain('fourth')
    expect(block).not.toContain('first')
    expect(block).not.toContain('so far')
  })

  test('full block caps at 20 turns and 500 chars, with photos', () => {
    const turns = Array.from({ length: 25 }, (_, n) => turn(n, n === 24 ? 'y'.repeat(600) : `turn ${n}`))
    const withPhoto = [...turns.slice(0, 23), { ...turns[23], photo: '/inbox/p.jpg' } as Turn, turns[24] as Turn]
    const block = hydrationBlock(meta(25), withPhoto, undefined)
    expect(block).toContain('Conversation "Sourdough Starter Ratios" so far')
    expect(block).not.toContain('turn 4\n')
    expect(block).toContain('turn 5')
    expect(block).toContain('[photo: /inbox/p.jpg]')
    expect(block).toContain('Balaur (Sage):')
    expect(block).not.toContain('y'.repeat(501))
  })

  test('long thread asks for a summary, and a summary is used', () => {
    const turns = Array.from({ length: 61 }, (_, n) => turn(n))
    expect(hydrationBlock(meta(61), turns, undefined)).toContain('conversation_summary')
    const summed = hydrationBlock(meta(61, { summary: 'Baking a sourdough loaf.', summaryTurns: 61 }), turns, undefined)
    expect(summed).toContain('Summary: Baking a sourdough loaf.')
    expect(summed).not.toContain('conversation_summary')
  })
})
