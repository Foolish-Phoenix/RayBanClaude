/**
 * Code conversations: one conversation per Code project, kept on the server (STATE_DIR/code-threads/<project>/thread.jsonl).
 *
 * Claude posts typed messages (plan, progress, done, needs_you, problem); the user's requests and answers are kept too.
 * Condensing moves the older part into a gzip archive next to the thread – only after the archive was read back – and puts
 * one summary entry (written by Claude) in its place. Each "done" also goes into the project's CHANGELOG.md.
 */

import { randomBytes } from 'crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { join } from 'path'
import { gunzipSync, gzipSync } from 'zlib'
import {
  CHANGELOG_FILE, CODE_THREADS_DIR_NAME, ENTRY_ID_RANDOM_BYTES, MAX_ARCHIVE_SUFFIX, THREAD_FILE,
} from './constants.ts'
import { ARCHIVE_NAME, ISO_STAMP_DROP } from './patterns.ts'

export type ClaudeKind = 'plan' | 'progress' | 'done' | 'needs_you' | 'problem'
export type EntryKind = ClaudeKind | 'request' | 'answer' | 'summary'

export const CLAUDE_KINDS: readonly ClaudeKind[] = ['plan', 'progress', 'done', 'needs_you', 'problem']
export const DEFAULT_SPOKEN: readonly ClaudeKind[] = ['done', 'needs_you']

export interface ThreadEntry {
  readonly id: string
  readonly at: string
  readonly author: 'you' | 'claude'
  readonly kind: EntryKind
  readonly text: string
  readonly head?: string
  readonly options?: readonly string[]
  readonly replyTo?: string
  readonly answered?: boolean
  readonly archive?: string
  readonly count?: number
}

export type NewEntry = Omit<ThreadEntry, 'id' | 'at'>

const ID_RADIX = 36
const LINE_END = '\n'
const TEMP_SUFFIX = '.tmp'
const MINUTE_STAMP_CHARS = 16 // "2026-12-14T10:00"
const FIRST_SUFFIX = 2

/** Known Claude kinds from the app's list, or null when it is not a list */
export function cleanKinds(raw: unknown): readonly ClaudeKind[] | null {
  if (!Array.isArray(raw)) return null
  const known = raw.filter((kind): kind is ClaudeKind => CLAUDE_KINDS.includes(kind as ClaudeKind))
  return [...new Set(known)]
}

export function threadDir(stateDir: string, project: string): string {
  return join(stateDir, CODE_THREADS_DIR_NAME, project)
}

const threadFile = (dir: string): string => join(dir, THREAD_FILE)
const newId = (now: Date): string => `c-${now.getTime().toString(ID_RADIX)}-${randomBytes(ENTRY_ID_RANDOM_BYTES).toString('hex')}`
const toLines = (entries: readonly ThreadEntry[]): string => entries.map(e => JSON.stringify(e) + LINE_END).join('')

function parseLines(text: string): readonly ThreadEntry[] {
  return text.split(LINE_END).filter(Boolean).flatMap(line => {
    try {
      const value: unknown = JSON.parse(line)
      return value && typeof value === 'object' && typeof (value as { id?: unknown }).id === 'string' ? [value as ThreadEntry] : []
    } catch {
      return []
    }
  })
}

/** Replace the thread file in one step (temp file + rename) */
function rewrite(dir: string, entries: readonly ThreadEntry[]): void {
  const tmp = threadFile(dir) + TEMP_SUFFIX
  writeFileSync(tmp, toLines(entries))
  renameSync(tmp, threadFile(dir))
}

/** The live conversation (optionally a slice); a missing thread is empty, broken lines are skipped */
export function readThread(dir: string, from?: number, to?: number): readonly ThreadEntry[] {
  if (!existsSync(threadFile(dir))) return []
  return parseLines(readFileSync(threadFile(dir), 'utf8')).slice(from, to)
}

/** Add one entry; an answer marks the question it answers as answered */
export function appendEntry(dir: string, entry: NewEntry, now: Date): ThreadEntry {
  mkdirSync(dir, { recursive: true })
  const full: ThreadEntry = { ...entry, id: newId(now), at: now.toISOString() }
  const answers = entry.kind === 'answer' ? entry.replyTo : undefined
  if (answers) {
    const marked = readThread(dir).map(e => (e.id === answers && e.kind === 'needs_you' ? { ...e, answered: true } : e))
    rewrite(dir, [...marked, full])
  } else {
    appendFileSync(threadFile(dir), JSON.stringify(full) + LINE_END)
  }
  return full
}

const stamp = (iso: string): string => iso.replace(ISO_STAMP_DROP, '')

function archiveName(dir: string, from: string, to: string): string {
  const base = `archive-${stamp(from)}-${stamp(to)}`
  const plain = `${base}.jsonl.gz`
  if (!existsSync(join(dir, plain))) return plain
  const numbers = Array.from({ length: MAX_ARCHIVE_SUFFIX - FIRST_SUFFIX + 1 }, (_, i) => i + FIRST_SUFFIX)
  const free = numbers.find(n => !existsSync(join(dir, `${base}-${n}.jsonl.gz`)))
  if (free === undefined) throw new Error('Too many archives for this time')
  return `${base}-${free}.jsonl.gz`
}

/**
 * Condense: everything except the last `keepLast` entries and unanswered questions goes into a gzip archive;
 * the archive is read back before the thread is rewritten with a summary entry in its place.
 */
export function compactThread(
  dir: string, summary: string, keepLast: number, now: Date,
  write: (path: string, data: Buffer) => void = writeFileSync,
): { readonly archive: string; readonly count: number } {
  const entries = readThread(dir)
  const cut = Math.max(0, entries.length - keepLast)
  const older = entries.slice(0, cut)
  const moving = older.filter(e => !(e.kind === 'needs_you' && !e.answered))
  // Only an earlier summary to move is not worth a new one
  if (moving.every(e => e.kind === 'summary')) throw new Error('Nothing to condense yet')
  const first = moving[0]
  const last = moving[moving.length - 1]
  const name = archiveName(dir, first?.at ?? now.toISOString(), last?.at ?? now.toISOString())
  write(join(dir, name), gzipSync(toLines(moving)))
  const check = parseLines(gunzipSync(readFileSync(join(dir, name))).toString('utf8'))
  if (check.length !== moving.length) throw new Error('The archive could not be checked – nothing was condensed')
  const summaryEntry: ThreadEntry = {
    id: newId(now), at: now.toISOString(), author: 'claude', kind: 'summary', text: summary, archive: name, count: moving.length,
  }
  const keptOpen = older.filter(e => e.kind === 'needs_you' && !e.answered)
  rewrite(dir, [summaryEntry, ...keptOpen, ...entries.slice(cut)])
  return { archive: name, count: moving.length }
}

/** The entries of one archive (allowlisted name) */
export function readArchive(dir: string, name: string): readonly ThreadEntry[] {
  if (!ARCHIVE_NAME.test(name)) throw new Error('Archive not found')
  return parseLines(gunzipSync(readFileSync(join(dir, name))).toString('utf8'))
}

/** Add a Done message to the project's CHANGELOG.md under a dated heading (UTC) */
export function appendChangelog(projectDir: string, text: string, now: Date): void {
  const path = join(projectDir, CHANGELOG_FILE)
  if (!existsSync(path)) writeFileSync(path, '# Changelog\n')
  const heading = now.toISOString().slice(0, MINUTE_STAMP_CHARS).replace('T', ' ')
  appendFileSync(path, `\n## ${heading}\n\n${text}\n`)
}
