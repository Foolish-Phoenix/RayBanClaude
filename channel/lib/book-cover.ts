/**
 * Audiobooks: the book's cover. An e-book's built-in cover comes first; page 1 of a PDF is used only when a picture
 * fills most of it (a real cover); otherwise the cover is looked up on Open Library by the title and author Claude read from the title page. Open
 * Library only learns the title and author. Nothing found → no cover.jpg, and the app shows its book icon.
 */

import { existsSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import * as C from './constants.ts'
import { PDFINFO_PAGE_SIZE, WHITESPACE_RUN } from './patterns.ts'
import type { BookInfo } from './book-text.ts'
import type { BookFormat } from './book-format.ts'
import type { Runner } from './photo-edit-run.ts'

const SEARCH_URL = 'https://openlibrary.org/search.json'
const COVER_URL = 'https://covers.openlibrary.org/b/id/'
const COVER_SIZE = '-L.jpg'
const COVER_BASE = 'cover'
const IMAGE_TYPE = 'image'
const FIRST_PAGE = '1'
const JPEG_START: readonly number[] = [0xff, 0xd8, 0xff]
const PNG_START: readonly number[] = [0x89, 0x50, 0x4e, 0x47]
// Columns of a `pdfimages -list` row: page num type width height color comp bpc enc interp object ID x-ppi y-ppi …
const COL = { page: 0, type: 2, width: 3, height: 4, xPpi: 12, yPpi: 13 } as const

/** Fetches a URL; the body, or null on any failure (the server's version has a timeout and a size limit) */
export type Download = (url: string) => Promise<Buffer | null>

/** The real Download: HTTPS GET with a timeout; null for an error status or a body over MAX_COVER_BYTES */
export const webDownload: Download = async url => {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(C.COVER_FETCH_TIMEOUT_MS), headers: { 'User-Agent': 'Balaur-audiobooks' } })
    if (!res.ok || Number(res.headers.get('content-length') ?? 0) > C.MAX_COVER_BYTES) return null
    const body = Buffer.from(await res.arrayBuffer())
    return body.length > C.MAX_COVER_BYTES ? null : body
  } catch {
    return null
  }
}

/** 'book': the PDF's page 1 or the e-book's own cover */
export type CoverSource = 'book' | 'online' | 'none'

/** Page 1's area in square inches from `pdfinfo` output, or null */
function pageArea(pdfinfo: string): number | null {
  const m = pdfinfo.match(PDFINFO_PAGE_SIZE)
  return m ? (Number(m[1]) / C.POINTS_PER_INCH) * (Number(m[2]) / C.POINTS_PER_INCH) : null
}

/** True when a picture on page 1 covers most of the page (`pdfimages -list -f 1 -l 1` and `pdfinfo` output) */
export function firstPageIsCover(imagesList: string, pdfinfo: string): boolean {
  const area = pageArea(pdfinfo)
  if (!area) return false
  return imagesList.split('\n').some(line => {
    const cols = line.trim().split(WHITESPACE_RUN)
    if (cols[COL.page] !== FIRST_PAGE || cols[COL.type] !== IMAGE_TYPE) return false
    const [w, h, x, y] = [COL.width, COL.height, COL.xPpi, COL.yPpi].map(i => Number(cols[i]))
    return [w, h, x, y].every(n => Number.isFinite(n) && n! > 0) && (w! / x!) * (h! / y!) >= area * C.COVER_PAGE_SHARE
  })
}

export function coverSearchUrl(info: BookInfo): string {
  const url = new URL(SEARCH_URL)
  url.searchParams.set('title', info.title ?? '')
  if (info.author) url.searchParams.set('author', info.author)
  url.searchParams.set('fields', 'cover_i')
  url.searchParams.set('limit', String(C.COVER_SEARCH_RESULTS))
  return url.toString()
}

/** The first positive whole cover id in an Open Library search answer, or null */
export function coverIdFrom(json: unknown): number | null {
  const docs = (json as { docs?: unknown } | null)?.docs
  if (!Array.isArray(docs)) return null
  const id = docs.map(d => (d as { cover_i?: unknown } | null)?.cover_i).find(c => Number.isInteger(c) && (c as number) > 0)
  return id === undefined ? null : id as number
}

const startsWith = (b: Buffer, start: readonly number[]): boolean => start.every((byte, i) => b[i] === byte)
export const isJpeg = (b: Buffer): boolean => startsWith(b, JPEG_START)
/** What an e-book may carry as its cover (the app reads either) */
export const isCoverImage = (b: Buffer): boolean => isJpeg(b) || startsWith(b, PNG_START)

function parsed(body: Buffer | null): unknown {
  try {
    return body ? JSON.parse(body.toString('utf8')) : null
  } catch {
    return null
  }
}

async function onlineCover(download: Download, info: BookInfo): Promise<Buffer | null> {
  if (!info.title) return null
  const id = coverIdFrom(parsed(await download(coverSearchUrl(info))))
  if (id === null) return null
  const image = await download(`${COVER_URL}${id}${COVER_SIZE}`)
  return image && isJpeg(image) ? image : null
}

export interface CoverJob extends BookInfo {
  readonly run: Runner
  readonly download: Download
  /** source.pdf, source.epub or source.mobi */
  readonly source: string
  readonly format: BookFormat
  /** Where cover.jpg goes */
  readonly out: string
}

/** Writes the cover to `out` (or removes an old one) and says where it came from */
/** The PDF's page 1 when it is a cover; true once written */
async function pdfCover(run: Runner, pdf: string, out: string): Promise<boolean> {
  const [info, images] = await Promise.all([
    run(['pdfinfo', pdf], C.PDF_TOOL_TIMEOUT_MS),
    run(['pdfimages', '-list', '-f', FIRST_PAGE, '-l', FIRST_PAGE, pdf], C.PDF_TOOL_TIMEOUT_MS),
  ])
  if (!info.ok || !images.ok || !firstPageIsCover(images.stdout, info.stdout)) return false
  const page = await run(['pdftoppm', '-f', FIRST_PAGE, '-l', FIRST_PAGE, '-jpeg', '-scale-to', String(C.BOOK_COVER_PX),
    '-singlefile', pdf, join(dirname(out), COVER_BASE)], C.PDF_TOOL_TIMEOUT_MS)
  return page.ok
}

/** An e-book's own cover via Calibre; true once written (an empty or odd file is removed) */
async function ebookCover(run: Runner, source: string, out: string): Promise<boolean> {
  const got = await run(['ebook-meta', source, `--get-cover=${out}`], C.PDF_TOOL_TIMEOUT_MS)
  const ok = got.ok && existsSync(out) && isCoverImage(readFileSync(out))
  if (!ok) rmSync(out, { force: true })
  return ok
}

/** Writes the cover to `out` (or removes an old one) and says where it came from */
export async function findCover(job: CoverJob): Promise<CoverSource> {
  const { run, source, out } = job
  const own = job.format === 'pdf' ? await pdfCover(run, source, out) : await ebookCover(run, source, out)
  if (own) return 'book'
  const image = await onlineCover(job.download, job).catch(() => null)
  if (image) {
    writeFileSync(out, image)
    return 'online'
  }
  rmSync(out, { force: true })
  return 'none'
}
