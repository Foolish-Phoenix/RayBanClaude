/**
 * Audiobooks: what the channel's /books routes and book_* WebSocket messages do, with the pipeline and share faked.
 */

import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { byteRange, createBookService, type BookServiceDeps } from '../lib/book-service.ts'
import { bookIdFor, writeBook, type Book } from '../lib/books.ts'
import type { Pipeline } from '../lib/book-pipeline.ts'
import type { Runner } from '../lib/photo-edit-run.ts'

const UPLOAD = '0123456789abcdef'
const SHA = 'cd'.repeat(32)
const ID = bookIdFor(SHA)
const listed = (): Book => ({
  id: ID, title: 'Dune', sha256: SHA, added: '2026-12-15T10:00:00.000Z', status: 'ready',
  chapters: [{ title: 'One', chars: 10, audio: '000.mp3', seconds: 3 }],
})

function setup(over: Partial<BookServiceDeps> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'svc-'))
  const added: string[] = []
  const formats: string[] = []
  const sent: unknown[] = []
  const pipeline: Pipeline = {
    add: async (path, name, format) => { added.push(name); formats.push(format ?? 'pdf'); return existsSync(path) ? { id: ID } : { error: 'gone' } },
    retry: id => id === ID, retryWaiting: () => 0, resume: () => {}, idle: async () => {}, quiet: async files => files.length,
  }
  const deps: BookServiceDeps = {
    root, available: true, pipeline, env: () => ({}), run: async () => ({ ok: true, stdout: '' }),
    broadcast: m => { sent.push(m) }, ...over,
  }
  return { root, added, formats, sent, svc: createBookService(deps) }
}

const pdfPart = (text: string): Uint8Array => new TextEncoder().encode(text)

describe('uploads', () => {
  test('upload in parts adds a book', async () => {
    const { svc, added, root } = setup()
    expect(await svc.upload({ upload: UPLOAD, part: '0', last: null, name: null }, pdfPart('%PDF-1.7 first '))).toEqual({ ok: true })
    expect(await svc.upload({ upload: UPLOAD, part: '1', last: '1', name: 'Dune.pdf' }, pdfPart('second'))).toEqual({ id: ID })
    expect(added).toEqual(['Dune.pdf'])
    expect(readdirSync(join(root, '.uploads'))).toEqual([])
  })

  test('an EPUB is taken as an e-book; its bytes decide, not its name', async () => {
    const { svc, added, formats } = setup()
    const epub = new Uint8Array([0x50, 0x4b, 0x03, 0x04, ...new Array(26).fill(0x20), ...new TextEncoder().encode('mimetypeapplication/epub+zip')])
    await svc.upload({ upload: UPLOAD, part: '0', last: null, name: null }, epub)
    expect(await svc.upload({ upload: UPLOAD, part: '1', last: '1', name: 'Dune.epub' }, pdfPart('!'))).toEqual({ id: ID })
    expect(added).toEqual(['Dune.epub'])
    expect(formats).toEqual(['epub'])
    await svc.upload({ upload: UPLOAD, part: '0', last: null, name: null }, pdfPart('%PDF-1.7'))
    await expect(svc.upload({ upload: UPLOAD, part: '1', last: '1', name: 'Dune.docx' }, pdfPart('!'))).rejects.toThrow('Only PDF, EPUB or MOBI books')
  })

  test('a percent-encoded name (non-ASCII from the app) is decoded', async () => {
    const { svc, added } = setup()
    await svc.upload({ upload: UPLOAD, part: '0', last: null, name: null }, pdfPart('%PDF-1.7'))
    await svc.upload({ upload: UPLOAD, part: '1', last: '1', name: 'D%C3%BCne.pdf' }, pdfPart('!'))
    expect(added).toEqual(['Düne.pdf'])
  })

  test('bad uploads are refused', async () => {
    const { svc } = setup()
    await expect(svc.upload({ upload: '../x', part: '0', last: null, name: null }, pdfPart('%PDF'))).rejects.toThrow('Invalid upload')
    await expect(svc.upload({ upload: UPLOAD, part: '3', last: null, name: null }, pdfPart('%PDF'))).rejects.toThrow('Upload out of order')
    await svc.upload({ upload: UPLOAD, part: '0', last: null, name: null }, pdfPart('not a pdf'))
    await expect(svc.upload({ upload: UPLOAD, part: '1', last: '1', name: 'x.pdf' }, pdfPart('!'))).rejects.toThrow('Only PDF, EPUB or MOBI books')
    await svc.upload({ upload: UPLOAD, part: '0', last: null, name: null }, pdfPart('%PDF-1.7'))
    await expect(svc.upload({ upload: UPLOAD, part: '1', last: '1', name: 'notes.txt' }, pdfPart('!'))).rejects.toThrow('Only PDF, EPUB or MOBI books')
  })

  test('not on Linux everything is refused', async () => {
    const { svc } = setup({ available: false })
    expect(svc.list()).toEqual({ type: 'books', available: false, reason: 'Audiobooks need the Linux server', books: [] })
    await expect(svc.upload({ upload: UPLOAD, part: '0', last: null, name: null }, pdfPart('%PDF'))).rejects.toThrow('Audiobooks need the Linux server')
  })
})

