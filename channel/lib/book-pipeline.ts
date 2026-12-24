/**
 * Audiobooks: from a PDF, EPUB or MOBI to chapter audio, one book at a time. Steps: fingerprint → copy → pdfinfo or
 * ebook-meta (title, author) → pdftotext or Calibre's ebook-convert → code cleanup → Claude's structure pass (also the title and author) → chapters/NNN.txt → cover (page 1 if it
 * is one, else Open Library – lib/book-cover.ts) → the book voice chunk by chunk (Chatterbox on the PC, else Kokoro; Chatterbox's WAV
 * is encoded to MP3; waiting while
 * Balaur speaks) → ffmpeg joins a chapter into audio/NNN.mp3 → ffprobe reads its length. A book is listed once its first
 * chapter plays; a failure keeps the chapters already done, and Retry continues where it stopped.
 */

import { createHash } from 'crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import * as C from './constants.ts'
import { applyStructure, cleanLines, splitPages, withoutRepeatedTitle, type Chapter } from './book-text.ts'
import {
  labelsFile, labelsFromFile, labelsUpToDate, markChapter, namesIn, plainParagraphs, runsOn, voicePieces, type CastVoices, type Labels, type Level,
  type MarkedChapter, type VoicePiece,
} from './book-labels.ts'
import { castVoices, readCast, readerVoice, settleCast, tally, writeCast, type BankVoice } from './book-cast.ts'
import { nameWords, readNames, settleNames, writeNames } from './book-names.ts'
import { breaksPrompt, parseBreaks, readBreaks, writeBreaks, type Breaks } from './book-breaks.ts'
import { runStructurePass } from './book-claude.ts'
import { spokenForm } from './speech.ts'
import { findCover, type Download } from './book-cover.ts'
import { ebookFields, withoutBookExt, type BookFormat } from './book-format.ts'
import {
  allBooks, bookDir, bookIdFor, isBookId, knownFingerprints, readBook, rememberFingerprint, voicedPercent, chapterPercent, writeBook, type Book,
  type BookChapter,
} from './books.ts'
import { PDFINFO_FIELD, WHITESPACE_RUN } from './patterns.ts'
import type { Runner } from './photo-edit-run.ts'
import { fadeEdges, isWav, quietPauses, tightEdges } from './book-voice.ts'

export interface PipelineDeps {
  readonly root: string
  readonly run: Runner
  /** One piece of a chapter in Lyra's voice; `level` (0–3) is how animated it is said – Kokoro ignores it; `voice`: a cast
   * character's voice on the voice server (none → Lyra); `speed`: the quote's pace (none → 1) */
  readonly tts: (text: string, level?: Level, voice?: string, speed?: number, said?: string) => Promise<Buffer | null>
  /** Claude's labels for a chapter (spoken lines rated 0–3 with speaker and pace, words like "tear" by meaning); null if
   * it gave none. `known`: the book's characters named so far */
  readonly label?: (marked: MarkedChapter, known?: readonly string[]) => Promise<Labels | null>
  /** Claude for the book's name sounds, and the voice bank for a cast (OmniVoice only): no bank → Lyra reads every
   * character (with each quote's pace); bank null → the PC can't list it yet */
  readonly cast?: {
    readonly bank?: () => Promise<readonly BankVoice[] | null>
    readonly ask: (prompt: string) => Promise<string | null>
  }
  readonly voiceBusy: () => boolean
  /** Fetches the cover search and image from Open Library */
  readonly download: Download
  /** A book voice (Chatterbox or Kokoro) is set up – without it a book would fail after Claude's pass */
  readonly ttsReady: () => boolean
  /** Calibre's ebook-convert is installed – EPUB and MOBI books need it */
  readonly ebookReady: () => boolean
  /** The narrator's name, stored on a book when its first chapter is voiced */
  readonly narrator: () => string
  readonly onUpdate: (book: Book, firstPlayable: boolean) => void
  readonly model: string
  readonly sleep: (ms: number) => Promise<void>
  /** Name of the book voice in error texts ("Chatterbox", "Kokoro"); default Kokoro */
  readonly voiceLabel?: () => string
  /** The last voice request could not reach the voice server (the PC is off) – the book waits for it instead of failing for good */
  readonly voiceOffline?: () => boolean
  /** Longest piece of text sent to the voice at once; default BOOK_CHUNK_CHARS (600) */
  readonly chunkChars?: number
  /** How the voice reading now wants its pieces (asked per chapter); none → `chunkChars`, with quotes rated by level.
   * Without levels (OmniVoice), a quote stays in one piece with its sentence. */
  readonly voiceStyle?: () => { chunkChars: number, levels: boolean, polish?: boolean, cast?: boolean, ellipsisBeats?: boolean, finish?: string }
  /** Why the last voice request failed, in a few plain words ("the PC answered HTTP 500"), or '' */
  readonly voiceProblem?: () => string
}

