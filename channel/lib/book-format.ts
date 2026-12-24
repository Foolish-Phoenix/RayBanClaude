/**
 * Audiobooks: which kind of book a file is. The bytes decide (a renamed file is refused), the name only has to end in
 * one of the extensions taken. EPUB and MOBI/AZW3 are turned into text by Calibre (`ebook-convert`, `ebook-meta`).
 */

import { AUTHOR_SORT, BOOK_FILE_EXT, BOOK_FILE_NAME, EBOOK_META_FIELD } from './patterns.ts'

export type BookFormat = 'pdf' | 'epub' | 'mobi'

const PDF_MAGIC = '%PDF'
const ZIP_MAGIC = 'PK\u0003\u0004'
const EPUB_MIMETYPE = 'mimetypeapplication/epub+zip'
const EPUB_MIMETYPE_AT = 30          // a valid EPUB stores "mimetype" uncompressed as its first zip entry
const MOBI_MAGIC = 'BOOKMOBI'        // MOBI, AZW and AZW3 (KF8) alike
const MOBI_MAGIC_AT = 60
const UNKNOWN_VALUE = 'Unknown'      // what ebook-meta prints for a missing title or author

/** Bytes this many from the start are enough to tell the formats apart */
export const FORMAT_HEAD_BYTES = 128

const textAt = (head: Buffer, at: number, length: number): string => head.subarray(at, at + length).toString('latin1')

export function bookFormat(head: Buffer): BookFormat | null {
  if (textAt(head, 0, PDF_MAGIC.length) === PDF_MAGIC) return 'pdf'
  if (textAt(head, 0, ZIP_MAGIC.length) === ZIP_MAGIC && textAt(head, EPUB_MIMETYPE_AT, EPUB_MIMETYPE.length) === EPUB_MIMETYPE) return 'epub'
  return textAt(head, MOBI_MAGIC_AT, MOBI_MAGIC.length) === MOBI_MAGIC ? 'mobi' : null
}

export const isBookName = (name: string): boolean => BOOK_FILE_NAME.test(name)

export const withoutBookExt = (name: string): string => name.replace(BOOK_FILE_EXT, '')

/** Title and author from `ebook-meta` output; Calibre's "Unknown" and its author sort form are dropped */
export function ebookFields(stdout: string): { title?: string; author?: string } {
  const fields = Object.fromEntries([...stdout.matchAll(EBOOK_META_FIELD)].map(m => [m[1]!, m[2]!]))
  const title = fields['Title']
  const author = fields['Author(s)']?.replace(AUTHOR_SORT, '')
  return {
    ...(title && title !== UNKNOWN_VALUE ? { title } : {}),
    ...(author && author !== UNKNOWN_VALUE ? { author } : {}),
  }
}
