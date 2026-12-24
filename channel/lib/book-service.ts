/**
 * Audiobooks in the channel: the /books routes (chunked PDF upload, cover and chapter audio with byte ranges for
 * AVPlayer streaming) and the book_* WebSocket messages (list, folder check, position, retry, delete). server.ts only
 * wires these to HTTP and the WebSocket; everything here is plain data, so it is tested without a running server.
 */

import { randomBytes } from 'crypto'
import { appendFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'fs'
import { join } from 'path'
import * as C from './constants.ts'
import {
  applyRedoRequests, applySampleRequests, markRedoDone, type RedoEngine, quietRequests, authFileText, deleteBook, fetchFromShare, isBookId, knownNames, listBooks, listShare, mergePosition, readBook, shareConfig,
  writeBook, type Book, type ShareFile,
} from './books.ts'
import type { Pipeline } from './book-pipeline.ts'
import { bookFormat, FORMAT_HEAD_BYTES, isBookName, type BookFormat } from './book-format.ts'
import { BOOK_AUDIO_FILE, BOOK_NAME_JUNK, BYTE_RANGE, UPLOAD_ID, UPLOAD_PART } from './patterns.ts'
import type { Runner } from './photo-edit-run.ts'
import { HttpError } from './validate.ts'

export type BooksList = { readonly type: 'books'; readonly available: boolean; readonly reason?: string; readonly books: readonly Book[] }
export type BooksCheckResult = { readonly type: 'books_check_result'; readonly added: readonly string[]; readonly skipped: number; readonly error?: string }
export type BooksWire = BooksList | BooksCheckResult | { readonly type: 'book_update'; readonly book: Book; readonly ready?: true }

export interface BookServiceDeps {
  readonly root: string
  readonly available: boolean
  readonly pipeline: Pipeline
  readonly env: () => Readonly<Record<string, string | undefined>>
  readonly run: Runner
  readonly broadcast: (m: BooksWire) => void
  /** One-time "voice again from tab N" requests shipped with the code (book-redo.json); applied on start */
  readonly redoRequests?: () => unknown
  /** The voice books are read with now – requests for another voice wait (books.ts RedoRequest.engine) */
  readonly engine?: () => RedoEngine
  readonly log?: (line: string) => void
}

/** An HTTP answer without the server's security headers (server.ts adds those) */
export interface FileAnswer {
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  readonly body: Blob | null
}

export interface UploadQuery {
  readonly upload: string | null
  readonly part: string | null
  readonly last: string | null
  readonly name: string | null
}

const NOT_LINUX = 'Audiobooks need the Linux server'
const NOT_SET_UP = 'The books folder is not set up – see docs/AUDIOBOOKS.md'
const UNKNOWN_BOOK = 'Unknown book'
const UNREADABLE_FOLDER = 'The books folder could not be read'
const BUSY = 'Already checking the books folder'
const INVALID_UPLOAD = 'Invalid upload'
const OUT_OF_ORDER = 'Upload out of order – start again'
const TOO_BIG = `Books up to ${C.MAX_BOOK_PDF_MB} MB`
const PART_TOO_BIG = 'Upload part too large'
const ONLY_BOOKS = 'Only PDF, EPUB or MOBI books'
const UPLOADS = '.uploads'
const AUTH_FILE = '.smb-auth'
const PART_EXT = '.part'
const BOOK_EXT = '.book'
const LAST = '1'
const COVER = 'cover.jpg'
const AUDIO = 'audio'
const PATH_SEPARATOR = '/'
const MIME_JPEG = 'image/jpeg'
const MIME_MP3 = 'audio/mpeg'

/** One byte range of a file of `size` bytes; null without a Range header, 'bad' when it can't be served */
export function byteRange(header: string | null, size: number): { start: number; end: number } | 'bad' | null {
  if (header === null) return null
  const m = header.trim().match(BYTE_RANGE)
  if (!m) return 'bad'
  const start = Number(m[1])
  const end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1)
  return start < size && start <= end ? { start, end } : 'bad'
}

/** The app percent-encodes names that are not plain ASCII (HTTP headers can't carry them) */
function decodedName(raw: string): string {
  try {
    return raw.includes('%') ? decodeURIComponent(raw) : raw
  } catch {
    return raw
  }
}