describe('files', () => {
  test('audio supports byte ranges', () => {
    expect(byteRange('bytes=0-1', 10)).toEqual({ start: 0, end: 1 })
    expect(byteRange('bytes=4-', 10)).toEqual({ start: 4, end: 9 })
    expect(byteRange('bytes=4-99', 10)).toEqual({ start: 4, end: 9 })
    expect(byteRange('bytes=999999-', 10)).toBe('bad')
    expect(byteRange('bytes=5-2', 10)).toBe('bad')
    expect(byteRange('items=0-1', 10)).toBe('bad')
    expect(byteRange(null, 10)).toBeNull()
  })

  test('a range request answers 206 with Content-Range, a bad one 416', async () => {
    const { svc, root } = setup()
    writeBook(root, listed())
    mkdirSync(join(root, ID, 'audio'), { recursive: true })
    writeFileSync(join(root, ID, 'audio', '000.mp3'), 'abcdefghij')
    const part = svc.file(`${ID}/audio/000.mp3`, 'bytes=0-1')
    expect(part?.status).toBe(206)
    expect(part?.headers['Content-Range']).toBe('bytes 0-1/10')
    expect(await new Response(part?.body).text()).toBe('ab')
    const whole = svc.file(`${ID}/audio/000.mp3`, null)
    expect(whole?.status).toBe(200)
    expect(whole?.headers['Accept-Ranges']).toBe('bytes')
    expect(svc.file(`${ID}/audio/000.mp3`, 'bytes=999999-')?.status).toBe(416)
  })

  test('bad ids are refused', () => {
    const { svc } = setup()
    expect(svc.file('../x/cover.jpg', null)).toBeNull()
    expect(svc.file(`${ID}/audio/../book.json`, null)).toBeNull()
    expect(svc.file(`${ID}/source.pdf`, null)).toBeNull()
    expect(svc.retry('../x')).toBe('Unknown book')
    expect(svc.retry(ID)).toBeNull()
  })
})

describe('the books folder and positions', () => {
  test('books_check without a share setup answers with a plain message', async () => {
    const { svc } = setup()
    expect(await svc.check()).toEqual({ type: 'books_check_result', added: [], skipped: 0, error: 'The books folder is not set up – see docs/AUDIOBOOKS.md' })
  })

  test('books_check takes new PDFs from the folder and skips known names', async () => {
    const calls: string[][] = []
    const run: Runner = async cmd => {
      calls.push([...cmd])
      const command = cmd[cmd.length - 1] ?? ''
      if (command === 'ls') {
        return { ok: true, stdout: '  Dune.pdf  A  10  Sun Dec 14 22:10:00 2026\n  Old.pdf  A  10  Sun Dec 14 22:10:00 2026' }
      }
      writeFileSync(command.split('"')[3]!, '%PDF-1.7')
      return { ok: true, stdout: '' }
    }
    const env = () => ({ BOOKS_SHARE: '//pc/Balaur Books', BOOKS_SMB_USER: 'me', BOOKS_SMB_PASSWORD: 'secret' })
    const { svc, root, added } = setup({ run, env })
    writeFileSync(join(root, 'fingerprints.json'), JSON.stringify({ ['ef'.repeat(32)]: 'Old.pdf' }))
    expect(await svc.check()).toEqual({ type: 'books_check_result', added: [ID], skipped: 1 })
    expect(added).toEqual(['Dune.pdf'])
    expect(calls.flat().join(' ')).not.toContain('secret')
    expect(existsSync(join(root, '.smb-auth'))).toBe(false)
  })

  test('a folder check that hits an error answers instead of throwing', async () => {
    const env = () => ({ BOOKS_SHARE: '//pc/Balaur Books', BOOKS_SMB_USER: 'me', BOOKS_SMB_PASSWORD: 'secret' })
    const run: Runner = async () => { throw new Error('disk full') }
    const { svc } = setup({ run, env })
    expect((await svc.check()).error).toBe('The books folder could not be read')
  })

  test('a leftover sign-in file is removed at start', () => {
    const { svc, root } = setup()
    writeFileSync(join(root, '.smb-auth'), 'password=x')
    svc.start()
    expect(existsSync(join(root, '.smb-auth'))).toBe(false)
  })

  test('positions are saved', () => {
    const { svc, root } = setup()
    writeBook(root, listed())
    svc.position({ id: ID, chapter: 0, seconds: 2, updated: '2026-12-15T12:00:00.000Z' })
    expect(svc.list().books[0]?.position?.seconds).toBe(2)
  })

  test('delete removes a book and pushes the list', () => {
    const { svc, root, sent } = setup()
    writeBook(root, listed())
    expect(svc.remove(ID)).toBeNull()
    expect(svc.list().books).toEqual([])
    expect(sent.at(-1)).toEqual({ type: 'books', available: true, books: [] })
    expect(svc.remove('../x')).toBe('Unknown book')
  })
})
