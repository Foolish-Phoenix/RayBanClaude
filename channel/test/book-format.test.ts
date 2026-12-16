/**
 * Audiobooks: which kind of book a file is – by its bytes, never by its name alone.
 */

import { describe, expect, test } from 'bun:test'
import { bookFormat, ebookFields, isBookName, withoutBookExt } from '../lib/book-format.ts'

const pad = (n: number): Buffer => Buffer.alloc(n, 0x20)
const PDF = Buffer.from('%PDF-1.7\n...')
const EPUB = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), pad(26), Buffer.from('mimetypeapplication/epub+zip'), pad(10)])
const MOBI = Buffer.concat([pad(60), Buffer.from('BOOKMOBI'), pad(10)])

describe('book format', () => {
  test('PDF, EPUB and MOBI/AZW3 are told apart by their bytes', () => {
    expect(bookFormat(PDF)).toBe('pdf')
    expect(bookFormat(EPUB)).toBe('epub')
    expect(bookFormat(MOBI)).toBe('mobi')
  })

  test('anything else is refused: another zip, a text file, too few bytes', () => {
    const docx = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), pad(26), Buffer.from('[Content_Types].xml'), pad(10)])
    expect(bookFormat(docx)).toBeNull()
    expect(bookFormat(Buffer.from('hello'))).toBeNull()
    expect(bookFormat(Buffer.alloc(0))).toBeNull()
  })

  test('book names: the extensions taken, and the name without it', () => {
    expect(['Dune.pdf', 'Dune.EPUB', 'Elves 1.mobi', 'x.azw3', 'x.azw'].every(isBookName)).toBe(true)
    expect(['Dune.docx', '.pdf', 'pdf', 'Dune.pdf.exe'].some(isBookName)).toBe(false)
    expect(withoutBookExt('Trailer Park Elves.mobi')).toBe('Trailer Park Elves')
    expect(withoutBookExt('notes.txt')).toBe('notes.txt')
  })

  test('title and author from ebook-meta', () => {
    const out = 'Title               : Trailer Park Elves\nAuthor(s)           : Michael Dalton & Adam Lance [Dalton, Michael]\nLanguages           : eng\n'
    expect(ebookFields(out)).toEqual({ title: 'Trailer Park Elves', author: 'Michael Dalton & Adam Lance' })
    expect(ebookFields('Title               : Unknown\n')).toEqual({})
    expect(ebookFields('')).toEqual({})
  })
})