/** A book's file name for display: no paths or control characters, at most 120 characters, must end in .pdf, .epub,
 * .mobi, .azw or .azw3 */
function cleanName(raw: string | null): string | null {
  const name = decodedName(raw ?? '').replace(BOOK_NAME_JUNK, '').trim().slice(-C.MAX_BOOK_NAME_CHARS)
  return isBookName(name) ? name : null
}

export function createBookService(deps: BookServiceDeps) {
  const { root, pipeline } = deps
  const uploads = join(root, UPLOADS)
  const nextPart = new Map<string, number>()
  let checking = false

  const refuse = (status: number, message: string): never => { throw new HttpError(status, message) }
  const needLinux = (): void => { if (!deps.available) refuse(C.HTTP_NOT_IMPLEMENTED, NOT_LINUX) }
  const list = (): BooksList => (deps.available
    ? { type: 'books', available: true, books: listBooks(root) }
    : { type: 'books', available: false, reason: NOT_LINUX, books: [] })

  const formatOf = async (path: string): Promise<BookFormat | null> =>
    bookFormat(Buffer.from(await Bun.file(path).slice(0, FORMAT_HEAD_BYTES).arrayBuffer()))

  /** Takes a finished upload or folder download as a book, then removes the temporary file */
  const take = async (path: string, name: string): Promise<{ id: string } | { skipped: 'known' } | { error: string }> => {
    try {
      const format = await formatOf(path)
      if (!format) return { error: ONLY_BOOKS }
      return await pipeline.add(path, name, format)
    } finally {
      rmSync(path, { force: true })
    }
  }

  async function upload(q: UploadQuery, body: Uint8Array): Promise<{ ok: true } | { id: string } | { skipped: 'known' } | { error: string }> {
    needLinux()
    if (!q.upload || !UPLOAD_ID.test(q.upload) || !q.part || !UPLOAD_PART.test(q.part)) refuse(C.HTTP_BAD_REQUEST, INVALID_UPLOAD)
    const id = q.upload as string
    const part = Number(q.part)
    if (body.length > C.BOOK_UPLOAD_PART_BYTES) refuse(C.HTTP_PAYLOAD_TOO_LARGE, PART_TOO_BIG)
    if (part !== 0 && nextPart.get(id) !== part) refuse(C.HTTP_BAD_REQUEST, OUT_OF_ORDER)
    mkdirSync(uploads, { recursive: true })
    const file = join(uploads, id + PART_EXT)
    if (part === 0) writeFileSync(file, body, { mode: C.PRIVATE_FILE_MODE })
    else appendFileSync(file, body)
    if (statSync(file).size > C.MAX_BOOK_PDF_BYTES) {
      rmSync(file, { force: true })
      nextPart.delete(id)
      refuse(C.HTTP_PAYLOAD_TOO_LARGE, TOO_BIG)
    }
    nextPart.set(id, part + 1)
    if (q.last !== LAST) return { ok: true }
    nextPart.delete(id)
    const name = cleanName(q.name)
    const book = join(uploads, id + BOOK_EXT)
    renameSync(file, book)
    if (!name || !(await formatOf(book))) {
      rmSync(book, { force: true })
      refuse(C.HTTP_UNSUPPORTED_MEDIA, ONLY_BOOKS)
    }
    return take(book, name as string)
  }

  /** GET /books/<id>/cover.jpg or /books/<id>/audio/NNN.mp3 – nothing else in the book's folder */
  function file(rest: string, range: string | null): FileAnswer | null {
    if (!deps.available) return null
    const [id, first, second, extra] = rest.split(PATH_SEPARATOR)
    if (!isBookId(id) || extra !== undefined || !readBook(root, id)) return null
    const isCover = first === COVER && second === undefined
    const isAudio = first === AUDIO && second !== undefined && BOOK_AUDIO_FILE.test(second)
    if (!isCover && !isAudio) return null
    const path = isCover ? join(root, id, COVER) : join(root, id, AUDIO, second as string)
    if (!existsSync(path)) return null
    const blob = Bun.file(path)
    const type = isCover ? MIME_JPEG : MIME_MP3
    const r = byteRange(range, blob.size)
    if (r === 'bad') return { status: C.HTTP_RANGE_NOT_SATISFIABLE, headers: { 'Content-Range': `bytes */${blob.size}` }, body: null }
    if (r === null) return { status: C.HTTP_OK, headers: { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': String(blob.size) }, body: blob }
    return {
      status: C.HTTP_PARTIAL_CONTENT,
      headers: {
        'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': String(r.end - r.start + 1),
        'Content-Range': `bytes ${r.start}-${r.end}/${blob.size}`,
      },
      body: blob.slice(r.start, r.end + 1),
    }
  }

  const fetchAll = async (files: readonly ShareFile[], cfg: NonNullable<ReturnType<typeof shareConfig>>, auth: string, added: string[]): Promise<string[]> => {
    const [f, ...rest] = files
    if (!f) return added
    const dest = join(uploads, `share-${randomBytes(C.RANDOM_SUFFIX_BYTES).toString('hex')}${BOOK_EXT}`)
    const got = f.size <= C.MAX_BOOK_PDF_BYTES && await fetchFromShare(cfg, deps.run, auth, f.name, dest)
    const result = got && existsSync(dest) ? await take(dest, f.name) : null
    rmSync(dest, { force: true })
    return fetchAll(rest, cfg, auth, result && 'id' in result ? [...added, result.id] : added)
  }

  /** "Check for new books": new books (PDF, EPUB, MOBI) in the Windows folder (by name) are copied and added */
  async function check(): Promise<BooksCheckResult> {
    const answer = (added: readonly string[], skipped: number, error?: string): BooksCheckResult =>
      ({ type: 'books_check_result', added, skipped, ...(error ? { error } : {}) })
    if (!deps.available) return answer([], 0, NOT_LINUX)
    const cfg = shareConfig(deps.env())
    if (!cfg) return answer([], 0, NOT_SET_UP)
    if (checking) return answer([], 0, BUSY)
    checking = true
    mkdirSync(uploads, { recursive: true })
    const auth = join(root, AUTH_FILE)
    try {
      writeFileSync(auth, authFileText(cfg), { mode: C.PRIVATE_FILE_MODE })
      const listing = await listShare(cfg, deps.run, auth)
      if ('error' in listing) return answer([], 0, listing.error)
      const known = knownNames(root)
      const fresh = listing.files.filter(f => !known.has(f.name))
      const added = await fetchAll(fresh, cfg, auth, [])
      return answer(added, listing.files.length - fresh.length)
    } catch {
      return answer([], 0, UNREADABLE_FOLDER)
    } finally {
      rmSync(auth, { force: true })
      checking = false
    }
  }

  function position(m: Readonly<Record<string, unknown>>): void {
    const book = deps.available && isBookId(m.id) ? readBook(root, m.id) : null
    if (!book) return
    const merged = mergePosition(book, m)
    if (merged !== book) writeBook(root, merged)
  }

  function retry(id: unknown): string | null {
    if (!deps.available) return NOT_LINUX
    return isBookId(id) && pipeline.retry(id) ? null : UNKNOWN_BOOK
  }

  function remove(id: unknown): string | null {
    if (!deps.available) return NOT_LINUX
    if (!isBookId(id) || !deleteBook(root, id)) return UNKNOWN_BOOK
    deps.broadcast(list())
    return null
  }

  /** On start: half-finished uploads are dropped (the app sends them again), half-finished books continue */
  function start(): void {
    if (!deps.available) return
    rmSync(uploads, { recursive: true, force: true })
    rmSync(join(root, AUTH_FILE), { force: true }) // a sign-in file left by a crash
    const requests = deps.redoRequests?.() ?? null
    applyRedoRequests(root, requests, deps.engine?.()).forEach(t => deps.log?.(`📚 Voicing ${t} again`))
    applySampleRequests(root, requests, deps.engine?.()).forEach(t => deps.log?.(`📚 Voicing the sample ${t}`))
    quietRequests(root, requests).forEach(job => {
      void pipeline.quiet(job.files, job.polish).then(n => {
        markRedoDone(root, [job.id])
        deps.log?.(`📚 Silenced the pauses in ${n} of ${job.files.length} chapters of ${job.title}`)
      })
    })
    pipeline.resume()
  }

  return { list, upload, file, check, position, retry, remove, start }
}

export type BookService = ReturnType<typeof createBookService>