export interface Pipeline {
  add(path: string, name: string, format?: BookFormat): Promise<{ id: string } | { skipped: 'known' } | { error: string }>
  retry(id: string): boolean
  /** Retries the books that stopped while being voiced (the PC off, or an error on it); how many were queued */
  retryWaiting(): number
  resume(): void
  /** Resolves once every queued book is done (or failed) */
  idle(): Promise<void>
  /** Silences the pauses in finished chapter files, in place; how many were done */
  quiet(files: readonly string[], polish?: boolean): Promise<number>
}

const SOURCE = 'source'
const EBOOK_TEXT = 'book.txt'
const CHAPTERS = 'chapters'
const AUDIO = 'audio'
const WORK = 'work'
const COVER = 'cover.jpg'
const PAGE_BREAK = '\f'
const SENTENCE_ENDS: readonly string[] = ['.', '!', '?', ':']
const OPENING_TITLE = 'Opening'
const NO_VOICE = 'No voice for books is set up (Kokoro or Chatterbox) – see docs/AUDIOBOOKS.md'
/** Books in the order to finish them: one already being voiced first, then the one added first (the folder has no order) */
const started = (book: Book): number => (book.chapters.some(c => c.audio !== undefined) ? 0 : 1)
const finishingOrder = (a: Book, b: Book): number => started(a) - started(b) || a.added.localeCompare(b.added)

/** Stored as the error of a book whose voice server was unreachable; such books are retried by retryWaiting */
/** In the error of a book whose voice failed on a chapter ("OmniVoice stopped at chapter 18"); retried by retryWaiting too */
const VOICE_STOPPED = ' stopped at chapter '
export const VOICE_OFFLINE = "Lyra's voice on the PC can't be reached – it carries on by itself once the PC is on"
const NO_TEXT = 'No text in this PDF – it needs OCR (see docs/AUDIOBOOKS.md)'
const UNREADABLE = 'This PDF could not be read'
const EBOOK_UNREADABLE = 'This e-book could not be read – Kindle books with DRM cannot be'
const NO_CALIBRE = 'E-books need Calibre on the server – see docs/AUDIOBOOKS.md'
const COPY_FAILED = 'The book could not be saved'
const PASS_FAILED = "Claude's chapter pass failed"
const IN_PROGRESS: readonly Book['status'][] = ['queued', 'cleaning', 'rendering']

const formatOf = (book: Book): BookFormat => book.format ?? 'pdf'
/** source.pdf, source.epub or source.mobi – the extension tells Calibre what it reads */
const sourceName = (format: BookFormat): string => `${SOURCE}.${format}`
interface RenderedPart { readonly file: string; readonly pause: boolean; readonly beat: boolean }
const SILENCE_FILE = 'pause.mp3'
const BEAT_FILE = 'beat.mp3'
const MONO = '1'
const STEREO_CHANNELS = 2
const pad = (n: number): string => String(n).padStart(C.CHAPTER_FILE_DIGITS, '0')
const chapterText = (root: string, id: string, i: number): string => join(bookDir(root, id), CHAPTERS, `${pad(i)}.txt`)
const chapterLabelsFile = (root: string, id: string, i: number): string => join(bookDir(root, id), CHAPTERS, `${pad(i)}.labels.json`)
const castFile = (root: string, id: string): string => join(bookDir(root, id), C.CAST_FILE)
const namesFile = (root: string, id: string): string => join(bookDir(root, id), C.NAMES_FILE)
const NO_LABELS: Labels = { quotes: {}, words: {} }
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
  return `${title}\n\n${withoutRepeatedTitle(c.title, c.text)}`
}

