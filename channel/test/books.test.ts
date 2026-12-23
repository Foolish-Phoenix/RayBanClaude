/**
 * Audiobooks: book records, listening positions, fingerprints and the read-only Windows books folder.
 */

import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  applyRedoRequests, applySampleRequests, markRedoDone, quietRequests, bookIdFor, bookVoice, cleanNarratorUpdate, cleanRedoRequests, deleteBook, fetchFromShare, isBookId, knownFingerprints, listBooks, listShare, mergePosition, parseShareListing,
  allBooks, readBook, rememberFingerprint, shareConfig, shareError, voicedPercent, chapterPercent, writeBook, type Book,
} from '../lib/books.ts'
import type { Runner } from '../lib/photo-edit-run.ts'

const root = (): string => mkdtempSync(join(tmpdir(), 'books-'))
const SHA = 'ab'.repeat(32)
const book = (over: Partial<Book> = {}): Book => ({
  id: bookIdFor(SHA), title: 'The Hobbit', sha256: SHA, added: '2026-12-15T10:00:00.000Z', status: 'rendering',
  chapters: [{ title: 'Chapter One', chars: 100 }, { title: 'Chapter Two', chars: 100 }], ...over,
})
const CFG = { share: '//192.168.1.85/Balaur Books', user: 'me', password: 'pw' }

describe('book records', () => {
  test('ids and bad ids', () => {
    expect(bookIdFor(SHA)).toBe('b-abababababab')
    expect(isBookId('b-abababababab')).toBe(true)
    expect(isBookId('../x')).toBe(false)
    expect(isBookId(42)).toBe(false)
  })

  test('a book is listed only once chapter 1 plays', () => {
    const dir = root()
    writeBook(dir, book())
    expect(listBooks(dir)).toEqual([])
    writeBook(dir, book({ chapters: [{ title: 'Chapter One', chars: 100, audio: '000.mp3', seconds: 12 }, { title: 'Chapter Two', chars: 100 }] }))
    expect(listBooks(dir).map(b => b.id)).toEqual(['b-abababababab'])
    expect(readBook(dir, 'b-abababababab')?.title).toBe('The Hobbit')
    expect(readBook(dir, '../etc')).toBeNull()
  })

  test('a failed book is listed so it can be retried or deleted', () => {
    const dir = root()
    writeBook(dir, book({ status: 'failed', chapters: [], error: 'No text in this PDF' }))
    expect(listBooks(dir).map(b => b.status)).toEqual(['failed'])
  })

  test('deleting a book that never played lets the same PDF be added again', () => {
    const dir = root()
    writeBook(dir, book({ status: 'failed', chapters: [] }))
    rememberFingerprint(dir, SHA, 'hobbit.pdf')
    deleteBook(dir, bookIdFor(SHA))
    expect(knownFingerprints(dir).has(SHA)).toBe(false)
  })

  test('positions: newer wins, garbage ignored', () => {
    const b = book({ position: { chapter: 1, seconds: 30, updated: '2026-12-15T12:00:00.000Z' } })
    expect(mergePosition(b, { chapter: 0, seconds: 5, updated: '2026-12-15T11:00:00.000Z' }).position?.seconds).toBe(30)
    expect(mergePosition(b, { chapter: 99, seconds: 5, updated: '2026-12-15T13:00:00.000Z' }).position?.chapter).toBe(1)
    expect(mergePosition(b, { chapter: 0, seconds: -1, updated: '2026-12-15T13:00:00.000Z' }).position?.seconds).toBe(30)
    expect(mergePosition(b, 'nope').position?.seconds).toBe(30)
    expect(mergePosition(b, { chapter: 0, seconds: 7.5, updated: '2026-12-15T13:00:00.000Z' }).position).toEqual(
      { chapter: 0, seconds: 7.5, updated: '2026-12-15T13:00:00.000Z' })
  })

  test('a known fingerprint is skipped', () => {
    const dir = root()
    writeBook(dir, book({ chapters: [{ title: 'One', chars: 1, audio: '000.mp3' }] }))
    rememberFingerprint(dir, SHA, 'hobbit.pdf')
    expect(knownFingerprints(dir).has(SHA)).toBe(true)
    expect(deleteBook(dir, bookIdFor(SHA))).toBe(true)
    expect(readBook(dir, bookIdFor(SHA))).toBeNull()
    expect(knownFingerprints(dir).has(SHA)).toBe(true)
    expect(deleteBook(dir, '../x')).toBe(false)
  })
})

