/**
 * Audiobooks: from a PDF to chapter audio, one book at a time. Steps: fingerprint → copy → pdfinfo (title, author) →
 * pdftotext → code cleanup → Claude's structure pass (also the title and author) → chapters/NNN.txt → cover (page 1 if it
 * is one, else Open Library – lib/book-cover.ts) → Kokoro chunk by chunk (waiting while
 * Balaur speaks) → ffmpeg joins a chapter into audio/NNN.mp3 → ffprobe reads its length. A book is listed once its first
 * chapter plays; a failure keeps the chapters already done, and Retry continues where it stopped.
 */

import { createHash } from 'crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import * as C from './constants.ts'
import { applyStructure, cleanLines, speechChunks, splitPages, type Chapter } from './book-text.ts'
import { runStructurePass } from './book-claude.ts'
import { findCover, type Download } from './book-cover.ts'
import {
  allBooks, bookDir, bookIdFor, isBookId, knownFingerprints, readBook, rememberFingerprint, writeBook, type Book, type BookChapter,
} from './books.ts'
import { PDFINFO_FIELD, WHITESPACE_RUN } from './patterns.ts'
import type { Runner } from './photo-edit-run.ts'

export interface PipelineDeps {
  readonly root: string
  readonly run: Runner
  readonly tts: (text: string) => Promise<Buffer | null>
  readonly voiceBusy: () => boolean
  /** Fetches the cover search and image from Open Library */
  readonly download: Download
  /** A server voice (Kokoro) is set up – without it a book would fail after Claude's pass */
  readonly ttsReady: () => boolean
  readonly onUpdate: (book: Book, firstPlayable: boolean) => void
  readonly model: string
  readonly sleep: (ms: number) => Promise<void>
}

export interface Pipeline {
  add(pdfPath: string, name: string): Promise<{ id: string } | { skipped: 'known' } | { error: string }>
  retry(id: string): boolean
  resume(): void
  /** Resolves once every queued book is done (or failed) */
  idle(): Promise<void>
}

const SOURCE = 'source.pdf'
const CHAPTERS = 'chapters'
const AUDIO = 'audio'
const WORK = 'work'
const COVER = 'cover.jpg'
const PDF_EXT = '.pdf'
const PAGE_BREAK = '\f'
const SENTENCE_ENDS: readonly string[] = ['.', '!', '?', ':']
const OPENING_TITLE = 'Opening'
const NO_VOICE = 'The server voice (Kokoro) is not set up – see docs/AUDIOBOOKS.md'
const NO_TEXT = 'No text in this PDF – it needs OCR (see docs/AUDIOBOOKS.md)'
const UNREADABLE = 'This PDF could not be read'
const COPY_FAILED = 'The book could not be saved'
const PASS_FAILED = "Claude's chapter pass failed"
const IN_PROGRESS: readonly Book['status'][] = ['queued', 'cleaning', 'rendering']

const pad = (n: number): string => String(n).padStart(C.CHAPTER_FILE_DIGITS, '0')
const chapterText = (root: string, id: string, i: number): string => join(bookDir(root, id), CHAPTERS, `${pad(i)}.txt`)
const sha256Of = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex')

/** "Title" and "Author" from pdfinfo output */
function pdfFields(stdout: string): Record<string, string> {
  return Object.fromEntries(stdout.split('\n').flatMap(line => {
    const m = line.trim().match(PDFINFO_FIELD)
    return m ? [[m[1]!, m[2]!.trim()]] : []
  }))
}

/** What is said for a chapter: its title first (like an audiobook), then its text */
function spoken(c: Chapter): string {
  if (c.title === OPENING_TITLE || c.title === '') return c.text
  const title = SENTENCE_ENDS.some(end => c.title.endsWith(end)) ? c.title : `${c.title}.`
  return `${title}\n\n${c.text}`
}

