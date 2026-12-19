/**
 * Audiobooks: the text of a PDF made ready for reading aloud – in code, so the author's words never change.
 */

import { describe, expect, test } from 'bun:test'
import { applyStructure, cleanLines, numbered, speechChunks, speechParts, splitPages, withoutRepeatedTitle } from '../lib/book-text.ts'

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

  test('bare-number chapter headings stay, page numbers go', () => {
    const raw = Array.from({ length: PAGES }, (_, i) => {
      const heading = i === 0 ? '1\n' : i === 4 ? '2\n' : ''
      return `${heading}Story line ${i + 1} goes on.\nAnd more text ${i + 1}.\n${i + 1}`
    }).join('\f')
    const lines = cleanLines(splitPages(raw))
    expect(lines.filter(l => l === '1' || l === '2')).toEqual(['1', '2'])
    expect(lines.filter(l => /^\d+$/.test(l)).length).toBe(2)
  })

  test('a long book is cleaned quickly', () => {
    const body = (i: number): string => Array.from({ length: 30 }, (_, l) => `Page ${i} line ${l} of the story.`).join('\n')
    const raw = Array.from({ length: 1000 }, (_, i) => `${body(i)}\nexam-\nple ${i}.\n${i + 1}`).join('\f')
    const started = performance.now()
    cleanLines(splitPages(raw))
    expect(performance.now() - started).toBeLessThan(500)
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

describe('the chapter title is said once', () => {
  test('a heading printed on two lines is not read again at the start of the text', () => {
    expect(withoutRepeatedTitle('Chapter 1: Exit the Dark City', 'Exit the Dark City\n\nColton woke up.'))
      .toBe('Colton woke up.')
    expect(withoutRepeatedTitle('Chapter 7: (Not) Your Average Adventure', '(Not) Your Average Adventure\n\nIt rained.'))
      .toBe('It rained.')
    expect(withoutRepeatedTitle('Chapter 2: Welcome to Land’s End', 'Chapter 2\n\nWelcome to Land’s End\n\nThe gate creaked.'))
      .toBe('The gate creaked.')
    expect(withoutRepeatedTitle('Chapter 1: Exit the Dark City', '\ufffc\n\nExit the Dark City\n\n\ufffc\n\nColton woke up.'))
      .toBe('Colton woke up.')
  })

  test('real text is never dropped, even when it shares words with the title', () => {
    expect(withoutRepeatedTitle('Chapter 1: Exit', 'Exit the Dark City at once, he said.\n\nMore.')).toBe('Exit the Dark City at once, he said.\n\nMore.')
    expect(withoutRepeatedTitle('Prologue', 'It began at dawn.')).toBe('It began at dawn.')
    expect(withoutRepeatedTitle('Chapter 3', '')).toBe('')
  })
})

describe('pauses between paragraphs', () => {
  test('each paragraph is voiced on its own and followed by a pause – two speakers never run together', () => {
    const text = '"Whoa!" Colton said.\n\n"You fix sewers?" she asked.\n\nHe nodded.'
    expect(speechParts(text, 600)).toEqual([
      { text: '"Whoa!" Colton said.', pause: true },
      { text: '"You fix sewers?" she asked.', pause: true },
      { text: 'He nodded.', pause: false },
    ])
  })

  test('a long paragraph is still cut at sentences, with the pause only after its last piece', () => {
    const long = 'One two three. '.repeat(10).trim()
    const parts = speechParts(`${long}\n\nNext.`, 60)
    expect(parts.length).toBeGreaterThan(2)
    expect(parts.filter(p => p.pause).length).toBe(1)
    expect(parts[parts.length - 2]!.pause).toBe(true)
  })
})