describe('the Windows books folder', () => {
  test('share settings come from .env', () => {
    expect(shareConfig({ BOOKS_SHARE: CFG.share, BOOKS_SMB_USER: 'me', BOOKS_SMB_PASSWORD: 'pw' })).toEqual(CFG)
    expect(shareConfig({ BOOKS_SHARE: CFG.share })).toBeNull()
  })

  test('share listing parses PDFs only', () => {
    const out = [
      '  .                                   D        0  Sun Dec 14 22:00:00 2026',
      '  ..                                  D        0  Sun Dec 14 22:00:00 2026',
      '  desktop.ini                       AHS      282  Sun Dec 14 21:00:00 2026',
      '  Old Books                           D        0  Sun Dec 14 22:00:00 2026',
      '  notes.txt                           A       12  Sun Dec 14 22:00:00 2026',
      '  My Book.pdf                         A  1234567  Sun Dec 14 22:10:00 2026',
      '  Trailer Park Elves 1.mobi           A   535000  Sun Dec 14 22:11:00 2026',
      '  Dune.epub                           A   900000  Sun Dec 14 22:12:00 2026',
      '  ._hidden.pdf                        A      100  Sun Dec  7 22:10:00 2026',
      '',
      '\t\t61017087 blocks of size 4096. 1000 blocks available',
    ].join('\n')
    expect(parseShareListing(out)).toEqual([
      { name: 'My Book.pdf', size: 1234567 }, { name: 'Trailer Park Elves 1.mobi', size: 535000 }, { name: 'Dune.epub', size: 900000 },
    ])
  })

  test('share errors become a plain message', async () => {
    const failing = (detail: string): Runner => async () => ({ ok: false, stdout: '', detail })
    expect(await listShare(CFG, failing('session setup failed: NT_STATUS_LOGON_FAILURE'), '/x'))
      .toEqual({ error: 'The PC refused the sign-in – check BOOKS_SMB_USER/PASSWORD' })
    expect(await listShare(CFG, failing('Connection to DESKTOP failed (Error NT_STATUS_IO_TIMEOUT)'), '/x'))
      .toEqual({ error: "I can't reach the books folder on your PC – is it on?" })
    expect(shareError('NT_STATUS_INVALID_PARAMETER')).toBe("I can't reach the books folder on your PC – is it on?")
    expect(shareError('weird')).toBe('The books folder could not be read')
  })

  test('the password never goes on the command line', async () => {
    const seen: string[][] = []
    const run: Runner = async cmd => { seen.push([...cmd]); return { ok: true, stdout: '  a.pdf  A  10  Sun Dec 14 22:10:00 2026' } }
    expect(await listShare(CFG, run, '/auth')).toEqual({ files: [{ name: 'a.pdf', size: 10 }] })
    expect(await fetchFromShare(CFG, run, '/auth', 'a.pdf', '/tmp/a.pdf')).toBe(true)
    expect(await fetchFromShare(CFG, run, '/auth', 'b".pdf', '/tmp/b.pdf')).toBe(false)
    expect(await fetchFromShare(CFG, run, '/auth', 'a;get x.pdf server.ts;.pdf', '/tmp/c.pdf')).toBe(false)
    expect(seen.length).toBe(2)
    expect(seen.flat().join(' ')).not.toContain('pw')
    expect(seen[0]).toEqual(['smbclient', CFG.share, '-A', '/auth', '-c', 'ls'])
    expect(seen[1]).toEqual(['smbclient', CFG.share, '-A', '/auth', '-c', 'get "a.pdf" "/tmp/a.pdf"'])
  })
})

