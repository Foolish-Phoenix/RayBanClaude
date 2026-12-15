/**
 * Audiobooks: the text of a PDF made ready for reading aloud. Everything here is plain code – Claude only says
 * where chapters start and which lines to leave out (lib/book-claude.ts), so the author's words never change.
 */

import * as C from './constants.ts'
import {
  CLAUSE_GAP, FOOTNOTE_MARKER, HYPHEN_BREAK, LOWERCASE_START, PAGE_NUMBER_LINE, RUNNING_DIGITS, SENTENCE_GAP,
} from './patterns.ts'

const PAGE_BREAK = '\f'
const LINE_BREAK = '\n'
const PARAGRAPH_BREAK = '\n\n'
const OPENING_TITLE = 'Opening'

export interface Structure {
  readonly chapters: readonly { readonly line: number; readonly title: string }[]
  readonly skip: readonly { readonly from: number; readonly to: number }[]
  readonly footnoteMarkers: boolean
}

export interface Chapter {
  readonly title: string
  readonly text: string
}

/** pdftotext output, one entry per page */
export function splitPages(raw: string): string[] {
  return raw.split(PAGE_BREAK)
}

const runningKey = (line: string): string => line.trim().toLowerCase().replace(RUNNING_DIGITS, '')

/** The first and last few non-empty lines of a page – where running headers and footers sit */
const edgeLines = (page: string): string[] => {
  const lines = page.split(LINE_BREAK).map(l => l.trim()).filter(Boolean)
  return [...lines.slice(0, C.RUNNING_EDGE_LINES), ...lines.slice(-C.RUNNING_EDGE_LINES)]
}

/** Lines that repeat on many pages (running headers and footers), compared without their page numbers */
export function runningLines(pages: readonly string[]): ReadonlySet<string> {
  if (pages.length < C.MIN_PAGES_FOR_RUNNING) return new Set()
  const counts = pages
    .map(page => new Set(edgeLines(page).map(runningKey)))
    .reduce((total, keys) => {
      keys.forEach(key => total.set(key, (total.get(key) ?? 0) + 1))
      return total
    }, new Map<string, number>())
  const needed = pages.length * C.RUNNING_LINE_SHARE
  return new Set([...counts].filter(([, count]) => count >= needed).map(([key]) => key))
}

/** Join "exam-" + "ple text" into "example text"; a capital after the hyphen is a real hyphenated word */
function joinBrokenWords(lines: readonly string[]): string[] {
  return lines.reduce<string[]>((out, line) => {
    const last = out[out.length - 1]
    if (last !== undefined && HYPHEN_BREAK.test(last) && LOWERCASE_START.test(line)) {
      return [...out.slice(0, -1), last.slice(0, -1) + line]
    }
    return [...out, line]
  }, [])
}

/** The book's lines without page numbers and running headers, broken words joined; empty lines stay as paragraph breaks */
export function cleanLines(pages: readonly string[]): string[] {
  const running = runningLines(pages)
  const kept = pages.flatMap(page => page.split(LINE_BREAK)
    .map(line => line.trim())
    .filter(line => !PAGE_NUMBER_LINE.test(line) || line === '')
    .filter(line => line === '' || !(running.has(runningKey(line)) && edgeLines(page).includes(line))))
  return joinBrokenWords(kept)
}

/** "L<n>: <text>" per line from `from` to `to` (inclusive) – what Claude sees */
export function numbered(lines: readonly string[], from: number, to: number): string {
  return lines.slice(from, to + 1).map((line, i) => `L${from + i}: ${line}`).join(LINE_BREAK)
}

/** Lines into paragraphs: wrapped lines joined by a space, empty lines separate paragraphs */
function paragraphs(lines: readonly string[]): string {
  return lines.join(LINE_BREAK)
    .split(/\n\s*\n/u)
    .map(block => block.split(LINE_BREAK).map(l => l.trim()).filter(Boolean).join(' '))
    .filter(Boolean)
    .join(PARAGRAPH_BREAK)
}

/** Cut the book at Claude's chapter starts, leaving out the lines it marked; empty chapters are dropped */
export function applyStructure(lines: readonly string[], s: Structure): Chapter[] {
  const skipped = (n: number): boolean => s.skip.some(r => n >= r.from && n <= r.to)
  const starts = [...s.chapters].filter(c => c.line >= 0 && c.line < lines.length).sort((a, b) => a.line - b.line)
  const firstStart = starts[0]?.line ?? lines.length
  const body = (from: number, to: number): string => {
    const text = paragraphs(lines.slice(from, to).filter((_, i) => !skipped(from + i)))
    return s.footnoteMarkers ? text.replace(FOOTNOTE_MARKER, '') : text
  }
  const opening: Chapter = { title: OPENING_TITLE, text: body(0, firstStart) }
  const chapters = starts.map((start, i) => ({
    title: start.title,
    text: body(start.line + 1, starts[i + 1]?.line ?? lines.length),
  }))
  return [opening, ...chapters].filter(c => c.text !== '')
}

const hardCut = (text: string, max: number): string[] =>
  Array.from({ length: Math.ceil(text.length / max) }, (_, i) => text.slice(i * max, (i + 1) * max))

/** A piece that fits: the sentence, or its clauses, or hard cuts as a last resort */
const fitting = (sentence: string, max: number): string[] =>
  sentence.length <= max ? [sentence] : sentence.split(CLAUSE_GAP).flatMap(part => (part.length <= max ? [part] : hardCut(part, max)))

/** Text for Kokoro in pieces of at most `max` characters, ending at sentences where possible */
export function speechChunks(text: string, max: number): string[] {
  const pieces = text.split(SENTENCE_GAP).filter(Boolean).flatMap(sentence => fitting(sentence, max))
  return pieces.reduce<string[]>((chunks, piece) => {
    const last = chunks[chunks.length - 1]
    if (last !== undefined && last.length + 1 + piece.length <= max) return [...chunks.slice(0, -1), `${last} ${piece}`]
    return [...chunks, piece]
  }, [])
}
