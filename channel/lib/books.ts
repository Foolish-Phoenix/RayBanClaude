/**
 * Audiobooks: where books live on the server, listening positions, fingerprints of PDFs already taken, and the
 * read-only Windows books folder. Layout: STATE_DIR/books/<id>/book.json (+ source.pdf, cover.jpg, chapters/, audio/);
 * STATE_DIR/books/fingerprints.json remembers every PDF taken (sha256 → name), also after the book is deleted, so a
 * folder check never adds it again.
 */

import { createHash } from 'crypto'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import * as C from './constants.ts'
import { BOOK_ID, ISO_TIME, SHARE_BOOK_NAME, SMB_BOOK_LINE, SMB_UNREACHABLE } from './patterns.ts'
import type { Runner } from './photo-edit-run.ts'
import type { BookFormat } from './book-format.ts'
import { cleanTtsVoice } from './tts.ts'
import { cleanHeadSpeed } from './heads.ts'

export type BookStatus = 'queued' | 'cleaning' | 'rendering' | 'ready' | 'failed'

export interface BookChapter {
  readonly title: string
  readonly chars: number
  /** "NNN.mp3" once rendered */
  readonly audio?: string
  readonly seconds?: number
  /** Kept back on purpose (audio "held"): not voiced until this is removed */
  readonly held?: boolean
}

export interface BookPosition { readonly chapter: number; readonly seconds: number; readonly updated: string }

export interface Book {
  readonly id: string
  readonly title: string
  readonly author?: string
  /** The source file's kind; missing on books made before EPUB/MOBI support (= pdf) */
  readonly format?: BookFormat
  /** Who reads it ("Lyra"), set when its first chapter is voiced; missing on books read in a head's voice */
  readonly narrator?: string
  /** Read in the voice cast for this character (cast.json) instead of Lyra's, from a redo request on */
  readonly readBy?: string
  readonly sha256: string
  readonly added: string
  readonly status: BookStatus
  readonly chapters: readonly BookChapter[]
  readonly failedAt?: number
  readonly error?: string
  readonly position?: BookPosition
  /** While chapters are voiced: how much of the book is done, 0–100 (by text length); gone once it is ready */
  readonly progress?: number
  /** While a chapter is voiced: how much of that chapter is done, 0–100 (by pieces); gone once it is read */
  readonly chapterProgress?: number
}

/** A chapter's share done, 0–100, from its pieces: 3 of 12 → 25 */
export function chapterPercent(done: number, total: number): number {
  return total > 0 ? Math.min(C.PERCENT, Math.floor(Math.min(done, total) / total * C.PERCENT)) : 0
}

/**
 * How much of a book is voiced, 0–100: finished chapters by their text length, plus the share of `current`'s pieces
 * done. Example: chapters of 100, 300 and 600 chars, the first done, the second half voiced → (100 + 150) / 1000 = 25.
 */
export function voicedPercent(book: Book, current?: { readonly chapter: number; readonly done: number; readonly total: number }): number {
  const total = book.chapters.reduce((sum, c) => sum + c.chars, 0)
  if (total <= 0) return 0
  const finished = book.chapters.reduce((sum, c, i) => sum + (c.audio !== undefined && i !== current?.chapter ? c.chars : 0), 0)
  const chapter = current ? book.chapters[current.chapter] : undefined
  const partial = chapter && current && current.total > 0 ? chapter.chars * Math.min(current.done, current.total) / current.total : 0
  return Math.min(C.PERCENT, Math.floor(((finished + partial) / total) * C.PERCENT))
}

export interface ShareConfig { readonly share: string; readonly user: string; readonly password: string }
export interface ShareFile { readonly name: string; readonly size: number }

const BOOK_FILE = 'book.json'
const FINGERPRINTS = 'fingerprints.json'
const TEMP_SUFFIX = '.tmp'
const LOGON_FAILED = 'NT_STATUS_LOGON_FAILURE'
const SIGN_IN_REFUSED = 'The PC refused the sign-in – check BOOKS_SMB_USER/PASSWORD'
const UNREACHABLE = "I can't reach the books folder on your PC – is it on?"
const UNREADABLE = 'The books folder could not be read'
const QUOTE = '"'
const HIDDEN_PREFIX = '.'

export const bookIdFor = (sha256: string): string => `b-${sha256.slice(0, C.BOOK_ID_HEX)}`
export const isBookId = (raw: unknown): raw is string => typeof raw === 'string' && BOOK_ID.test(raw)
export const bookDir = (root: string, id: string): string => join(root, id)