describe('the narrator', () => {
  test('a voice of its own, not a head\'s: af_nicole at 0.95 unless BOOK_VOICE / BOOK_SPEED say otherwise', () => {
    expect(bookVoice({})).toEqual({ voice: 'af_nicole', speed: 0.95 })
    expect(bookVoice({ BOOK_VOICE: 'af_sky+af_nicole', BOOK_SPEED: '0.9' })).toEqual({ voice: 'af_sky+af_nicole', speed: 0.9 })
    expect(bookVoice({ BOOK_VOICE: 'bad voice;rm', BOOK_SPEED: '9' })).toEqual({ voice: 'af_nicole', speed: 0.95 })
  })

  test('the dashboard changes Lyra\'s voice and speed through BOOK_VOICE / BOOK_SPEED; bad values are refused', () => {
    expect(cleanNarratorUpdate({ voice: 'af_sky+af_nicole', speed: 0.9 })).toEqual({ BOOK_VOICE: 'af_sky+af_nicole', BOOK_SPEED: '0.9' })
    expect(cleanNarratorUpdate({ voice: 'af_sky' })).toEqual({ BOOK_VOICE: 'af_sky' })
    expect(cleanNarratorUpdate({})).toEqual({})
    expect(cleanNarratorUpdate({ voice: 'x;rm' })).toBeNull()
    expect(cleanNarratorUpdate({ speed: 7 })).toBeNull()
    expect(cleanNarratorUpdate('af_sky')).toBeNull()
  })
})

describe('how much is voiced', () => {
  const three = book({ chapters: [{ title: 'One', chars: 100, audio: '000.mp3' }, { title: 'Two', chars: 300 }, { title: 'Three', chars: 600 }] })

  test('finished chapters by their length, plus the done share of the current one', () => {
    expect(voicedPercent(three)).toBe(10)
    expect(voicedPercent(three, { chapter: 1, done: 1, total: 2 })).toBe(25)
    expect(chapterPercent(3, 12)).toBe(25)
    expect(chapterPercent(12, 12)).toBe(100)
    expect(chapterPercent(13, 12)).toBe(100)
    expect(chapterPercent(1, 0)).toBe(0)
    expect(voicedPercent(three, { chapter: 1, done: 2, total: 2 })).toBe(40)
  })

  test('nothing voiced, no text, or every chapter done', () => {
    expect(voicedPercent(book())).toBe(0)
    expect(voicedPercent(book({ chapters: [] }))).toBe(0)
    expect(voicedPercent(book({ chapters: [{ title: 'One', chars: 100, audio: '000.mp3' }] }))).toBe(100)
  })
})