export function createPipeline(deps: PipelineDeps): Pipeline {
  const { root, run } = deps
  let chain: Promise<void> = Promise.resolve()
  const queued = new Set<string>()

  /** Writes the book, keeping a listening position the app saved meanwhile (the pipeline's copy may be older) */
  const save = (book: Book, firstPlayable = false): Book => {
    const stored = readBook(root, book.id)?.position
    const kept = stored && (!book.position || stored.updated > book.position.updated) ? { ...book, position: stored } : book
    writeBook(root, kept)
    deps.onUpdate(kept, firstPlayable)
    return kept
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

  const ttsWithRetry = async (piece: VoicePiece, triesLeft: number): Promise<Buffer | null> => {
    await waitForQuiet()
    const audio = await deps.tts(piece.text, piece.level, piece.voice, piece.speed, piece.said)
    if (audio || triesLeft <= 0) return audio
    await deps.sleep(C.BOOK_TTS_RETRY_PAUSE_MS)
    return ttsWithRetry(piece, triesLeft - 1)
  }

  /** A chapter's labels: from its labels file (this version's), else asked from Claude once and saved; none → read plainly */
  const chapterLabels = async (id: string, n: number, marked: MarkedChapter, known: readonly string[] = []): Promise<Labels> => {
    const file = chapterLabelsFile(root, id, n)
    const saved = existsSync(file) ? readFileSync(file, 'utf8') : null
    if (saved !== null && labelsUpToDate(saved)) return labelsFromFile(saved)
    const labels = deps.label ? await deps.label(marked, known).catch(() => null) : null
    if (!labels) return NO_LABELS
    writeFileSync(file, labelsFile(labels))
    return labels
  }

  /** A chapter's natural breaks (OmniVoice only): asked of Claude once and saved; none when Claude can't be reached */
  const chapterBreaks = async (id: string, n: number, marked: MarkedChapter): Promise<Breaks> => {
    const file = join(bookDir(root, id), CHAPTERS, `${pad(n)}.${C.BREAKS_FILE}`)
    const saved = readBreaks(file)
    if (saved) return saved
    const paragraphs = plainParagraphs(marked)
    const raw = deps.cast ? await deps.cast.ask(breaksPrompt(paragraphs)).catch(() => null) : null
    if (raw === null) return {}
    const breaks = parseBreaks(raw, paragraphs)
    writeBreaks(file, breaks)
    return breaks
  }

  /** What the voice reads of a chapter: its title, then its text, marked for Claude */
  const markedOf = (book: Book, n: number): MarkedChapter =>
    markChapter(spokenForm(spoken({ title: book.chapters[n]!.title, text: readFileSync(chapterText(root, book.id, n), 'utf8') })))

  /**
   * The book's cast before its chapters are voiced (OmniVoice only): every chapter labelled – the characters named so
   * far go along, so a name stays the same – then, with a bank, voices settled from it and saved, and each name's sounds
   * (names.json). Without a bank Lyra reads every character, quotes at their pace. Undefined: no cast (another voice, or
   * none set up); null: the bank can't be listed yet (the PC is off or runs an older server) – the book waits.
   */
  const prepareCast = async (book: Book): Promise<CastVoices | null | undefined> => {
    const style = deps.voiceStyle?.()
    if (!style?.cast || !deps.cast) return undefined
    const existing = readCast(castFile(root, book.id))
    const labelled = await book.chapters.reduce<Promise<{ all: Labels[], known: string[] }>>(async (acc, _c, n) => {
      const { all, known } = await acc
      const labels = await chapterLabels(book.id, n, markedOf(book, n), known)
      return { all: [...all, labels], known: [...new Set([...known, ...namesIn(labels)])] }
    }, Promise.resolve({ all: [], known: Object.keys(existing.characters) }))
    const tallied = tally(labelled.all)
    const bank = deps.cast.bank ? await deps.cast.bank() : undefined
    if (bank === null) return null
    // a voice no longer in the bank (Lyra's readers, once velvet's characters replace them) is cast again
    const inBank = new Set((bank ?? []).map(v => v.id))
    const current = bank ? { characters: Object.fromEntries(Object.entries(existing.characters).map(([name, c]) =>
      [name, c.voice && !inBank.has(c.voice) ? { ...c, voice: undefined } : c])) } : existing
    const cast = bank ? await settleCast(current, tallied, bank, deps.cast.ask) : undefined
    if (cast) writeCast(castFile(root, book.id), cast)
    const characters = [...new Set([...Object.keys(existing.characters), ...Object.keys(tallied)])]
    const names = await settleNames(readNames(namesFile(root, book.id)), nameWords(characters), deps.cast.ask)
    writeNames(namesFile(root, book.id), names)
    const narrator = book.readBy ? readerVoice(existing, book.readBy) : undefined
    return { voices: cast ? castVoices(cast).voices : {}, names, ...(narrator ? { narrator } : {}) }
  }

  /** One part's audio as an MP3 work file: Kokoro's MP3 as it is, a WAV with silent pauses, polished (Chatterbox, not
   * OmniVoice) and encoded (mono, 64k); null if encoding failed */
  const saveMp3 = async (audio: Buffer, work: string, i: number, polish: boolean, character = false): Promise<string | null> => {
    if (!isWav(audio)) {
      const mp3 = join(work, `${pad(i)}.mp3`)
      writeFileSync(mp3, audio)
      return mp3
    }
    // lossless until the chapter is joined: MP3 pieces joined by copying their frames blipped at the joins
    const file = join(work, `${pad(i)}.flac`)
    const wav = join(work, `${pad(i)}.wav`)
    // faded so a cut edge never clicks (a character's voice is a reader recorded at home: rumble and mic pops out too)
    writeFileSync(wav, fadeEdges(quietPauses(audio)))
    const filters = [...(polish ? [C.BOOK_VOICE_POLISH] : []), ...(character ? [C.CAST_PIECE_FILTER] : [])]
    const made = await run(['ffmpeg', '-y', '-loglevel', 'error', '-i', wav, ...(filters.length > 0 ? ['-af', filters.join(',')] : []), '-ac', MONO, '-c:a', 'flac', file],
      C.FFMPEG_TIMEOUT_MS)
    rmSync(wav, { force: true })
    return made.ok && existsSync(file) ? file : null
  }

  /** A finished chapter's MP3 with its pauses silenced and the voice polished (decoded, silenced, encoded again, then swapped in); false if it failed */
  const quietChapter = async (file: string, polish: boolean): Promise<boolean> => {
    if (!existsSync(file)) return false
    const wav = `${file}.quiet.wav`
    const mp3 = `${file}.quiet.mp3`
    const decoded = await run(['ffmpeg', '-y', '-loglevel', 'error', '-i', file, '-ac', MONO, '-c:a', 'pcm_s16le', wav], C.FFMPEG_TIMEOUT_MS)
    const ok = decoded.ok && existsSync(wav)
    if (ok) writeFileSync(wav, quietPauses(readFileSync(wav)))
    const encoded = ok && (await run(['ffmpeg', '-y', '-loglevel', 'error', '-i', wav, ...(polish ? ['-af', C.BOOK_VOICE_POLISH] : []), '-ac', MONO, '-c:a', 'libmp3lame', '-b:a', C.BOOK_MP3_BITRATE, mp3],
      C.FFMPEG_TIMEOUT_MS)).ok && existsSync(mp3)
    rmSync(wav, { force: true })
    if (encoded) renameSync(mp3, file)
    else rmSync(mp3, { force: true })
    return encoded
  }

  /** Parts of one chapter into work files; null if the voice failed */
  const renderParts = async (parts: readonly VoicePiece[], i: number, work: string, files: RenderedPart[],
    onPart: (done: number) => void, polish: boolean): Promise<RenderedPart[] | null> => {
    const part = parts[i]
    if (part === undefined) return files
    const voiced = await ttsWithRetry(part, C.BOOK_TTS_RETRIES)
    if (!voiced) return null
    // where a sentence runs on from one piece into the next, both sides of the join lose their silence
    const before = parts[i - 1]
    const joinsBefore = !!before && !before.pause && !before.beat && runsOn(before.text)
    const joinsAfter = i + 1 < parts.length && !part.pause && !part.beat && runsOn(part.text)
    const file = await saveMp3(tightEdges(voiced, joinsBefore, joinsAfter), work, i, polish, part.voice !== undefined)
    if (!file) return null
    onPart(i + 1)
    return renderParts(parts, i + 1, work, [...files, { file, pause: part.pause, beat: part.beat }], onPart, polish)
  }

  /** Saves the book's and the chapter's voiced share whenever either reaches a new whole percent (the app shows both) */
  const progressSaver = (book: Book, chapter: number, total: number): ((done: number) => void) => {
    const shown = { percent: book.progress ?? -1, chapter: -1 }
    return done => {
      const percent = voicedPercent(book, { chapter, done, total })
      const inChapter = chapterPercent(done, total)
      if (percent <= shown.percent && inChapter <= shown.chapter) return
      shown.percent = Math.max(percent, shown.percent)
      shown.chapter = inChapter
      save({ ...(readBook(root, book.id) ?? book), progress: shown.percent, chapterProgress: inChapter })
    }
  }

  /** A short silence in the same format as the voice's audio (so the files join without re-encoding); null → no pauses */
  const silenceLike = async (sample: string, work: string, seconds: number, name: string): Promise<string | null> => {
    const probe = await run(['ffprobe', '-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=sample_rate,channels',
      '-of', 'csv=p=0', sample], C.FFMPEG_TIMEOUT_MS)
    const [rate, channels] = probe.stdout.trim().split(',').map(Number)
    const layout = channels === STEREO_CHANNELS ? 'stereo' : 'mono'
    const sampleRate = Number.isInteger(rate) && rate! > 0 ? rate! : C.KOKORO_SAMPLE_RATE
    const flac = sample.endsWith('.flac')
    const out = join(work, flac ? name.replace(/\.mp3$/, '.flac') : name)
    const codec = flac ? ['-c:a', 'flac'] : ['-c:a', 'libmp3lame', '-b:a', C.BOOK_MP3_BITRATE]
    const made = await run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `anullsrc=r=${sampleRate}:cl=${layout}`,
      '-t', String(seconds), ...codec, out], C.FFMPEG_TIMEOUT_MS)
    return made.ok && existsSync(out) ? out : null
  }

  /** One chapter: paragraph parts → one mp3 with a pause after each paragraph → its length. The updated book, or null if it failed */
  const renderChapter = async (book: Book, n: number, cast?: CastVoices): Promise<Book | null> => {
    const dir = bookDir(root, book.id)
    const chapter = book.chapters[n]!
    const text = readFileSync(chapterText(root, book.id, n), 'utf8')
    const work = join(dir, WORK)
    rmSync(work, { recursive: true, force: true })
    mkdirSync(work, { recursive: true })
    mkdirSync(join(dir, AUDIO), { recursive: true })
    const marked = markChapter(spokenForm(spoken({ title: chapter.title, text })))
    const labels = await chapterLabels(book.id, n, marked, cast ? Object.keys(cast.voices) : [])
    const style = deps.voiceStyle?.() ?? { chunkChars: deps.chunkChars ?? C.BOOK_CHUNK_CHARS, levels: true }
    const breaks = style.cast ? await chapterBreaks(book.id, n, marked) : undefined
    const pieces = voicePieces(marked, style.levels ? labels : { ...labels, quotes: {} }, style.chunkChars, cast, breaks, style.ellipsisBeats ?? true)
    const files = await renderParts(pieces, 0, work, [], progressSaver(book, n, pieces.length), style.polish ?? true)
    if (!files) return null
    const silence = files.some(f => f.pause) && files[0]
      ? await silenceLike(files[0].file, work, C.BOOK_PARAGRAPH_PAUSE_S, SILENCE_FILE) : null
    const beat = files.some(f => f.beat) && files[0] ? await silenceLike(files[0].file, work, C.BOOK_ELLIPSIS_PAUSE_S, BEAT_FILE) : null
    const after = (f: RenderedPart): string[] => (f.pause && silence ? [silence] : f.beat && beat ? [beat] : [])
    const list = join(work, 'list.txt')
    writeFileSync(list, files.flatMap(f => [f.file, ...after(f)]).map(f => `file '${f}'`).join('\n'))
    const audioName = `${pad(n)}.mp3`
    const out = join(dir, AUDIO, audioName)
    // encoded once, as a whole (copying MP3 frames from piece to piece blipped at the joins)
    // a voice's finishing filter graph (velvet: words trail off, a hush in the pauses) goes on the whole chapter as it
    // is encoded; the graph labels its result [out]
    const finish = style.finish ? ['-filter_complex', style.finish, '-map', '[out]'] : []
    const joined = await run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, ...finish, '-ac', MONO, '-c:a', 'libmp3lame', '-b:a', C.BOOK_MP3_BITRATE, out], C.FFMPEG_TIMEOUT_MS)
    if (!joined.ok || !existsSync(out)) return null
    const probe = await run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out], C.FFMPEG_TIMEOUT_MS)
    const seconds = Number.parseFloat(probe.stdout)
    rmSync(work, { recursive: true, force: true })
    const done: BookChapter = { ...chapter, audio: audioName, ...(Number.isFinite(seconds) ? { seconds } : {}) }
    const { chapterProgress: _chapterProgress, ...rest } = book
    const voiced = { ...rest, chapters: book.chapters.map((c, i) => (i === n ? done : c)) }
    return { ...voiced, progress: voicedPercent(voiced) }
  }

  const renderFrom = async (book: Book, n: number, cast?: CastVoices): Promise<void> => {
    if (n >= book.chapters.length) {
      const { failedAt: _f, error: _e, progress: _p, chapterProgress: _c, ...rest } = book
      save({ ...rest, status: 'ready' })
      return
    }
    if (book.chapters[n]!.audio !== undefined) return renderFrom(book, n + 1, cast)
    const next = await renderChapter(book, n, cast)
    if (!next) {
      const offline = deps.voiceOffline?.() ?? false
      const problem = deps.voiceProblem?.() ?? ''
      fail(book, offline ? VOICE_OFFLINE : `${deps.voiceLabel?.() ?? 'Kokoro'}${VOICE_STOPPED}${n + 1}${problem ? ` – ${problem}` : ''}`, n)
      return
    }
    return renderFrom(save(n === 0 ? { ...next, narrator: deps.narrator() } : next, n === 0), n + 1, cast)
  }

  /** pdftotext's pages (form feeds between them), or null */
  const pdfText = async (source: string): Promise<string | null> => {
    const text = await run(['pdftotext', '-layout', source, '-'], C.PDF_TOOL_TIMEOUT_MS)
    if (!text.ok) return null
    return text.stdout.endsWith(PAGE_BREAK) ? text.stdout.slice(0, -PAGE_BREAK.length) : text.stdout
  }

  /** Calibre's plain text of an e-book (one "page", no page furniture to clean), or null */
  const ebookText = async (source: string, dir: string): Promise<string | null> => {
    const work = join(dir, WORK)
    const out = join(work, EBOOK_TEXT)
    mkdirSync(work, { recursive: true })
    const done = await run(['ebook-convert', source, out, '--txt-output-formatting=plain'], C.EBOOK_CONVERT_TIMEOUT_MS)
    const text = done.ok && existsSync(out) ? readFileSync(out, 'utf8') : null
    rmSync(work, { recursive: true, force: true })
    return text
  }

  /** pdftotext → cleanup → Claude → chapter files. The book in `rendering`, or null if it failed */
  const clean = async (book: Book): Promise<Book | null> => {
    const dir = bookDir(root, book.id)
    if (!deps.ttsReady()) return failed(book, NO_VOICE)
    save({ ...book, status: 'cleaning' })
    const format = formatOf(book)
    const source = join(dir, sourceName(format))
    if (format !== 'pdf' && !deps.ebookReady()) return failed(book, NO_CALIBRE)
    const raw = format === 'pdf' ? await pdfText(source) : await ebookText(source, dir)
    if (raw === null) return failed(book, format === 'pdf' ? UNREADABLE : EBOOK_UNREADABLE)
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
    await findCover({ run, download: deps.download, source, format, out: join(dir, COVER), title, ...(author ? { author } : {}) })
    const { failedAt: _f, error: _e, ...rest } = { ...book, title, ...(author ? { author } : {}) }
    return save({ ...rest, status: 'rendering', chapters: chapters.map(c => ({ title: c.title, chars: c.text.length })) })
  }

  const pdfMeta = async (source: string): Promise<{ title?: string; author?: string }> => {
    const info = await run(['pdfinfo', source], C.PDF_TOOL_TIMEOUT_MS)
    const f = info.ok ? pdfFields(info.stdout) : {}
    return { ...(f.Title ? { title: f.Title } : {}), ...(f.Author ? { author: f.Author } : {}) }
  }

  /** ebook-meta's title and author; nothing when Calibre is missing (the book then fails with NO_CALIBRE) */
  const ebookMeta = async (source: string): Promise<{ title?: string; author?: string }> => {
    if (!deps.ebookReady()) return {}
    const meta = await run(['ebook-meta', source], C.PDF_TOOL_TIMEOUT_MS)
    return meta.ok ? ebookFields(meta.stdout) : {}
  }

  const hasChapterFiles = (book: Book): boolean =>
    book.chapters.length > 0 && book.chapters.every((_, i) => existsSync(chapterText(root, book.id, i)))

  const processBook = async (id: string): Promise<void> => {
    const book = readBook(root, id)
    if (!book) return
    const ready = hasChapterFiles(book) ? save({ ...book, status: 'rendering' }) : await clean(book)
    if (!ready) return
    const cast = ready.chapters.some(c => c.audio === undefined) ? await prepareCast(ready) : undefined
    if (cast === null) {
      fail(ready, VOICE_OFFLINE)
      return
    }
    await renderFrom(ready, 0, cast)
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
    async quiet(files, polish = true) {
      const done = await files.reduce<Promise<number>>(async (n, f) => (await n) + ((await quietChapter(f, polish)) ? 1 : 0), Promise.resolve(0))
      return done
    },
    async add(path, name, format = 'pdf') {
      const sha = sha256Of(path)
      if (knownFingerprints(root).has(sha)) return { skipped: 'known' }
      const id = bookIdFor(sha)
      const source = join(bookDir(root, id), sourceName(format))
      try {
        mkdirSync(bookDir(root, id), { recursive: true })
        copyFileSync(path, source)
      } catch {
        return { error: COPY_FAILED }
      }
      rememberFingerprint(root, sha, name)
      const fields = format === 'pdf' ? await pdfMeta(source) : await ebookMeta(source)
      save({
        id, sha256: sha, title: fields.title || withoutBookExt(name), ...(fields.author ? { author: fields.author } : {}),
        ...(format === 'pdf' ? {} : { format }), added: new Date().toISOString(), status: 'queued', chapters: [],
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
    retryWaiting() {
      const waiting = allBooks(root).filter(b => b.status === 'failed' && (b.error === VOICE_OFFLINE || (b.error ?? '').includes(VOICE_STOPPED)))
        .sort(finishingOrder)
      waiting.forEach(b => enqueue(b.id))
      return waiting.length
    },
    resume() {
      allBooks(root).filter(b => IN_PROGRESS.includes(b.status)).sort(finishingOrder).forEach(b => enqueue(b.id))
    },
    idle: () => chain,
  }
}
