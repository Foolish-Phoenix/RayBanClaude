/**
 * Audiobooks: the pipeline from a PDF to chapter audio, with every program faked.
 */

import { describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { createPipeline, VOICE_OFFLINE, type PipelineDeps } from '../lib/book-pipeline.ts'
import { allBooks, applySampleRequests, listBooks, readBook, redoFrom, writeBook, type Book } from '../lib/books.ts'
import type { Runner } from '../lib/photo-edit-run.ts'
import { BOOK_VOICE_POLISH, CAST_PIECE_FILTER } from '../lib/constants.ts'
import type { BankVoice } from '../lib/book-cast.ts'
import type { Labels } from '../lib/book-labels.ts'

const PAGES = 8
const body = (n: number): string => `Page ${n} begins. ` + 'This is a sentence of the book that goes on for a while so the page has real text in it. '.repeat(3)
const PAGE_TEXT = Array.from({ length: PAGES }, (_, i) =>
  [i === 0 ? 'Chapter One' : i === 4 ? 'Chapter Two' : '', body(i + 1), String(i + 1)].join('\n')).join('\f')
const STRUCTURE = (stdin: string): string => {
  const lines = stdin.split('\n').filter(l => l.startsWith('L'))
  const at = (title: string): number => Number(lines.find(l => l.endsWith(`: ${title}`))?.match(/^L(\d+)/)?.[1])
  return JSON.stringify({
    chapters: [{ line: at('Chapter One'), title: 'Chapter One' }, { line: at('Chapter Two'), title: 'Chapter Two' }], skip: [], footnoteMarkers: false,
    book: { title: 'The Hobbit', author: 'J. R. R. Tolkien' },
  })
}

interface Fake { pauses: number; deps: PipelineDeps; ran: string[]; updates: [Book, boolean][]; sleeps: number[]; ttsCalls: string[]; asked: string[] }

function fake(over: Partial<PipelineDeps> = {}, pdftotext = PAGE_TEXT): Fake {
  const ran: string[] = []
  const updates: [Book, boolean][] = []
  const sleeps: number[] = []
  const ttsCalls: string[] = []
  const asked: string[] = []
  const pauses = { n: 0 }
  const run: Runner = async (cmd, _ms, stdin) => {
    ran.push(cmd[0]!)
    const answers: Record<string, () => string> = {
      pdfinfo: () => 'Title:          Microsoft Word - hobbit_final.docx\nPages:          8\nPage size:      612 x 792 pts\n',
      pdfimages: () => '',
      pdftotext: () => pdftotext,
      claude: () => STRUCTURE(stdin ?? ''),
      pdftoppm: () => '',
      'ebook-meta': () => cmd.length === 2 ? 'Title               : Trailer Park Elves\nAuthor(s)           : Michael Dalton & Adam Lance [Dalton, Michael]\n' : '',
      'ebook-convert': () => { writeFileSync(cmd[2]!, pdftotext.split('\f').join('\n\n')); return '' },
      ffmpeg: () => { if (cmd.includes('lavfi')) pauses.n += 1; writeFileSync(cmd[cmd.length - 1]!, 'mp3'); return '' },
      ffprobe: () => '12.5\n',
    }
    return { ok: true, stdout: answers[cmd[0]!]?.() ?? '' }
  }
  const deps: PipelineDeps = {
    root: mkdtempSync(join(tmpdir(), 'pipeline-')), run, model: 'sonnet',
    tts: async text => { ttsCalls.push(text); return Buffer.from('mp3') },
    voiceBusy: () => false,
    download: async url => { asked.push(url); return null },
    ttsReady: () => true,
    ebookReady: () => true,
    narrator: () => 'Lyra',
    onUpdate: (book, first) => { updates.push([book, first]) },
    sleep: async ms => { sleeps.push(ms) },
    ...over,
  }
  return { get pauses() { return pauses.n }, deps, ran, updates, sleeps, ttsCalls, asked }
}

const pdf = (content = 'pdf bytes'): string => {
  const path = join(mkdtempSync(join(tmpdir(), 'pdf-')), 'hobbit.pdf')
  writeFileSync(path, content)
  return path
}

describe('book pipeline', () => {
  test('a book goes from PDF to playable chapters', async () => {
    const f = fake()
    const p = createPipeline(f.deps)
    const added = await p.add(pdf(), 'hobbit.pdf')
    await p.idle()
    const id = (added as { id: string }).id
    const book = readBook(f.deps.root, id)!
    expect(book.status).toBe('ready')
    expect(book.title).toBe('The Hobbit')
    expect(book.author).toBe('J. R. R. Tolkien')
    expect(book.chapters.map(c => c.title)).toEqual(['Chapter One', 'Chapter Two'])
    expect(book.chapters.every(c => c.audio !== undefined && c.seconds === 12.5)).toBe(true)
    expect(f.updates.filter(([, first]) => first).length).toBe(1)
    expect(listBooks(f.deps.root).length).toBe(1)
    expect(f.ttsCalls[0]?.startsWith('Chapter One.')).toBe(true)
    expect(f.asked.some(u => u.includes('openlibrary.org') && u.includes('Hobbit'))).toBe(true)
    expect(book.narrator).toBe('Lyra')
    expect(f.pauses).toBeGreaterThan(0)
  })

  test('the voiced share climbs while chapters are read and is gone once the book is ready', async () => {
    const f = fake()
    const p = createPipeline(f.deps)
    const added = await p.add(pdf(), 'hobbit.pdf')
    await p.idle()
    const shares = f.updates.flatMap(([b]) => (b.progress === undefined ? [] : [b.progress]))
    expect(shares.length).toBeGreaterThan(1)
    expect(shares).toEqual([...shares].sort((a, b) => a - b))
    expect(shares.at(-1)).toBe(100)
    expect(readBook(f.deps.root, (added as { id: string }).id)!.progress).toBeUndefined()
    // the chapter being read has its own share too, and it is gone once the book is ready
    const inChapter = f.updates.flatMap(([b]) => (b.chapterProgress === undefined ? [] : [b.chapterProgress]))
    expect(inChapter.length).toBeGreaterThan(0)
    expect(inChapter.every(n => n >= 0 && n <= 100)).toBe(true)
    expect(readBook(f.deps.root, (added as { id: string }).id)!.chapterProgress).toBeUndefined()
  })

  test('a listening position the app saves while a chapter is voiced is kept', async () => {
    const at = { root: '', id: '' }
    const later = { chapter: 1, seconds: 30, updated: '2099-01-01T00:00:00.000Z' }
    const f = fake({
      tts: async () => {
        const book = at.id ? readBook(at.root, at.id) : null
        if (book && !book.position) writeBook(at.root, { ...book, position: later })
        return Buffer.from('mp3')
      },
    })
    at.root = f.deps.root
    const p = createPipeline(f.deps)
    const added = await p.add(pdf(), 'hobbit.pdf')
    at.id = (added as { id: string }).id
    await p.idle()
    expect(readBook(f.deps.root, at.id)!.position).toEqual(later)
  })

  test('a MOBI book is read by Calibre, with its own title and author', async () => {
    const f = fake()
    const p = createPipeline(f.deps)
    const added = await p.add(pdf('mobi bytes'), 'Trailer Park Elves 1.mobi', 'mobi')
    await p.idle()
    const book = readBook(f.deps.root, (added as { id: string }).id)!
    expect(book.status).toBe('ready')
    expect(book.format).toBe('mobi')
    expect(book.chapters.map(c => c.title)).toEqual(['Chapter One', 'Chapter Two'])
    expect(f.ran).toContain('ebook-convert')
    expect(f.ran).not.toContain('pdftotext')
  })

  test('an e-book without Calibre on the server stops with a clear reason', async () => {
    const f = fake({ ebookReady: () => false })
    const p = createPipeline(f.deps)
    const added = await p.add(pdf('epub bytes'), 'Dune.epub', 'epub')
    await p.idle()
    const book = readBook(f.deps.root, (added as { id: string }).id)!
    expect(book.status).toBe('failed')
    expect(book.title).toBe('Dune')
    expect(book.error).toContain('Calibre')
    expect(f.ran).not.toContain('claude')
  })

  test('scanned PDF fails before Claude is asked', async () => {
    const f = fake({}, '\f\f\f')
    const p = createPipeline(f.deps)
    const added = await p.add(pdf(), 'scan.pdf')
    await p.idle()
    const book = readBook(f.deps.root, (added as { id: string }).id)!
    expect(book.status).toBe('failed')
    expect(book.error?.startsWith('No text in this PDF')).toBe(true)
    expect(f.ran).not.toContain('claude')
  })

  test('without a server voice the book fails before Claude is asked', async () => {
    const f = fake({ ttsReady: () => false })
    const p = createPipeline(f.deps)
    const added = await p.add(pdf(), 'hobbit.pdf')
    await p.idle()
    const book = readBook(f.deps.root, (added as { id: string }).id)!
    expect(book.status).toBe('failed')
    expect(book.error).toContain('Kokoro')
    expect(f.ran).not.toContain('claude')
  })

  test('rendering waits while Balaur speaks', async () => {
    let checks = 0
    let sleepsBeforeTts = -1
    const f = fake()
    f.deps = {
      ...f.deps,
      voiceBusy: () => { checks += 1; return checks <= 3 },
      tts: async () => { if (sleepsBeforeTts < 0) sleepsBeforeTts = f.sleeps.length; return Buffer.from('mp3') },
    }
    const p = createPipeline(f.deps)
    await p.add(pdf(), 'hobbit.pdf')
    await p.idle()
    expect(sleepsBeforeTts).toBeGreaterThanOrEqual(3)
  })

  test('a failure keeps done chapters and retry continues', async () => {
    let failing = true
    const f = fake()
    f.deps = { ...f.deps, tts: async text => (failing && text.startsWith('Chapter Two') ? null : Buffer.from('mp3')) }
    const p = createPipeline(f.deps)
    const id = ((await p.add(pdf(), 'hobbit.pdf')) as { id: string }).id
    await p.idle()
    const failed = readBook(f.deps.root, id)!
    expect(failed.status).toBe('failed')
    expect(failed.failedAt).toBe(1)
    expect(failed.error).toBe('Kokoro stopped at chapter 2')
    expect(failed.chapters[0]?.audio).toBeDefined()
    failing = false
    const claudeRuns = f.ran.filter(c => c === 'claude').length
    expect(p.retry(id)).toBe(true)
    await p.idle()
    expect(readBook(f.deps.root, id)?.status).toBe('ready')
    expect(f.ran.filter(c => c === 'claude').length).toBe(claudeRuns)
  })

  test("Chatterbox's WAV stays lossless until the chapter is joined and encoded once", async () => {
    const f = fake()
    const wav = Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVEfmt '), Buffer.alloc(16)])
    const encodes: string[][] = []
    const joins: string[][] = []
    const run = f.deps.run
    f.deps = {
      ...f.deps,
      tts: async () => wav,
      run: async (cmd, ms, stdin, cwd) => {
        if (cmd[0] === 'ffmpeg' && cmd.some(a => a.endsWith('.wav'))) encodes.push([...cmd])
        if (cmd[0] === 'ffmpeg' && cmd.includes('concat')) joins.push([...cmd])
        return run(cmd, ms, stdin, cwd)
      },
    }
    const p = createPipeline(f.deps)
    const id = ((await p.add(pdf(), 'hobbit.pdf')) as { id: string }).id
    await p.idle()
    expect(readBook(f.deps.root, id)?.status).toBe('ready')
    expect(encodes.length).toBeGreaterThan(0)
    // the piece stays lossless (FLAC); the chapter is encoded to MP3 once, as a whole, so its joins never blip
    expect(encodes[0]).toContain('flac')
    expect(encodes[0]![encodes[0]!.indexOf('-af') + 1]).toBe(BOOK_VOICE_POLISH)
    expect(encodes[0]![encodes[0]!.length - 1]!.endsWith('.flac')).toBe(true)
    expect(joins.length).toBeGreaterThan(0)
    expect(joins[0]).toContain('libmp3lame')
    expect(joins[0]).not.toContain('copy')
  })

  test("a voice's finishing filter goes on the whole chapter as it is joined (velvet's words trail off)", async () => {
    const f = fake()
    const joins: string[][] = []
    const run = f.deps.run
    f.deps = {
      ...f.deps,
      voiceStyle: () => ({ chunkChars: 650, levels: false, polish: false, finish: '[0:a]aecho=1.0:0.95:9|17|26:0.10|0.06|0.035[out]' }),
      run: async (cmd, ms, stdin, cwd) => {
        if (cmd[0] === 'ffmpeg' && cmd.includes('concat')) joins.push([...cmd])
        return run(cmd, ms, stdin, cwd)
      },
    }
    const p = createPipeline(f.deps)
    await p.add(pdf(), 'hobbit.pdf')
    await p.idle()
    expect(joins.length).toBeGreaterThan(0)
    expect(joins[0]![joins[0]!.indexOf('-filter_complex') + 1]).toBe('[0:a]aecho=1.0:0.95:9|17|26:0.10|0.06|0.035[out]')
    expect(joins[0]![joins[0]!.indexOf('-map') + 1]).toBe('[out]')
  })

  /** 24 kHz 16-bit mono WAV: a second of tone, a second of faint whisper (about −55 dBFS), a second of tone */
  const whisperingTake = (): Buffer => {
    const rate = 24000
    const samples = Array.from({ length: rate * 3 }, (_, i) => (i >= rate && i < rate * 2
      ? (i % 3 === 0 ? 60 : -60) : Math.round(8000 * Math.sin(2 * Math.PI * 200 * i / rate))))
    const data = Buffer.alloc(samples.length * 2)
    samples.forEach((v, i) => data.writeInt16LE(v, i * 2))
    const head = Buffer.alloc(44)
    head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(36 + data.length, 4); head.write('WAVE', 8, 'latin1')
    head.write('fmt ', 12, 'latin1'); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22)
    head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34)
    head.write('data', 36, 'latin1'); head.writeUInt32LE(data.length, 40)
    return Buffer.concat([head, data])
  }
  const whisperAt = (wav: Buffer, seconds: number): number => wav.readInt16LE(44 + Math.round(seconds * 24000) * 2)

  test("the pauses in Chatterbox's takes are silenced before they are encoded", async () => {
    const f = fake()
    const encoded: Buffer[] = []
    const run = f.deps.run
    f.deps = {
      ...f.deps,
      tts: async () => whisperingTake(),
      run: async (cmd, ms, stdin, cwd) => {
        const wav = cmd[0] === 'ffmpeg' ? cmd.find(a => a.endsWith('.wav')) : undefined
        if (wav) encoded.push(readFileSync(wav))
        return run(cmd, ms, stdin, cwd)
      },
    }
    const p = createPipeline(f.deps)
    await p.add(pdf(), 'hobbit.pdf')
    await p.idle()
    expect(encoded.length).toBeGreaterThan(0)
    expect(whisperAt(encoded[0]!, 1.5)).toBe(0)
    expect(whisperAt(encoded[0]!, 0.5)).toBe(whisperAt(whisperingTake(), 0.5))
  })

  test('a finished chapter file has its pauses silenced in place', async () => {
    const f = fake()
    const dir = mkdtempSync(join(tmpdir(), 'quiet-'))
    const chapter = join(dir, '016.mp3')
    writeFileSync(chapter, 'old mp3')
    const encoded: Buffer[] = []
    const polished: string[] = []
    f.deps = {
      ...f.deps,
      run: async cmd => {
        const out = cmd[cmd.length - 1]!
        if (out.endsWith('.wav')) writeFileSync(out, whisperingTake())
        else {
          polished.push(cmd.includes('-af') ? cmd[cmd.indexOf('-af') + 1]! : '')
          encoded.push(readFileSync(cmd[cmd.indexOf('-i') + 1]!))
          writeFileSync(out, 'new mp3')
        }
        return { ok: true, stdout: '' }
      },
    }
    const p = createPipeline(f.deps)
    expect(await p.quiet([chapter, join(dir, 'missing.mp3')])).toBe(1)
    expect(readFileSync(chapter, 'utf8')).toBe('new mp3')
    expect(whisperAt(encoded[0]!, 1.5)).toBe(0)
    expect(polished).toEqual([BOOK_VOICE_POLISH])
    writeFileSync(chapter, 'old mp3')
    expect(await p.quiet([chapter], false)).toBe(1)
    expect(polished).toEqual([BOOK_VOICE_POLISH, ''])
  })

  test('with the PC off a book waits and carries on when retryWaiting finds it on', async () => {
    let pcOn = false
    const f = fake()
    f.deps = { ...f.deps, tts: async () => (pcOn ? Buffer.from('mp3') : null), voiceOffline: () => !pcOn, voiceLabel: () => 'Chatterbox' }
    const p = createPipeline(f.deps)
    const id = ((await p.add(pdf(), 'hobbit.pdf')) as { id: string }).id
    await p.idle()
    const waiting = readBook(f.deps.root, id)!
    expect(waiting.status).toBe('failed')
    expect(waiting.error).toBe(VOICE_OFFLINE)
    expect(waiting.failedAt).toBe(0)
    pcOn = true
    expect(p.retryWaiting()).toBe(1)
    await p.idle()
    expect(readBook(f.deps.root, id)?.status).toBe('ready')
    expect(p.retryWaiting()).toBe(0)
  })

  test('a voice error with the PC on names the voice and the reason, and is retried by retryWaiting too', async () => {
    let pcFixed = false
    const f = fake()
    f.deps = { ...f.deps, tts: async () => (pcFixed ? Buffer.from('mp3') : null), voiceOffline: () => false,
      voiceLabel: () => 'Chatterbox', voiceProblem: () => 'the PC answered HTTP 500' }
    const p = createPipeline(f.deps)
    const id = ((await p.add(pdf(), 'hobbit.pdf')) as { id: string }).id
    await p.idle()
    expect(readBook(f.deps.root, id)?.error).toBe('Chatterbox stopped at chapter 1 – the PC answered HTTP 500')
    pcFixed = true
    expect(p.retryWaiting()).toBe(1)
    await p.idle()
    expect(readBook(f.deps.root, id)?.status).toBe('ready')
  })

  test('a voice without levels (OmniVoice) reads a rated quote in one piece with its sentence, in longer pieces', async () => {
    const quoted = PAGE_TEXT.replace('Page 1 begins.', '“Chastity restored it,” Crystal said. Page 1 begins.')
    const f = fake({}, quoted)
    const texts: string[] = []
    const tts = f.deps.tts
    f.deps = {
      ...f.deps,
      tts: async (text, level) => { texts.push(text); return tts(text, level) },
      label: async () => ({ quotes: { 1: 3 }, words: {} }),
      voiceStyle: () => ({ chunkChars: 450, levels: false }),
    }
    const p = createPipeline(f.deps)
    await p.add(pdf(), 'hobbit.pdf')
    await p.idle()
    expect(texts.some(t => t.includes('“Chastity restored it,” Crystal said.'))).toBe(true)
    expect(texts.some(t => t.startsWith('Crystal said.'))).toBe(false)
  })

  test('a voice without polish (OmniVoice) is encoded as it came, a voice with polish gets the polish filter', async () => {
    const rate = 24000
    const tone = (): Buffer => {
      const samples = Array.from({ length: rate }, (_, i) => Math.round(8000 * Math.sin(2 * Math.PI * 200 * i / rate)))
      const data = Buffer.alloc(samples.length * 2)
      samples.forEach((v, i) => data.writeInt16LE(v, i * 2))
      const head = Buffer.alloc(44)
      head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(36 + data.length, 4); head.write('WAVE', 8, 'latin1')
      head.write('fmt ', 12, 'latin1'); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22)
      head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34)
      head.write('data', 36, 'latin1'); head.writeUInt32LE(data.length, 40)
      return Buffer.concat([head, data])
    }
    const polishedRuns = async (polish: boolean): Promise<number> => {
      const f = fake()
      const commands: string[][] = []
      const run = f.deps.run
      f.deps = {
        ...f.deps,
        tts: async () => tone(),
        run: async (cmd, ms, stdin) => { commands.push([...cmd]); return run(cmd, ms, stdin) },
        voiceStyle: () => ({ chunkChars: 450, levels: false, polish }),
      }
      const p = createPipeline(f.deps)
      await p.add(pdf(), 'hobbit.pdf')
      await p.idle()
      return commands.filter(c => c.includes(BOOK_VOICE_POLISH)).length
    }
    expect(await polishedRuns(false)).toBe(0)
    expect(await polishedRuns(true)).toBeGreaterThan(0)
  })

  test('where a rated quote is cut out of its sentence, the join loses its silence (heard as odd pauses mid-sentence)', async () => {
    const quoted = PAGE_TEXT.replace('Page 1 begins.', '“Chastity restored it,” Crystal said. Page 1 begins.')
    const f = fake({}, quoted)
    const rate = 24000
    /** 0.4 s of silence, a second of tone, 0.4 s of silence */
    const padded = (): Buffer => {
      const samples = Array.from({ length: Math.round(rate * 1.8) }, (_, i) =>
        (i >= rate * 0.4 && i < rate * 1.4 ? Math.round(8000 * Math.sin(2 * Math.PI * 200 * i / rate)) : 0))
      const data = Buffer.alloc(samples.length * 2)
      samples.forEach((v, i) => data.writeInt16LE(v, i * 2))
      const head = Buffer.alloc(44)
      head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(36 + data.length, 4); head.write('WAVE', 8, 'latin1')
      head.write('fmt ', 12, 'latin1'); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22)
      head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34)
      head.write('data', 36, 'latin1'); head.writeUInt32LE(data.length, 40)
      return Buffer.concat([head, data])
    }
    const texts: string[] = []
    const seconds: number[] = []
    const run = f.deps.run
    f.deps = {
      ...f.deps,
      tts: async text => { texts.push(text); return padded() },
      label: async () => ({ quotes: { 1: 3 }, words: {} }),
      run: async (cmd, ms, stdin, cwd) => {
        const wav = cmd[0] === 'ffmpeg' ? cmd.find(a => a.endsWith('.wav')) : undefined
        if (wav) seconds.push((readFileSync(wav).length - 44) / (rate * 2))
        return run(cmd, ms, stdin, cwd)
      },
    }
    const p = createPipeline(f.deps)
    await p.add(pdf(), 'hobbit.pdf')
    await p.idle()
    const quote = texts.findIndex(t => t.startsWith('“Chastity'))
    expect(quote).toBeGreaterThanOrEqual(0)
    expect(seconds[quote]).toBeLessThan(1.6) // its trail-off cut down
    expect(seconds[quote]).toBeGreaterThan(1.4)
    expect(texts[quote + 1]).toStartWith('Crystal said.')
    expect(seconds[quote + 1]).toBeLessThan(1.6) // its lead-in cut down
    expect(seconds[0]).toBeCloseTo(1.8, 2) // the chapter title ends its sentence: left as it is
  })

  test("Claude's labels set each piece's level; a retried chapter does not ask again", async () => {
    const quoted = PAGE_TEXT.replace('Page 1 begins.', '“Whoa!” Page 1 begins.')
    const f = fake({}, quoted)
    const levels: (number | undefined)[] = []
    const marked: number[] = []
    let failing = true
    f.deps = {
      ...f.deps,
      tts: async (text, level) => { levels.push(level); return failing && text.startsWith('Chapter Two') ? null : Buffer.from('mp3') },
      label: async m => { marked.push(m.length); return { quotes: { 1: 3 }, words: {} } },
    }
    const p = createPipeline(f.deps)
    const id = ((await p.add(pdf(), 'hobbit.pdf')) as { id: string }).id
    await p.idle()
    expect(levels).toContain(3)
    expect(levels).toContain(1)
    const asked = marked.length
    failing = false
    p.retry(id)
    await p.idle()
    expect(readBook(f.deps.root, id)?.status).toBe('ready')
    expect(asked).toBe(2)
    expect(marked.length).toBe(asked)
  })

  test('the same PDF twice is skipped', async () => {
    const f = fake()
    const p = createPipeline(f.deps)
    await p.add(pdf('same'), 'a.pdf')
    expect(await p.add(pdf('same'), 'b.pdf')).toEqual({ skipped: 'known' })
    await p.idle()
  })

  test('retry of an unknown or finished book does nothing', async () => {
    const f = fake()
    const p = createPipeline(f.deps)
    expect(p.retry('b-000000000000')).toBe(false)
    expect(p.retry('../x')).toBe(false)
  })

  test('after a restart the book added first is finished first, whatever its id', async () => {
    const f = fake()
    const book = (id: string, added: string): Book => ({ id, sha256: id, title: id, added, status: 'queued', chapters: [] })
    const ids = ['b-000000000001', 'b-7a0000000000', 'b-c30000000000', 'b-ffffffffffff']
    ids.forEach((id, i) => writeBook(f.deps.root, book(id, `2026-12-1${7 - i}T12:00:00Z`)))
    const p = createPipeline(f.deps)
    p.resume()
    await p.idle()
    const order = f.updates.map(([b]) => b.id).filter((id, i, all) => all.indexOf(id) === i)
    expect(order).toEqual([...ids].reverse())
  })

  test('a book with chapters already voiced is finished before an older one not yet started', async () => {
    const f = fake()
    writeBook(f.deps.root, { id: 'b-000000000001', sha256: 'a', title: 'Older, not started', added: '2026-12-01T12:00:00Z', status: 'queued', chapters: [] })
    writeBook(f.deps.root, { id: 'b-ffffffffffff', sha256: 'b', title: 'Started', added: '2026-12-15T12:00:00Z', status: 'queued', chapters: [{ title: 'One', chars: 10, audio: '000.mp3' }] })
    const p = createPipeline(f.deps)
    p.resume()
    await p.idle()
    expect(f.updates[0]![0].id).toBe('b-ffffffffffff')
  })

  test('Chatterbox gets shorter pieces (it makes noises past about 300 characters); Kokoro keeps 600', async () => {
    const longPages = PAGE_TEXT.replaceAll('in it. ', 'in it. And it carries on a little further. ')
    const short = fake({ chunkChars: 300 }, longPages)
    const shortPipe = createPipeline(short.deps)
    await shortPipe.add(pdf('short pieces'), 'hobbit.pdf')
    await shortPipe.idle()
    const long = fake({}, longPages)
    const longPipe = createPipeline(long.deps)
    await longPipe.add(pdf('long pieces'), 'hobbit.pdf')
    await longPipe.idle()
    expect(Math.max(...short.ttsCalls.map(t => t.length))).toBeLessThanOrEqual(300)
    expect(Math.max(...long.ttsCalls.map(t => t.length))).toBeGreaterThan(300)
  })

  describe('with a cast (OmniVoice)', () => {
    const BANK: BankVoice[] = [
      { id: 'm07', gender: 'male', describe: 'male, moderate pitch', notes: '' },
      { id: 'f12', gender: 'female', describe: 'female, high pitch', notes: '' },
    ]
    const ANNE: Labels = { quotes: {}, words: {}, speakers: { 1: 'Anne', 2: 'Anne', 3: 'Anne' }, paces: { 1: 2 },
      characters: { Anne: { gender: 'f', age: 'child', manner: 'chatty' } } }
    const quoted = PAGE_TEXT.replace('Page 1 begins.', '“Hi!” said Anne. Page 1 begins.')

    const castFake = (over: Partial<PipelineDeps> = {}) => {
      const f = fake({}, quoted)
      const events: string[] = []
      const voiced: { text: string, voice?: string, speed?: number }[] = []
      const known: (readonly string[] | undefined)[] = []
      f.deps = {
        ...f.deps,
        tts: async (text, _level, voice, speed) => { events.push('tts'); voiced.push({ text, voice, speed }); return Buffer.from('mp3') },
        label: async (_m, names) => { events.push('label'); known.push(names); return ANNE },
        voiceStyle: () => ({ chunkChars: 450, levels: false, polish: false, cast: true }),
        cast: { bank: async () => BANK, ask: async () => '{"Anne":"f12"}' },
        ...over,
      }
      return { f, events, voiced, known }
    }

    test('every chapter is labelled before the first is voiced; a cast character speaks in their voice at their pace', async () => {
      const { f, events, voiced, known } = castFake()
      const p = createPipeline(f.deps)
      const id = ((await p.add(pdf(), 'hobbit.pdf')) as { id: string }).id
      await p.idle()
      expect(readBook(f.deps.root, id)?.status).toBe('ready')
      expect(events.slice(0, 2)).toEqual(['label', 'label'])
      expect(known[1]).toEqual(['Anne'])
      expect(voiced).toContainEqual({ text: '“Hi!”', voice: 'bank-f12', speed: 1.15 })
      expect(voiced.find(v => v.text.startsWith('said Anne.'))?.voice).toBeUndefined()
      const cast = JSON.parse(readFileSync(join(f.deps.root, id, 'cast.json'), 'utf8'))
      expect(cast.characters.Anne.voice).toBe('f12')
    })

    test("names are asked once per book and the voice gets their sounds, while the text stays plain", async () => {
      const said: (string | undefined)[] = []
      const prompts: string[] = []
      const { f, voiced } = castFake({
        tts: async (text, _l, voice, speed, s) => { voiced.push({ text, voice, speed }); said.push(s); return Buffer.from('mp3') },
        cast: { bank: async () => BANK, ask: async prompt => {
          prompts.push(prompt)
          return prompt.includes('ARPAbet') ? '{"Anne": "AE1 N"}' : '{"Anne":"f12"}'
        } },
      })
      const p = createPipeline(f.deps)
      const id = ((await p.add(pdf(), 'hobbit.pdf')) as { id: string }).id
      await p.idle()
      expect(voiced.some(v => v.text.startsWith('said Anne.'))).toBe(true)
      expect(said.some(s => s?.startsWith('said [AE1 N]. Page 1 begins.'))).toBe(true)
      expect(JSON.parse(readFileSync(join(f.deps.root, id, 'names.json'), 'utf8'))).toEqual({ Anne: 'AE1 N' })
      expect(prompts.filter(q => q.includes('ARPAbet'))).toHaveLength(1)
    })

    test("a voice gone from the bank (Lyra's readers, replaced by velvet doing the voices) is cast again", async () => {
      const { f, voiced } = castFake()
      const p = createPipeline(f.deps)
      const id = ((await p.add(pdf(), 'hobbit.pdf')) as { id: string }).id
      await p.idle()
      writeBook(f.deps.root, redoFrom(f.deps.root, readBook(f.deps.root, id)!, 1))
      voiced.length = 0
      const VELVET: BankVoice[] = [{ id: 'f21', gender: 'female', describe: 'young woman, bright and quick', notes: 'velvet doing the voice' }]
      const again = createPipeline({ ...f.deps, cast: { bank: async () => VELVET, ask: async () => '{"Anne":"f21"}' } })
      again.resume()
      await again.idle()
      expect(JSON.parse(readFileSync(join(f.deps.root, id, 'cast.json'), 'utf8')).characters.Anne.voice).toBe('f21')
      expect(voiced).toContainEqual({ text: '“Hi!”', voice: 'bank-f21', speed: 1.15 })
    })

    test('without a bank Lyra reads every character, each quote still at its pace, names still with their sounds', async () => {
      const said: (string | undefined)[] = []
      const { f, voiced } = castFake({
        tts: async (text, _l, voice, speed, s) => { voiced.push({ text, voice, speed }); said.push(s); return Buffer.from('mp3') },
        cast: { ask: async prompt => (prompt.includes('ARPAbet') ? '{"Anne": "AE1 N"}' : null) },
      })
      const p = createPipeline(f.deps)
      const id = ((await p.add(pdf(), 'hobbit.pdf')) as { id: string }).id
      await p.idle()
      expect(readBook(f.deps.root, id)?.status).toBe('ready')
      expect(voiced).toContainEqual({ text: '“Hi!”', voice: undefined, speed: 1.15 })
      expect(said.some(s => s?.startsWith('said [AE1 N].'))).toBe(true)
      expect(existsSync(join(f.deps.root, id, 'cast.json'))).toBe(false)
    })

    test('a book read by a character\'s voice: every piece in the voice cast for them, the cast left as it is', async () => {
      const { f, voiced } = castFake()
      const p = createPipeline(f.deps)
      const id = ((await p.add(pdf(), 'hobbit.pdf')) as { id: string }).id
      await p.idle()
      const castBefore = readFileSync(join(f.deps.root, id, 'cast.json'), 'utf8')
      writeBook(f.deps.root, { ...redoFrom(f.deps.root, readBook(f.deps.root, id)!, 1), readBy: 'anne' })
      voiced.length = 0
      f.deps = { ...f.deps }
      const again = createPipeline({ ...f.deps, cast: { ask: async () => null } })
      again.resume()
      await again.idle()
      expect(readBook(f.deps.root, id)?.status).toBe('ready')
      expect(voiced.length).toBeGreaterThan(0)
      expect(voiced.every(v => v.voice === 'bank-f12')).toBe(true)
      expect(readFileSync(join(f.deps.root, id, 'cast.json'), 'utf8')).toBe(castBefore)
    })

    test('a sample made from a text is read through to the end in the borrowed voice', async () => {
      const { f, voiced } = castFake()
      const p = createPipeline(f.deps)
      await p.add(pdf(), 'hobbit.pdf')
      await p.idle()
      voiced.length = 0
      expect(applySampleRequests(f.deps.root, [{ id: 's', sample: { title: 'Moby-Dick (sample)', from: 'hobbit', text: 'Call me Ishmael. Some years ago I went to sea.' }, readBy: 'Anne' }])).toHaveLength(1)
      const again = createPipeline({ ...f.deps, cast: { ask: async () => null } })
      again.resume()
      await again.idle()
      const sample = allBooks(f.deps.root).find(b => b.title === 'Moby-Dick (sample)')!
      expect(sample.status).toBe('ready')
      expect(sample.chapters[0]!.audio).toBeDefined()
      expect(voiced.length).toBeGreaterThan(0)
      expect(voiced.every(v => v.voice === 'bank-f12')).toBe(true)
    })

    test('a character with no voice in the cast: Lyra reads as before', async () => {
      const { f, voiced } = castFake()
      const p = createPipeline(f.deps)
      const id = ((await p.add(pdf(), 'hobbit.pdf')) as { id: string }).id
      await p.idle()
      writeBook(f.deps.root, { ...redoFrom(f.deps.root, readBook(f.deps.root, id)!, 1), readBy: 'Nobody' })
      voiced.length = 0
      const again = createPipeline({ ...f.deps, cast: { ask: async () => null } })
      again.resume()
      await again.idle()
      expect(voiced.find(v => v.text.startsWith('said Anne.'))?.voice).toBeUndefined()
    })

    test('each chapter\'s natural breaks are asked once and saved; the voice never sees the mark', async () => {
      const said: (string | undefined)[] = []
      const texts: string[] = []
      const asked: string[] = []
      const { f } = castFake({
        tts: async (text, _l, _v, _s, s) => { texts.push(text); said.push(s); return Buffer.from('mp3') },
        cast: { ask: async prompt => {
          if (!prompt.includes('natural pause')) return null
          asked.push(prompt)
          return '{"1": ["1 begins"], "2": ["1 begins"]}'
        } },
      })
      const p = createPipeline(f.deps)
      const id = ((await p.add(pdf(), 'hobbit.pdf')) as { id: string }).id
      await p.idle()
      expect(texts.some(t => t.includes('Page 1| begins.'))).toBe(true)
      expect(said.filter(s => s !== undefined).every(s => !s!.includes('|'))).toBe(true)
      expect(said.some(s => s?.includes('Page 1 begins.'))).toBe(true)
      expect(existsSync(join(f.deps.root, id, 'chapters', '000.breaks.json'))).toBe(true)
      const count = asked.length
      writeBook(f.deps.root, redoFrom(f.deps.root, readBook(f.deps.root, id)!, 1))
      const again = createPipeline(f.deps)
      again.resume()
      await again.idle()
      expect(asked.length).toBe(count)
    })

    test('the bank out of reach (an older server on the PC): the book waits instead of being read without its cast', async () => {
      const { f, voiced } = castFake({ cast: { bank: async () => null, ask: async () => null } })
      const p = createPipeline(f.deps)
      const id = ((await p.add(pdf(), 'hobbit.pdf')) as { id: string }).id
      await p.idle()
      expect(voiced).toEqual([])
      expect(readBook(f.deps.root, id)?.error).toBe(VOICE_OFFLINE)
    })

    test("a character's WAV piece loses its rumble below 80 Hz; Lyra's does not", async () => {
      const wav = Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVEfmt '), Buffer.alloc(16)])
      const encodes: string[][] = []
      const base = castFake()
      const run = base.f.deps.run
      const { f } = castFake({
        tts: async () => wav,
        run: async (cmd, ms, stdin, cwd) => {
          if (cmd[0] === 'ffmpeg' && cmd.some(a => a.endsWith('.wav'))) encodes.push([...cmd])
          return run(cmd, ms, stdin, cwd)
        },
      })
      const p = createPipeline(f.deps)
      await p.add(pdf(), 'hobbit.pdf')
      await p.idle()
      const filtered = encodes.filter(e => e.includes('-af'))
      expect(filtered.length).toBe(1)
      expect(filtered[0]![filtered[0]!.indexOf('-af') + 1]).toBe(CAST_PIECE_FILTER)
      expect(encodes.length).toBeGreaterThan(1)
    })

    test('a labels file from before speakers existed is asked again; an up-to-date one is not', async () => {
      const { f, events } = castFake()
      const p = createPipeline(f.deps)
      const id = ((await p.add(pdf(), 'hobbit.pdf')) as { id: string }).id
      await p.idle()
      const labelled = events.filter(e => e === 'label').length
      writeFileSync(join(f.deps.root, id, 'chapters', '000.labels.json'), '{"quotes":{"1":2},"words":{}}')
      const book = readBook(f.deps.root, id)!
      writeBook(f.deps.root, { ...book, status: 'failed', error: 'x', chapters: book.chapters.map(({ audio: _a, ...c }) => c) })
      p.retry(id)
      await p.idle()
      expect(events.filter(e => e === 'label').length).toBe(labelled + 1)
    })
  })
})