describe('voicing a book again from a tab (one-time requests shipped with the code)', () => {
  const chapters = [
    { title: 'Prologue', chars: 100, audio: '000.mp3', seconds: 10 },
    { title: 'Chapter 11', chars: 100, audio: 'held', held: true },
    { title: 'Chapter 14', chars: 100, audio: '002.mp3', seconds: 30 },
    { title: 'Chapter 15', chars: 100, audio: '003.mp3', seconds: 30 },
    { title: 'Chapter 16', chars: 100 },
  ]
  const setUp = (): string => {
    const dir = root()
    writeBook(dir, book({ title: 'Trailer Park Elves', status: 'ready', chapters, position: { chapter: 2, seconds: 40, updated: '2026-12-16T22:00:00.000Z' } }))
    mkdirSync(join(dir, bookIdFor(SHA), 'audio'), { recursive: true })
    ;['000', '002', '003'].forEach(n => writeFileSync(join(dir, bookIdFor(SHA), 'audio', `${n}.mp3`), 'x'))
    return dir
  }
  const REQUEST = [{ id: 'tpe-1', title: 'trailer park', fromTab: 2 }]

  test('tab 2 on loses its audio; earlier tabs, held chapters and the listening position stay; the book voices again', () => {
    const dir = setUp()
    expect(applyRedoRequests(dir, REQUEST)).toEqual(['Trailer Park Elves from tab 2'])
    const b = readBook(dir, bookIdFor(SHA))!
    expect(b.status).toBe('rendering')
    expect(b.chapters.map(c => c.audio)).toEqual(['000.mp3', 'held', undefined, undefined, undefined])
    expect(b.position?.chapter).toBe(2)
    const audio = join(dir, bookIdFor(SHA), 'audio')
    expect([existsSync(join(audio, '000.mp3')), existsSync(join(audio, '002.mp3')), existsSync(join(audio, '003.mp3'))]).toEqual([true, false, false])
  })

  test('a request is applied once, even across restarts', () => {
    const dir = setUp()
    applyRedoRequests(dir, REQUEST)
    writeBook(dir, { ...readBook(dir, bookIdFor(SHA))!, status: 'ready', chapters })
    expect(applyRedoRequests(dir, REQUEST)).toEqual([])
    expect(readBook(dir, bookIdFor(SHA))!.chapters[2].audio).toBe('002.mp3')
  })

  test('an "engine" request waits until books are read with that voice, then applies once', () => {
    const dir = setUp()
    const OMNI = [{ id: 'tpe-omni', title: 'trailer park', fromTab: 2, engine: 'omnivoice' }]
    expect(cleanRedoRequests(OMNI)).toEqual([{ id: 'tpe-omni', title: 'trailer park', fromTab: 2, engine: 'omnivoice' }])
    expect(applyRedoRequests(dir, OMNI, 'chatterbox')).toEqual([])
    expect(applyRedoRequests(dir, OMNI)).toEqual([])
    expect(readBook(dir, bookIdFor(SHA))!.chapters[2].audio).toBe('002.mp3')
    expect(applyRedoRequests(dir, OMNI, 'omnivoice')).toEqual(['Trailer Park Elves from tab 2'])
    expect(applyRedoRequests(dir, OMNI, 'omnivoice')).toEqual([])
  })

  test('"readBy" has the book read in the voice cast for that character from then on', () => {
    const dir = setUp()
    const REQ = [{ id: 'tpe-colton', title: 'trailer park', fromTab: 4, readBy: ' Colton ' }]
    expect(cleanRedoRequests(REQ)).toEqual([{ id: 'tpe-colton', title: 'trailer park', fromTab: 4, readBy: 'Colton' }])
    expect(cleanRedoRequests([{ id: 'x', title: 'a', fromTab: 1, readBy: 7 }])).toEqual([])
    expect(cleanRedoRequests([{ id: 'x', title: 'a', fromTab: 1, readBy: ' ' }])).toEqual([])
    applyRedoRequests(dir, REQ)
    const b = readBook(dir, bookIdFor(SHA))!
    expect(b.readBy).toBe('Colton')
    expect(b.narrator).toBe('Colton\'s voice')
    expect(b.chapters.map(c => c.audio)).toEqual(['000.mp3', 'held', '002.mp3', undefined, undefined])
  })

  test('"readBy": "narrator" gives a book back to the narrator\'s voice', () => {
    const dir = setUp()
    applyRedoRequests(dir, [{ id: 'tpe-colton', title: 'trailer park', fromTab: 4, readBy: 'Colton' }])
    expect(applyRedoRequests(dir, [{ id: 'tpe-back', title: 'trailer park', fromTab: 3, readBy: 'narrator' }])).toEqual(['Trailer Park Elves from tab 3, read by narrator\'s voice'])
    const b = readBook(dir, bookIdFor(SHA))!
    expect(b.readBy).toBeUndefined()
    expect(b.narrator).toBeUndefined()
    expect(b.chapters[2].audio).toBeUndefined()
  })

  test('a sample request makes a one-chapter book from its text, read by a character of another book in their cast voice', () => {
    const dir = setUp()
    writeFileSync(join(dir, bookIdFor(SHA), 'cast.json'), '{"characters":{"Colton":{"gender":"m","age":"adult","manner":"","lines":40,"voice":"m07"}}}')
    const REQ = [{ id: 'moby', sample: { title: 'Moby-Dick (sample)', from: 'trailer park', text: 'Call me Ishmael. Some years ago I went to sea.' }, readBy: 'Colton', engine: 'omnivoice' }]
    expect(applySampleRequests(dir, REQ, 'chatterbox')).toEqual([])
    expect(applySampleRequests(dir, REQ, 'omnivoice')).toEqual(['Moby-Dick (sample)'])
    const sample = allBooks(dir).find(b => b.title === 'Moby-Dick (sample)')!
    expect(sample).toMatchObject({ status: 'rendering', readBy: 'Colton', narrator: 'Colton\'s voice', chapters: [{ title: 'Moby-Dick (sample)', chars: 46 }] })
    expect(readFileSync(join(dir, sample.id, 'chapters', '000.txt'), 'utf8')).toBe('Call me Ishmael. Some years ago I went to sea.')
    expect(readFileSync(join(dir, sample.id, 'cast.json'), 'utf8')).toContain('"m07"')
    expect(applySampleRequests(dir, REQ, 'omnivoice')).toEqual([])
    // the book it borrows the voice from is not there: nothing made, asked again next time
    const other = root()
    expect(applySampleRequests(other, REQ, 'omnivoice')).toEqual([])
    expect(allBooks(other)).toEqual([])
    expect(applySampleRequests(dir, [{ id: 'bad', sample: { title: 'x', from: 'y', text: '' }, readBy: 'Colton' }], 'omnivoice')).toEqual([])
  })

  test('an unknown engine makes the request invalid', () => {
    expect(cleanRedoRequests([{ id: 'x', title: 'a', fromTab: 1, engine: 'robot' }])).toEqual([])
  })

  test('with "before", chapters voiced again since then stay', () => {
    const dir = setUp()
    const audio = join(dir, bookIdFor(SHA), 'audio')
    utimesSync(join(audio, '002.mp3'), new Date('2026-12-16T20:00:00Z'), new Date('2026-12-16T20:00:00Z'))
    utimesSync(join(audio, '003.mp3'), new Date('2026-12-17T01:00:00Z'), new Date('2026-12-17T01:00:00Z'))
    applyRedoRequests(dir, [{ id: 'retry', title: 'Trailer Park', fromTab: 2, before: '2026-12-16T23:52:00Z' }])
    expect(readBook(dir, bookIdFor(SHA))!.chapters.map(c => c.audio)).toEqual(['000.mp3', 'held', undefined, '003.mp3', undefined])
    expect([existsSync(join(audio, '002.mp3')), existsSync(join(audio, '003.mp3'))]).toEqual([false, true])
  })

  test('a "quiet" request keeps the audio and lists the voiced files from that tab, once', () => {
    const dir = setUp()
    const audio = join(dir, bookIdFor(SHA), 'audio')
    const QUIET = [{ id: 'tpe-quiet', title: 'trailer park', fromTab: 2, quiet: true }]
    expect(cleanRedoRequests(QUIET)).toEqual([{ id: 'tpe-quiet', title: 'trailer park', fromTab: 2, quiet: true }])
    expect(applyRedoRequests(dir, QUIET)).toEqual([])
    expect(readBook(dir, bookIdFor(SHA))!.status).toBe('ready')
    expect(quietRequests(dir, QUIET)).toEqual([{ id: 'tpe-quiet', title: 'Trailer Park Elves', files: [join(audio, '002.mp3'), join(audio, '003.mp3')], polish: true }])
    markRedoDone(dir, ['tpe-quiet'])
    expect(quietRequests(dir, QUIET)).toEqual([])
    expect(readBook(dir, bookIdFor(SHA))!.chapters.map(c => c.audio)).toEqual(chapters.map(c => c.audio))
  })

  test('a "quiet" request can leave out the polish (for chapters polished already)', () => {
    const dir = setUp()
    const BLIPS = [{ id: 'tpe-blips', title: 'trailer park', fromTab: 2, quiet: true, polish: false }]
    expect(quietRequests(dir, BLIPS).map(j => j.polish)).toEqual([false])
    expect(quietRequests(dir, [{ id: 'q2', title: 'trailer park', fromTab: 2, quiet: true }]).map(j => j.polish)).toEqual([true])
  })

  test('with "release", held chapters are voiced again too', () => {
    const dir = setUp()
    const ALL = [{ id: 'tpe-all', title: 'trailer park', fromTab: 1, release: true }]
    expect(cleanRedoRequests(ALL)).toEqual([{ id: 'tpe-all', title: 'trailer park', fromTab: 1, release: true }])
    applyRedoRequests(dir, ALL)
    const b = readBook(dir, bookIdFor(SHA))!
    expect(b.chapters.map(c => c.audio)).toEqual([undefined, undefined, undefined, undefined, undefined])
    expect(b.chapters.some(c => c.held === true)).toBe(false)
    expect(cleanRedoRequests([{ id: 'x', title: 'a', fromTab: 1, release: 'yes' }])).toEqual([])
  })

  test('with "toTab", chapters after it stay', () => {
    const dir = setUp()
    const SOME = [{ id: 'tpe-2-3', title: 'trailer park', fromTab: 2, toTab: 3, release: true }]
    expect(cleanRedoRequests(SOME)).toEqual([{ id: 'tpe-2-3', title: 'trailer park', fromTab: 2, toTab: 3, release: true }])
    applyRedoRequests(dir, SOME)
    expect(readBook(dir, bookIdFor(SHA))!.chapters.map(c => c.audio)).toEqual(['000.mp3', undefined, undefined, '003.mp3', undefined])
    expect(existsSync(join(dir, bookIdFor(SHA), 'audio', '003.mp3'))).toBe(true)
    expect(cleanRedoRequests([{ id: 'x', title: 'a', fromTab: 3, toTab: 2 }, { id: 'y', title: 'a', fromTab: 1, toTab: 1.5 }])).toEqual([])
  })

  test('with "hold", chapters not read yet wait (held) and voiced ones stay', () => {
    const dir = setUp()
    const HOLD = [{ id: 'tpe-hold', title: 'trailer park', fromTab: 4, hold: true }]
    expect(cleanRedoRequests(HOLD)).toEqual([{ id: 'tpe-hold', title: 'trailer park', fromTab: 4, hold: true }])
    applyRedoRequests(dir, HOLD)
    const b = readBook(dir, bookIdFor(SHA))!
    expect(b.chapters.map(c => c.audio)).toEqual(['000.mp3', 'held', '002.mp3', '003.mp3', 'held'])
    expect(b.chapters[4]!.held).toBe(true)
    expect(existsSync(join(dir, bookIdFor(SHA), 'audio', '003.mp3'))).toBe(true)
    expect(cleanRedoRequests([{ id: 'x', title: 'a', fromTab: 1, hold: 'yes' }])).toEqual([])
  })

  test('malformed requests and unknown titles change nothing', () => {
    expect(cleanRedoRequests([{ id: 'x', title: 'a', fromTab: 0 }, { id: 'y', title: '', fromTab: 3 }, { id: 'w', title: 'a', fromTab: 3, before: 'yesterday' }, 'z', null])).toEqual([])
    expect(cleanRedoRequests(null)).toEqual([])
    const dir = setUp()
    expect(applyRedoRequests(dir, [{ id: 'other', title: 'The Hobbit', fromTab: 2 }])).toEqual([])
    expect(readBook(dir, bookIdFor(SHA))!.status).toBe('ready')
  })
})
