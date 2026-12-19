/**
 * Audiobooks: the cover – page 1 only when a picture fills it, else Open Library by title and author, else none.
 */

import { describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { coverIdFrom, coverSearchUrl, findCover, firstPageIsCover, isJpeg } from '../lib/book-cover.ts'
import type { Runner } from '../lib/photo-edit-run.ts'

const INFO = 'Title:          x\nPage size:      612 x 792 pts (letter)\nPages:          300\n'
const HEADER = 'page   num  type   width height color comp bpc  enc interp  object ID x-ppi y-ppi size ratio\n'
  + '--------------------------------------------------------------------------------------------\n'
// 8.5 × 11 in at 150 ppi: the whole page
const FULL = HEADER + '   1     0 image    1275  1650  rgb     3   8  jpeg   no         7  0   150   150  156K 2.7%\n'
// a 2 × 1 in logo
const SMALL = HEADER + '   1     0 image     300   150  rgb     3   8  jpeg   no         7  0   150   150  10K 2.7%\n'
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])

describe('page 1 as the cover', () => {
  test('a picture that fills page 1 is the cover', () => {
    expect(firstPageIsCover(FULL, INFO)).toBe(true)
  })

  test('a small picture, no picture, a soft mask or an unknown page size is not', () => {
    expect(firstPageIsCover(SMALL, INFO)).toBe(false)
    expect(firstPageIsCover(HEADER, INFO)).toBe(false)
    expect(firstPageIsCover(FULL.replace(' image ', ' smask '), INFO)).toBe(false)
    expect(firstPageIsCover(FULL, 'Pages: 3\n')).toBe(false)
  })
})

describe('Open Library', () => {
  test('the search asks for the title and author, encoded', () => {
    const url = new URL(coverSearchUrl({ title: 'Dune & Co', author: 'Frank Herbert' }))
    expect(url.origin).toBe('https://openlibrary.org')
    expect(url.searchParams.get('title')).toBe('Dune & Co')
    expect(url.searchParams.get('author')).toBe('Frank Herbert')
    expect(new URL(coverSearchUrl({ title: 'Dune' })).searchParams.has('author')).toBe(false)
  })

  test('the first result with a cover wins; anything else is no cover', () => {
    expect(coverIdFrom({ docs: [{}, { cover_i: 12345 }, { cover_i: 9 }] })).toBe(12345)
    expect(coverIdFrom({ docs: [{ cover_i: '../x' }, { cover_i: -1 }] })).toBeNull()
    expect(coverIdFrom({ docs: 'no' })).toBeNull()
    expect(coverIdFrom(null)).toBeNull()
  })

  test('only JPEG bytes are kept', () => {
    expect(isJpeg(JPEG)).toBe(true)
    expect(isJpeg(Buffer.from('<html>'))).toBe(false)
  })
})

interface Setup { out: string; ran: string[][]; asked: string[] }

function setup(images: string, answers: Record<string, Buffer | null>): Setup & { cover: () => Promise<string> } {
  const out = join(mkdtempSync(join(tmpdir(), 'cover-')), 'cover.jpg')
  const ran: string[][] = []
  const asked: string[] = []
  const run: Runner = async cmd => {
    ran.push([...cmd])
    const stdout: Record<string, string> = { pdfinfo: INFO, pdfimages: images, pdftoppm: '' }
    return { ok: true, stdout: stdout[cmd[0]!] ?? '' }
  }
  const download = async (url: string): Promise<Buffer | null> => {
    asked.push(url)
    const key = Object.keys(answers).find(k => url.includes(k))
    return key === undefined ? null : answers[key]!
  }
  return { out, ran, asked, cover: () => findCover({ run, download, source: '/books/x/source.pdf', format: 'pdf', out, title: 'Dune', author: 'Frank Herbert' }) }
}

describe('finding the cover', () => {
  test('page 1 is used when it is the cover, without going online', async () => {
    const s = setup(FULL, {})
    expect(await s.cover()).toBe('book')
    expect(s.ran.some(c => c[0] === 'pdftoppm')).toBe(true)
    expect(s.asked).toEqual([])
  })

  test('otherwise the cover comes from Open Library', async () => {
    const s = setup(SMALL, { 'search.json': Buffer.from(JSON.stringify({ docs: [{ cover_i: 777 }] })), '/b/id/777-L.jpg': JPEG })
    expect(await s.cover()).toBe('online')
    expect(readFileSync(s.out)).toEqual(JPEG)
    expect(s.ran.some(c => c[0] === 'pdftoppm')).toBe(false)
  })

  test('no result, no JPEG or no network: no cover, and an old one is removed', async () => {
    const none = setup(SMALL, { 'search.json': Buffer.from('{"docs":[]}') })
    expect(await none.cover()).toBe('none')
    const html = setup(SMALL, { 'search.json': Buffer.from('{"docs":[{"cover_i":5}]}'), '/b/id/5-L.jpg': Buffer.from('<html>') })
    expect(await html.cover()).toBe('none')
    expect(existsSync(html.out)).toBe(false)
    const offline = setup(SMALL, {})
    expect(await offline.cover()).toBe('none')
  })
})

describe('e-book covers', () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2])

  const ebook = (written: Buffer | null, answers: Record<string, Buffer | null> = {}) => {
    const out = join(mkdtempSync(join(tmpdir(), 'cover-')), 'cover.jpg')
    const ran: string[][] = []
    const asked: string[] = []
    const run: Runner = async cmd => {
      ran.push([...cmd])
      if (cmd[0] === 'ebook-meta' && written) writeFileSync(out, written)
      return { ok: true, stdout: '' }
    }
    const download = async (url: string): Promise<Buffer | null> => {
      asked.push(url)
      const key = Object.keys(answers).find(k => url.includes(k))
      return key === undefined ? null : answers[key]!
    }
    return { out, ran, asked, cover: () => findCover({ run, download, source: '/b/source.mobi', format: 'mobi', out, title: 'Trailer Park Elves' }) }
  }

  test("the e-book's own cover is used (JPEG or PNG), without going online", async () => {
    const e = ebook(PNG)
    expect(await e.cover()).toBe('book')
    expect(e.ran[0]).toEqual(['ebook-meta', '/b/source.mobi', `--get-cover=${e.out}`])
    expect(e.asked).toEqual([])
  })

  test('no cover inside: Open Library, and a junk file is not kept', async () => {
    const e = ebook(Buffer.from('junk'), { 'search.json': Buffer.from('{"docs":[{"cover_i":8}]}'), '/b/id/8-L.jpg': JPEG })
    expect(await e.cover()).toBe('online')
    expect(readFileSync(e.out)).toEqual(JPEG)
    expect(e.ran.some(c => c[0] === 'pdfimages')).toBe(false)
  })
})
