/**
 * Audiobooks: Claude's one structure pass over a new book. Claude sees numbered lines and answers only with line
 * numbers (where chapters start, which lines to leave out) – the cutting happens in code (lib/book-text.ts), so the
 * author's words are never rewritten. Long books are sent in sections; a section whose answer does not parse is
 * asked once more, then the pass fails.
 */

import * as C from './constants.ts'
import { numbered, type BookInfo, type Structure } from './book-text.ts'
import type { Runner } from './photo-edit-run.ts'
import { tmpdir } from 'os'

const PASS_FAILED = "Claude's chapter pass failed"
const RETRIES = 1

type Range = { readonly from: number; readonly to: number }
type Line = { readonly line: number; readonly title: string }

/** Consecutive ranges of `size` lines covering 0 … lineCount-1 */
export function sections(lineCount: number, size: number): Range[] {
  return Array.from({ length: Math.ceil(lineCount / size) }, (_, i) => ({
    from: i * size, to: Math.min((i + 1) * size, lineCount) - 1,
  }))
}

/** The fixed instructions for one section */
export function structurePrompt(numberedText: string, first: boolean, last: boolean): string {
  const where = [
    first ? 'This is the START of the book.' : 'This section continues the book from an earlier section.',
    last ? 'This is the END of the book.' : 'The book continues after this section.',
  ].join(' ')
  return [
    'You prepare a book for an audiobook. Below are its lines, each starting with "L<number>:".',
    where,
    'Do NOT rewrite, summarise or correct any text. Answer only with line numbers.',
    'Mark where each part that is read aloud starts: title page (title and author), dedication, epigraphs, prologue,',
    'each chapter, appendices (each its own part), acknowledgements, author\'s note, epilogue.',
    'Give each part its title as printed, at most 80 characters (e.g. "Chapter 3: The Road").',
    'A chapter start is the line of its heading; the heading line itself is not read as text.',
    'Mark ranges to skip: copyright page, table of contents, index, bibliography, footnote and endnote text,',
    'tables, figure captions, and page furniture (repeated headers, stray page numbers).',
    'Set footnoteMarkers to true if the text has footnote numbers glued to words (like "end.12").',
    ...(first ? ['Also give the book\'s title and author as the title page or cover prints them (no subtitle, no series).'] : []),
    'Reply with ONLY this JSON and nothing else:',
    first
      ? '{"chapters":[{"line":n,"title":"…"}],"skip":[{"from":n,"to":n}],"footnoteMarkers":false,"book":{"title":"…","author":"…"}}'
      : '{"chapters":[{"line":n,"title":"…"}],"skip":[{"from":n,"to":n}],"footnoteMarkers":false}',
    '',
    numberedText,
  ].join('\n')
}

const isLineIn = (n: unknown, r: Range): n is number => Number.isInteger(n) && (n as number) >= r.from && (n as number) <= r.to

export function objectIn(raw: string): Record<string, unknown> | null {
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const value: unknown = JSON.parse(raw.slice(start, end + 1))
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null
  } catch {
    return null
  }
}

/** A non-empty string field, trimmed and cut, or nothing */
function textField(o: Record<string, unknown>, key: string): Record<string, string> {
  const v = o[key]
  const text = typeof v === 'string' ? v.trim().slice(0, C.MAX_BOOK_NAME_CHARS) : ''
  return text ? { [key]: text } : {}
}

function bookInfo(raw: unknown): BookInfo | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
  const o = raw as Record<string, unknown>
  return { ...textField(o, 'title'), ...textField(o, 'author') }
}

/** Claude's answer for lines from…to, checked: only whole line numbers inside the section survive */
export function parseStructure(raw: string, from: number, to: number): Structure | null {
  const o = objectIn(raw)
  if (!o || !Array.isArray(o.chapters) || !Array.isArray(o.skip)) return null
  const range = { from, to }
  const chapters: Line[] = o.chapters
    .filter((c): c is { line: number; title: unknown } => typeof c === 'object' && c !== null && isLineIn((c as { line?: unknown }).line, range))
    .map(c => ({ line: c.line, title: String(c.title ?? '').trim().slice(0, C.MAX_CHAPTER_TITLE_CHARS) }))
    .sort((a, b) => a.line - b.line)
  const skip: Range[] = o.skip
    .filter((r): r is Range => typeof r === 'object' && r !== null
      && isLineIn((r as { from?: unknown }).from, range) && isLineIn((r as { to?: unknown }).to, range)
      && (r as Range).from <= (r as Range).to)
    .map(r => ({ from: r.from, to: r.to }))
    .sort((a, b) => a.from - b.from)
  const book = bookInfo(o.book)
  return { chapters, skip, footnoteMarkers: o.footnoteMarkers === true, ...(book ? { book } : {}) }
}

/** `claude -p` for one section: no tools, no MCP servers (the repo's channel must not start a second time); prompt on stdin */
export function claudeCommand(model: string): string[] {
  return ['claude', '-p', '--model', model, '--output-format', 'text', '--allowedTools', '', '--strict-mcp-config']
}

async function askSection(lines: readonly string[], r: Range, last: boolean, run: Runner, model: string, triesLeft: number): Promise<Structure> {
  // Run outside the repo: no project CLAUDE.md, hooks or MCP config are loaded for a pure text task
  const result = await run(claudeCommand(model), C.CLAUDE_PASS_TIMEOUT_MS, structurePrompt(numbered(lines, r.from, r.to), r.from === 0, last), tmpdir())
  const parsed = result.ok ? parseStructure(result.stdout, r.from, r.to) : null
  if (parsed) return parsed
  if (triesLeft > 0) return askSection(lines, r, last, run, model, triesLeft - 1)
  throw new Error(PASS_FAILED)
}

async function passFrom(lines: readonly string[], ranges: readonly Range[], run: Runner, model: string, done: Structure): Promise<Structure> {
  const [r, ...rest] = ranges
  if (!r) return done
  const s = await askSection(lines, r, rest.length === 0, run, model, RETRIES)
  const merged = {
    chapters: [...done.chapters, ...s.chapters],
    skip: [...done.skip, ...s.skip],
    footnoteMarkers: done.footnoteMarkers || s.footnoteMarkers,
    ...(done.book ?? s.book ? { book: done.book ?? s.book } : {}),
  }
  return passFrom(lines, rest, run, model, merged)
}

/** The whole book, section by section; fails if a section never parses or no chapter was found */
export async function runStructurePass(lines: readonly string[], run: Runner, model: string): Promise<Structure> {
  const s = await passFrom(lines, sections(lines.length, C.BOOK_SECTION_LINES), run, model, { chapters: [], skip: [], footnoteMarkers: false })
  if (s.chapters.length === 0) throw new Error(PASS_FAILED)
  return s
}
