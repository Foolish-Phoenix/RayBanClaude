/**
 * Natural breaks: where a reader pauses between word strings that have no punctuation between them (the user: 0.05 s
 * inside a phrase, her own pause at such a break).
 */
import { describe, expect, test } from 'bun:test'
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { breaksPrompt, parseBreaks, readBreaks, unbroken, withBreaks, writeBreaks } from '../lib/book-breaks.ts'

const PARAGRAPHS = [
  'He undressed and laid down on the couch trying to ignore the bickering out in the hot tub.',
  '“Look right here,” she said.',
]

describe('natural breaks', () => {
  test('the prompt numbers the paragraphs and asks for word pairs only', () => {
    const prompt = breaksPrompt(PARAGRAPHS)
    expect(prompt).toContain('[1] He undressed')
    expect(prompt).toContain('[2] “Look right here,” she said.')
    expect(prompt).toContain('{"1": ["couch trying"]}')
  })

  test('only pairs that stand in their paragraph with nothing but a space between them are kept', () => {
    const raw = 'Sure: {"1": ["couch trying", "Tub while", "laid down", "nowhere here"], "2": ["here she"], "3": ["a b"], "x": ["a b"]}'
    expect(parseBreaks(raw, PARAGRAPHS)).toEqual({ 1: ['couch trying', 'laid down'] })
    expect(parseBreaks('no json', PARAGRAPHS)).toEqual({})
  })

  test('a break is marked right after its first word, in any case; the mark goes before the voice reads it', () => {
    const text = 'He laid down on the Couch trying to ignore it.'
    const marked = withBreaks(text, ['couch trying', 'laid down'])
    expect(marked).toBe('He laid| down on the Couch| trying to ignore it.')
    expect(unbroken(marked)).toBe(text)
    expect(withBreaks(text, ['couch ignore'])).toBe(text)
  })

  test('saved once per chapter and read back', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'breaks-')), '003.breaks.json')
    expect(readBreaks(file)).toBeNull()
    writeBreaks(file, { 1: ['couch trying'] })
    expect(readBreaks(file)).toEqual({ 1: ['couch trying'] })
  })
})