function writeJson(path: string, value: unknown): void {
  writeFileSync(path + TEMP_SUFFIX, JSON.stringify(value, null, 1), { mode: C.PRIVATE_FILE_MODE })
  renameSync(path + TEMP_SUFFIX, path)
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

export function readBook(root: string, id: string): Book | null {
  if (!isBookId(id)) return null
  const value = readJson(join(bookDir(root, id), BOOK_FILE))
  return value && typeof value === 'object' && (value as Book).id === id && Array.isArray((value as Book).chapters) ? value as Book : null
}

export function writeBook(root: string, book: Book): Book {
  mkdirSync(bookDir(root, book.id), { recursive: true })
  writeJson(join(bookDir(root, book.id), BOOK_FILE), book)
  return book
}

/**
 * A one-time request to voice a book again from an app tab (1-based) to the end, sent with the code because the server
 * cannot be reached otherwise: `book-redo.json` next to server.ts holds `[{"id": "…", "title": "…", "fromTab": 17}]`.
 */
export interface RedoRequest {
  readonly id: string
  readonly title: string
  readonly fromTab: number
  /** The last tab voiced again (none → to the end) */
  readonly toTab?: number
  /** Only chapters whose audio file is older than this (ISO time) – ones voiced again since stay */
  readonly before?: string
  /** Keep the audio and only silence the pauses in it (Chatterbox's whispers) – no voicing again */
  readonly quiet?: true
  /** With quiet: false leaves out the voice polish (for chapters polished already) */
  readonly polish?: false
  /** Wait until books are read with this voice (e.g. OmniVoice, once it runs), then apply */
  readonly engine?: RedoEngine
  /** Held chapters are voiced again too (no longer held) */
  readonly release?: true
  /** Nothing voiced again: chapters in the range not read yet are held (they wait for a later `release` request) */
  readonly hold?: true
  /** From then on the book is read in the voice cast for this character (instead of Lyra's); "narrator" (REDO_NARRATOR)
   * gives it back to the narrator */
  readonly readBy?: string
}

const REDO_ENGINES = ['omnivoice', 'chatterbox', 'kokoro'] as const
export type RedoEngine = typeof REDO_ENGINES[number]
const isRedoEngine = (v: unknown): v is RedoEngine => (REDO_ENGINES as readonly unknown[]).includes(v)

const REDO_DONE_FILE = 'redo-done.json'

/** The well-formed requests in `raw`: a short id, a title fragment and a whole tab number from 1 */
export function cleanRedoRequests(raw: unknown): RedoRequest[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap(r => {
    if (typeof r !== 'object' || r === null) return []
    const { id, title, fromTab, toTab, before, quiet, polish, engine, release, hold, readBy } = r as Record<string, unknown>
    const reader = typeof readBy === 'string' ? readBy.trim() : ''
    const time = typeof before === 'string' && ISO_TIME.test(before) ? before : undefined
    return typeof id === 'string' && id.length > 0 && id.length <= C.REDO_ID_MAX
      && typeof title === 'string' && title.trim().length > 0 && title.length <= C.REDO_ID_MAX
      && typeof fromTab === 'number' && Number.isInteger(fromTab) && fromTab >= 1
      && (toTab === undefined || (typeof toTab === 'number' && Number.isInteger(toTab) && toTab >= fromTab))
      && (before === undefined || time !== undefined) && (quiet === undefined || quiet === true) && (polish === undefined || polish === false)
      && (engine === undefined || isRedoEngine(engine)) && (release === undefined || release === true) && (hold === undefined || hold === true)
      && (readBy === undefined || (reader.length > 0 && reader.length <= C.REDO_ID_MAX))
      ? [{ id, title: title.trim(), fromTab, ...(typeof toTab === 'number' ? { toTab } : {}), ...(time ? { before: time } : {}), ...(quiet ? { quiet } : {}), ...(polish === false ? { polish } : {}),
        ...(isRedoEngine(engine) ? { engine } : {}), ...(release ? { release } : {}), ...(hold ? { hold } : {}), ...(reader ? { readBy: reader } : {}) }] : []
  })
}

/**
 * The book with tab `fromTab` to the end (or `toTab`) not voiced (held chapters stay held unless `release`) and their audio files
 * removed. With `before`, a chapter whose audio was made at or after that time stays.
 */
export function redoFrom(root: string, book: Book, fromTab: number, before?: string, release = false, toTab = Infinity): Book {
  const from = fromTab - 1
  const cutoff = before ? Date.parse(before) : Infinity
  const madeAt = (file: string): number => {
    try { return statSync(file).mtimeMs } catch { return -Infinity }
  }
  const chapters = book.chapters.map((c, i) => {
    if (i < from || i >= toTab || (c.held === true && !release)) return c
    const file = c.audio && c.held !== true ? join(bookDir(root, book.id), 'audio', c.audio) : null
    if (file && madeAt(file) >= cutoff) return c
    if (file) rmSync(file, { force: true })
    const { audio: _audio, seconds: _seconds, held: _held, ...rest } = c
    return rest
  })
  const { failedAt: _failedAt, error: _error, progress: _progress, chapterProgress: _chapterProgress, ...rest } = book
  return writeBook(root, { ...rest, status: 'rendering', chapters })
}

/** Chapters from tab `fromTab` (to `toTab`) not read yet are held: the book is read up to them and they wait */
export function holdFrom(root: string, book: Book, fromTab: number, toTab = Infinity): Book {
  const chapters = book.chapters.map((c, i) =>
    (i < fromTab - 1 || i >= toTab || c.audio !== undefined ? c : { ...c, audio: C.HELD_AUDIO, held: true as const }))
  return writeBook(root, { ...book, chapters })
}

/** The ids of requests already applied */
function redoneIds(root: string): Set<string> {
  const done = readJson(join(root, REDO_DONE_FILE))
  return new Set(Array.isArray(done) ? done.filter((d): d is string => typeof d === 'string') : [])
}

/** Remembers requests as applied */
export function markRedoDone(root: string, ids: readonly string[]): void {
  mkdirSync(root, { recursive: true })
  writeJson(join(root, REDO_DONE_FILE), [...redoneIds(root), ...ids])
}

const booksTitled = (root: string, r: RedoRequest): Book[] =>
  allBooks(root).filter(b => b.title.toLowerCase().includes(r.title.toLowerCase()) && r.fromTab <= b.chapters.length)

/** Applies each voice-again request once (its id is remembered in the books folder); the titles of the books redone.
 * A request for an engine waits until `engine` (the voice books are read with now) is that one. */
export function applyRedoRequests(root: string, raw: unknown, engine?: RedoEngine): string[] {
  const done = redoneIds(root)
  const todo = cleanRedoRequests(raw).filter(r => !r.quiet && !done.has(r.id) && (r.engine === undefined || r.engine === engine))
  if (todo.length === 0) return []
  const redone = todo.flatMap(r => booksTitled(root, r).map(b => {
    const done = r.hold ? holdFrom(root, b, r.fromTab, r.toTab) : redoFrom(root, b, r.fromTab, r.before, r.release === true, r.toTab)
    if (r.readBy === C.REDO_NARRATOR) {
      const { readBy: _readBy, narrator: _narrator, ...own } = done
      writeBook(root, own)
    } else if (r.readBy) writeBook(root, { ...done, readBy: r.readBy, narrator: `${r.readBy}'s voice` })
    return `${done.title}${r.hold ? ' held' : ''} from tab ${r.fromTab}${r.toTab ? ` to ${r.toTab}` : ''}${r.readBy ? `, read by ${r.readBy}'s voice` : ''}`
  }))
  markRedoDone(root, todo.map(r => r.id))
  return redone
}

/** A sample to hear a voice on: a short text made into a one-chapter book, read by a character of another book */
interface SampleRequest {
  readonly id: string
  readonly title: string
  /** Part of the title of the book whose cast lends the voice */
  readonly from: string
  readonly text: string
  readonly readBy: string
  readonly engine?: RedoEngine
}

function cleanSampleRequests(raw: unknown): SampleRequest[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap(r => {
    if (typeof r !== 'object' || r === null) return []
    const { id, sample, readBy, engine } = r as Record<string, unknown>
    if (typeof sample !== 'object' || sample === null) return []
    const { title, from, text } = sample as Record<string, unknown>
    const short = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= C.REDO_ID_MAX
    return short(id) && short(title) && short(from) && short(readBy) && typeof text === 'string'
      && text.trim().length > 0 && text.length <= C.SAMPLE_TEXT_MAX_CHARS && (engine === undefined || isRedoEngine(engine))
      ? [{ id, title: title.trim(), from: from.trim(), text: text.trim(), readBy: readBy.trim(), ...(isRedoEngine(engine) ? { engine } : {}) }] : []
  })
}

/**
 * Makes each sample once: a book of one chapter holding the text, with the cast of the book it borrows the voice from,
 * read by `readBy`'s voice. Waits for its engine, and while the other book (or its cast) is missing. The titles made.
 */
export function applySampleRequests(root: string, raw: unknown, engine?: RedoEngine): string[] {
  const done = redoneIds(root)
  const made = cleanSampleRequests(raw).filter(r => !done.has(r.id) && (r.engine === undefined || r.engine === engine)).flatMap(r => {
    const lender = allBooks(root).find(b => b.title.toLowerCase().includes(r.from.toLowerCase()))
    const cast = lender ? join(bookDir(root, lender.id), C.CAST_FILE) : null
    if (!cast || !existsSync(cast)) return []
    const sha256 = createHash('sha256').update(`${r.id}\n${r.text}`).digest('hex')
    const id = bookIdFor(sha256)
    mkdirSync(join(bookDir(root, id), C.CHAPTERS_DIR), { recursive: true })
    writeFileSync(join(bookDir(root, id), C.CHAPTERS_DIR, `${'0'.padStart(C.CHAPTER_FILE_DIGITS, '0')}.txt`), r.text)
    copyFileSync(cast, join(bookDir(root, id), C.CAST_FILE))
    writeBook(root, {
      id, title: r.title, sha256, added: new Date().toISOString(), status: 'rendering',
      chapters: [{ title: r.title, chars: r.text.length }], readBy: r.readBy, narrator: `${r.readBy}'s voice`,
    })
    markRedoDone(root, [r.id])
    return [r.title]
  })
  return made
}

/** "Quiet" requests not yet applied: the audio files of the voiced chapters from their tab on (held ones stay as they are) */
export function quietRequests(root: string, raw: unknown): Array<{ id: string, title: string, files: string[], polish: boolean }> {
  const done = redoneIds(root)
  return cleanRedoRequests(raw).filter(r => r.quiet && !done.has(r.id)).flatMap(r => booksTitled(root, r).map(b => ({
    id: r.id,
    title: b.title,
    files: b.chapters.slice(r.fromTab - 1)
      .filter(c => c.held !== true && c.audio !== undefined)
      .map(c => join(bookDir(root, b.id), 'audio', c.audio!))
      .filter(f => existsSync(f)),
    polish: r.polish !== false,
  })))
}

/** A book shows in the app once its first chapter can play */
export const isListed = (book: Book): boolean => book.chapters[0]?.audio !== undefined

/** Every book on the server, listed or not */
export function allBooks(root: string): Book[] {
  if (!existsSync(root)) return []
  return readdirSync(root).filter(isBookId).flatMap(id => readBook(root, id) ?? [])
}

/** Books the app shows, newest first: playable ones, and failed ones (so they can be retried or deleted) */
export function listBooks(root: string): Book[] {
  return allBooks(root).filter(b => isListed(b) || b.status === 'failed').sort((a, b) => b.added.localeCompare(a.added))
}

/**
 * Removes the book and its audio. A book that played keeps its fingerprint, so the folder check does not take it again;
 * one that never played forgets it, so the same PDF (e.g. after OCR or with Kokoro set up) can be added again.
 */
export function deleteBook(root: string, id: string): boolean {
  if (!isBookId(id) || !existsSync(bookDir(root, id))) return false
  const book = readBook(root, id)
  rmSync(bookDir(root, id), { recursive: true, force: true })
  if (book && !isListed(book)) forgetFingerprint(root, book.sha256)
  return true
}

function fingerprints(root: string): Record<string, string> {
  const value = readJson(join(root, FINGERPRINTS))
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, string> : {}
}

export const knownFingerprints = (root: string): ReadonlySet<string> => new Set(Object.keys(fingerprints(root)))

/** File names of every PDF taken so far (the folder check skips these before downloading) */
export const knownNames = (root: string): ReadonlySet<string> => new Set(Object.values(fingerprints(root)))

function forgetFingerprint(root: string, sha256: string): void {
  const { [sha256]: _gone, ...rest } = fingerprints(root)
  writeJson(join(root, FINGERPRINTS), rest)
}

export function rememberFingerprint(root: string, sha256: string, name: string): void {
  mkdirSync(root, { recursive: true })
  writeJson(join(root, FINGERPRINTS), { ...fingerprints(root), [sha256]: name })
}

/** The app's listening position, taken only when valid and newer than the stored one */
export function mergePosition(book: Book, p: unknown): Book {
  if (!p || typeof p !== 'object') return book
  const { chapter, seconds, updated } = p as Record<string, unknown>
  const valid = Number.isInteger(chapter) && (chapter as number) >= 0 && (chapter as number) < book.chapters.length
    && typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0
    && typeof updated === 'string' && ISO_TIME.test(updated)
  if (!valid) return book
  if (book.position && book.position.updated >= (updated as string)) return book
  return { ...book, position: { chapter: chapter as number, seconds: seconds as number, updated: updated as string } }
}

/** The books folder settings from .env, or null when not set up */
export function shareConfig(env: Readonly<Record<string, string | undefined>>): ShareConfig | null {
  const share = env.BOOKS_SHARE?.trim()
  const user = env.BOOKS_SMB_USER?.trim()
  const password = env.BOOKS_SMB_PASSWORD
  return share && user && password ? { share, user, password } : null
}

/** The contents of the `-A` file smbclient reads the sign-in from (the caller writes it with mode 600) */
export const authFileText = (cfg: ShareConfig): string => `username=${cfg.user}\npassword=${cfg.password}\n`

/** Books (PDF, EPUB, MOBI) in `smbclient -c ls` output; hidden files ignored */
export function parseShareListing(stdout: string): ShareFile[] {
  return stdout.split('\n').flatMap(line => {
    const m = line.match(SMB_BOOK_LINE)
    return m && !m[1]!.startsWith(HIDDEN_PREFIX) ? [{ name: m[1]!, size: Number(m[2]) }] : []
  })
}

/** smbclient's error in one plain sentence (never its own text) */
export function shareError(detail: string): string {
  if (detail.includes(LOGON_FAILED)) return SIGN_IN_REFUSED
  return SMB_UNREACHABLE.test(detail) ? UNREACHABLE : UNREADABLE
}

const smb = (cfg: ShareConfig, authFile: string, command: string): string[] =>
  ['smbclient', cfg.share, '-A', authFile, '-c', command]

export async function listShare(cfg: ShareConfig, run: Runner, authFile: string): Promise<{ files: ShareFile[] } | { error: string }> {
  const r = await run(smb(cfg, authFile, 'ls'), C.SHARE_TIMEOUT_MS)
  return r.ok ? { files: parseShareListing(r.stdout) } : { error: shareError(`${r.detail ?? ''}\n${r.stdout}`) }
}

/** Copies one book from the share; names with a quote are refused (they would break the smbclient command) */
export async function fetchFromShare(cfg: ShareConfig, run: Runner, authFile: string, name: string, dest: string): Promise<boolean> {
  if (!SHARE_BOOK_NAME.test(name) || dest.includes(QUOTE)) return false
  const r = await run(smb(cfg, authFile, `get "${name}" "${dest}"`), C.SHARE_TIMEOUT_MS, undefined, dirname(dest))
  return r.ok
}

/** The narrator (Lyra, BOOK_NARRATOR_NAME): a female voice of her own (no head's), soft and close; BOOK_VOICE / BOOK_SPEED in the .env override it.
 * Kokoro blends work too, e.g. BOOK_VOICE=af_sky+af_nicole */
export function bookVoice(env: Readonly<Record<string, string | undefined>>): { voice: string; speed: number } {
  return {
    voice: cleanTtsVoice(env.BOOK_VOICE) ?? C.BOOK_DEFAULT_VOICE,
    speed: cleanHeadSpeed(env.BOOK_SPEED) ?? C.BOOK_DEFAULT_SPEED,
  }
}

/** The dashboard's `narrator: { voice?, speed? }` as .env updates; null when a value is invalid */
export function cleanNarratorUpdate(raw: unknown): Record<string, string> | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const { voice, speed } = raw as { voice?: unknown; speed?: unknown }
  const cleanVoice = voice === undefined ? undefined : cleanTtsVoice(voice)
  const cleanSpeed = speed === undefined ? undefined : cleanHeadSpeed(speed)
  if (cleanVoice === null || cleanSpeed === null) return null
  return {
    ...(cleanVoice === undefined ? {} : { BOOK_VOICE: cleanVoice }),
    ...(cleanSpeed === undefined ? {} : { BOOK_SPEED: String(cleanSpeed) }),
  }
}
