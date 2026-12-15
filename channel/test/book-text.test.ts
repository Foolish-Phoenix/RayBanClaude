/**
 * Audiobooks: the text of a PDF made ready for reading aloud – in code, so the author's words never change.
 */

import { describe, expect, test } from 'bun:test'
import { applyStructure, cleanLines, numbered, speechChunks, splitPages } from '../lib/book-text.ts'

const PAGES = 8
const page = (n: number, body: string): string => `THE HOBBIT\n${body}\n${n}`

describe('cleaning the pages', () => {
  test('page numbers and running headers are removed', () => {
    const raw = Array.from({ length: PAGES }, (_, i) => page(i + 1, `Body text of page ${i + 1}.`)).join('\f')
    const lines = cleanLines(splitPages(raw))
    expect(lines.some(l => l.includes('THE HOBBIT'))).toBe(false)
    expect(lines.some(l => /^\d+$/.test(l.trim()))).toBe(false)
    expect(lines).toContain('Body text of page 3.')
  })

  test('a header with its page number is still a running header', () => {
    const raw = Array.from({ length: PAGES }, (_, i) => `THE HOBBIT ${i + 1}\nStory line ${i + 1} goes on.\nmore`).join('\f')
    const lines = cleanLines(splitPages(raw))
    expect(lines.some(l => l.startsWith('THE HOBBIT'))).toBe(false)
    expect(lines).toContain('Story line 3 goes on.')
  })

  test('hyphenated line breaks are joined, real hyphens kept', () => {
    const lines = cleanLines([['exam-', 'ple text', 'well-', 'Known'].join('\n')])
    expect(lines).toContain('example text')
    expect(lines.join('\n')).toContain('well-\nKnown')
  })
})

describe('chapters', () => {
  test('applyStructure cuts chapters and skips ranges', () => {
    const lines = ['Contents', 'Chapter One .... 1', 'Chapter Two .... 9', 'Chapter One', 'It began.', '', 'Chapter Two', 'It ended.']
    const chapters = applyStructure(lines, {
      chapters: [{ line: 3, title: 'Chapter One' }, { line: 6, title: 'Chapter Two' }],
      skip: [{ from: 0, to: 2 }],
      footnoteMarkers: false,
    })
    expect(chapters.map(c => c.title)).toEqual(['Chapter One', 'Chapter Two'])
    expect(chapters[0]?.text).toBe('It began.')
    expect(chapters[1]?.text).toBe('It ended.')
    expect(chapters.map(c => c.text).join(' ')).not.toContain('....')
  })

  test('wrapped lines become paragraphs', () => {
    const [chapter] = applyStructure(['Title', 'It was a', 'dark night.', '', 'Then'], {
      chapters: [{ line: 0, title: 'One' }], skip: [], footnoteMarkers: false,
    })
    expect(chapter?.text).toBe('It was a dark night.\n\nThen')
  })

  test('footnote markers go only when flagged', () => {
    const run = (flag: boolean): string => applyStructure(['T', 'the end.12 Next', 'COVID-19 cases'], {
      chapters: [{ line: 0, title: 'One' }], skip: [], footnoteMarkers: flag,
    })[0]?.text ?? ''
    expect(run(true)).toContain('the end. Next')
    expect(run(false)).toContain('the end.12 Next')
    expect(run(true)).toContain('COVID-19 cases')
  })

  test('numbered lines for Claude', () => {
    expect(numbered(['a', 'b', 'c'], 1, 2)).toBe('L1: b\nL2: c')
  })
})

describe('speech chunks', () => {
  test('speech chunks stay under the limit and on sentence ends', () => {
    const sentence = `${'word '.repeat(59)}end.`
    const chunks = speechChunks([sentence, sentence, sentence].join(' '), 600)
    expect(chunks).toHaveLength(2)
    expect(chunks.every(c => c.length <= 600)).toBe(true)
    expect(chunks[0]?.endsWith('.')).toBe(true)
  })

  test('one very long sentence is still cut to size', () => {
    const chunks = speechChunks('x'.repeat(1500), 600)
    expect(chunks.every(c => c.length <= 600)).toBe(true)
    expect(chunks.join('')).toBe('x'.repeat(1500))
  })
})