export function createPipeline(deps: PipelineDeps): Pipeline {
  const { root, run } = deps
  let chain: Promise<void> = Promise.resolve()
  const queued = new Set<string>()

  const save = (book: Book, firstPlayable = false): Book => {
    writeBook(root, book)
    deps.onUpdate(book, firstPlayable)
    return book
  }
  const fail = (book: Book, error: string, failedAt?: number): Book =>
    save({ ...book, status: 'failed', error, ...(failedAt === undefined ? {} : { failedAt }) })

  /** Marks the book failed; null for the caller to pass on */
  const failed = (book: Book, error: string): null => {
    fail(book, error)
    return null
  }

  const waitForQuiet = async (): Promise<void> => {
    if (!deps.voiceBusy()) return
    await deps.sleep(C.VOICE_WAIT_MS)
    return waitForQuiet()
  }

  const ttsWithRetry = async (text: string, triesLeft: number): Promise<Buffer | null> => {
    await waitForQuiet()
    const audio = await deps.tts(text)
    if (audio || triesLeft <= 0) return audio
    await deps.sleep(C.BOOK_TTS_RETRY_PAUSE_MS)
    return ttsWithRetry(text, triesLeft - 1)
  }

  /** Chunks of one chapter into work files; null if Kokoro failed */
  const renderChunks = async (chunks: readonly string[], i: number, work: string, files: string[]): Promise<string[] | null> => {
    const chunk = chunks[i]
    if (chunk === undefined) return files
    const audio = await ttsWithRetry(chunk, C.BOOK_TTS_RETRIES)
    if (!audio) return null
    const file = join(work, `${pad(i)}.mp3`)
    writeFileSync(file, audio)
    return renderChunks(chunks, i + 1, work, [...files, file])
  }

  /** One chapter: chunks → one mp3 → its length. The updated book, or null if it failed */
  const renderChapter = async (book: Book, n: number): Promise<Book | null> => {
    const dir = bookDir(root, book.id)
    const chapter = book.chapters[n]!
    const text = readFileSync(chapterText(root, book.id, n), 'utf8')
    const work = join(dir, WORK)
    rmSync(work, { recursive: true, force: true })
    mkdirSync(work, { recursive: true })
    mkdirSync(join(dir, AUDIO), { recursive: true })
    const files = await renderChunks(speechChunks(spoken({ title: chapter.title, text }), C.BOOK_CHUNK_CHARS), 0, work, [])
    if (!files) return null
    const list = join(work, 'list.txt')
    writeFileSync(list, files.map(f => `file '${f}'`).join('\n'))
    const audioName = `${pad(n)}.mp3`
    const out = join(dir, AUDIO, audioName)
    const joined = await run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', out], C.FFMPEG_TIMEOUT_MS)
    if (!joined.ok || !existsSync(out)) return null
    const probe = await run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out], C.FFMPEG_TIMEOUT_MS)
    const seconds = Number.parseFloat(probe.stdout)
    rmSync(work, { recursive: true, force: true })
    const done: BookChapter = { ...chapter, audio: audioName, ...(Number.isFinite(seconds) ? { seconds } : {}) }
    return { ...book, chapters: book.chapters.map((c, i) => (i === n ? done : c)) }
  }

  const renderFrom = async (book: Book, n: number): Promise<void> => {
    if (n >= book.chapters.length) {
      const { failedAt: _f, error: _e, ...rest } = book
      save({ ...rest, status: 'ready' })
      return
    }
    if (book.chapters[n]!.audio !== undefined) return renderFrom(book, n + 1)
    const next = await renderChapter(book, n)
    if (!next) {
      fail(book, `Kokoro stopped at chapter ${n + 1}`, n)
      return
    }
    return renderFrom(save(next, n === 0), n + 1)
  }

  /** pdftotext → cleanup → Claude → chapter files. The book in `rendering`, or null if it failed */
  const clean = async (book: Book): Promise<Book | null> => {
    const dir = bookDir(root, book.id)
    if (!deps.ttsReady()) return failed(book, NO_VOICE)
    save({ ...book, status: 'cleaning' })
    const text = await run(['pdftotext', '-layout', join(dir, SOURCE), '-'], C.PDF_TOOL_TIMEOUT_MS)
    if (!text.ok) return failed(book, UNREADABLE)
    const raw = text.stdout.endsWith(PAGE_BREAK) ? text.stdout.slice(0, -PAGE_BREAK.length) : text.stdout
    const pages = splitPages(raw)
    const chars = pages.join('').split(WHITESPACE_RUN).join('').length
    if (chars < pages.length * C.MIN_TEXT_CHARS_PER_PAGE) return failed(book, NO_TEXT)
    const lines = cleanLines(pages)
    const structure = await runStructurePass(lines, run, deps.model).catch(() => null)
    const chapters = structure ? applyStructure(lines, structure) : []
    if (chapters.length === 0) return failed(book, PASS_FAILED)
    rmSync(join(dir, CHAPTERS), { recursive: true, force: true })
    rmSync(join(dir, AUDIO), { recursive: true, force: true })
    mkdirSync(join(dir, CHAPTERS), { recursive: true })
    chapters.forEach((c, i) => writeFileSync(chapterText(root, book.id, i), c.text))
    const title = structure?.book?.title ?? book.title
    const author = structure?.book?.author ?? book.author
    await findCover({ run, download: deps.download, pdf: join(dir, SOURCE), out: join(dir, COVER), title, ...(author ? { author } : {}) })
    const { failedAt: _f, error: _e, ...rest } = { ...book, title, ...(author ? { author } : {}) }
    return save({ ...rest, status: 'rendering', chapters: chapters.map(c => ({ title: c.title, chars: c.text.length })) })
  }

  const hasChapterFiles = (book: Book): boolean =>
    book.chapters.length > 0 && book.chapters.every((_, i) => existsSync(chapterText(root, book.id, i)))

  const processBook = async (id: string): Promise<void> => {
    const book = readBook(root, id)
    if (!book) return
    const ready = hasChapterFiles(book) ? save({ ...book, status: 'rendering' }) : await clean(book)
    if (ready) await renderFrom(ready, 0)
  }

  const enqueue = (id: string): void => {
    if (queued.has(id)) return
    queued.add(id)
    chain = chain.then(() => processBook(id)).catch(() => {
      const book = readBook(root, id)
      if (book) fail(book, UNREADABLE)
    }).finally(() => { queued.delete(id) })
  }

  return {
    async add(pdfPath, name) {
      const sha = sha256Of(pdfPath)
      if (knownFingerprints(root).has(sha)) return { skipped: 'known' }
      const id = bookIdFor(sha)
      try {
        mkdirSync(bookDir(root, id), { recursive: true })
        copyFileSync(pdfPath, join(bookDir(root, id), SOURCE))
      } catch {
        return { error: COPY_FAILED }
      }
      rememberFingerprint(root, sha, name)
      const info = await run(['pdfinfo', join(bookDir(root, id), SOURCE)], C.PDF_TOOL_TIMEOUT_MS)
      const fields = info.ok ? pdfFields(info.stdout) : {}
      const fallback = name.toLowerCase().endsWith(PDF_EXT) ? name.slice(0, -PDF_EXT.length) : name
      save({
        id, sha256: sha, title: fields.Title || fallback, ...(fields.Author ? { author: fields.Author } : {}),
        added: new Date().toISOString(), status: 'queued', chapters: [],
      })
      enqueue(id)
      return { id }
    },
    retry(id) {
      const book = isBookId(id) ? readBook(root, id) : null
      if (!book || book.status !== 'failed') return false
      enqueue(id)
      return true
    },
    resume() {
      allBooks(root).filter(b => IN_PROGRESS.includes(b.status)).forEach(b => enqueue(b.id))
    },
    idle: () => chain,
  }
}
