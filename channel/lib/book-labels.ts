/**
 * Expressive reading: Claude labels a chapter so Lyra can act it like one human narrator. Code finds the spoken lines
 * (quotes) and the words spelled alike but said two ways ("tear", "read", "lead") and numbers them; Claude only answers
 * with numbers – how animated each line is said (0–3) and which meaning each word has (A/B). It never sees text it could
 * rewrite into the book: the labels change only what is sent to the voice (a level per piece, a respelled word).
 * Example: "“Whoa!” said Colton. A tear fell." with {Q1: 3, H1: A} → pieces "“Whoa!”" (level 3) and
 * "said Colton. A teer fell." (level 1).
 */

import { tmpdir } from 'os'
import * as C from './constants.ts'
import { withNames, type NameSounds } from './book-names.ts'
import { claudeCommand, objectIn } from './book-claude.ts'
import { speechChunks } from './book-text.ts'
import { unbroken, withBreaks, type Breaks } from './book-breaks.ts'
import { CHARACTER_NAME, CLOSES_SENTENCE, ELLIPSIS_BREAK, HETERONYM, QUOTED_SPEECH, SPEAKABLE, TRAILING_ELLIPSIS } from './patterns.ts'
import type { Runner } from './photo-edit-run.ts'

/** 0 flat/whispered/sad · 1 normal (and narration) · 2 raised/emphatic · 3 shouting/shocked/delighted */
export type Level = 0 | 1 | 2 | 3
export type Choice = 'A' | 'B'
/** How fast a quote is said: −2 very slow, drawn out … 0 normal … +2 rushed, panicked */
export type Pace = -2 | -1 | 0 | 1 | 2
export type Gender = 'm' | 'f' | '?'
export type Age = 'child' | 'teen' | 'adult' | 'elderly' | '?'
/** A speaking character as Claude's pass describes them (the cast picks a voice from this) */
export interface CharacterInfo { readonly gender: Gender; readonly age: Age; readonly manner: string }
export interface Labels {
  readonly quotes: Readonly<Record<number, Level>>
  readonly words: Readonly<Record<number, Choice>>
  /** Who says each quote (only when Claude could tell) */
  readonly speakers?: Readonly<Record<number, string>>
  /** Each quote's pace, when not normal */
  readonly paces?: Readonly<Record<number, Pace>>
  /** The speaking characters met, by name */
  readonly characters?: Readonly<Record<string, CharacterInfo>>
}
/** `pause`: the paragraph ends after it · `beat`: it trails off with "…" and a brief silence follows ·
 * `voice`: a cast character's voice (none → the narrator) · `speed`: the quote's pace as a speed (none → 1) */
export interface VoicePiece {
  readonly text: string; readonly level: Level; readonly pause: boolean; readonly beat: boolean
  readonly voice?: string; readonly speed?: number
  /** The text as the voice gets it, with the book's name sounds in brackets (none → `text`) */
  readonly said?: string
}
/** A book's cast for voicing: character name → voice name on the voice server, and the book's name sounds */
export interface CastVoices {
  readonly voices: Readonly<Record<string, string>>
  readonly names?: NameSounds
  /** The voice for the narration and every quote without one of its own (none: Lyra) */
  readonly narrator?: string
}
interface Run { readonly text: string; readonly level: Level; readonly voice?: string; readonly speed?: number }

interface Word { readonly id: number; readonly word: string }
type Bit = string | Word
interface Segment { readonly bits: readonly Bit[]; readonly quote: number | null }
/** A chapter's paragraphs, each a run of narration and quote segments */
export type MarkedChapter = readonly (readonly Segment[])[]

interface Meaning { readonly meaning: string; readonly say: string }
/** The two meanings of each word and how the voice is told to say it (a spelling it cannot misread) */
const HETERONYMS: Readonly<Record<string, readonly [Meaning, Meaning]>> = {
  read: [{ meaning: 'present tense (I read every day)', say: 'reed' }, { meaning: 'past tense (I read it yesterday)', say: 'red' }],
  lead: [{ meaning: 'to guide, to be first', say: 'leed' }, { meaning: 'the metal', say: 'led' }],
  leads: [{ meaning: 'guides, clues, cables', say: 'leeds' }, { meaning: 'the metal', say: 'leds' }],
  tear: [{ meaning: 'a drop from the eye', say: 'teer' }, { meaning: 'to rip', say: 'tair' }],
  tears: [{ meaning: 'drops from the eye, crying', say: 'teers' }, { meaning: 'rips', say: 'tairs' }],
  wind: [{ meaning: 'moving air', say: 'wind' }, { meaning: 'to turn or coil, a winding path', say: 'wynd' }],
  winds: [{ meaning: 'moving air', say: 'winds' }, { meaning: 'turns or coils', say: 'wynds' }],
  live: [{ meaning: 'to be alive, to dwell (they live here)', say: 'liv' }, { meaning: 'alive, happening now (a live wire)', say: 'lyve' }],
  close: [{ meaning: 'to shut', say: 'cloze' }, { meaning: 'near', say: 'clohss' }],
  wound: [{ meaning: 'an injury', say: 'woond' }, { meaning: 'wrapped, turned (past of wind)', say: 'wownd' }],
  wounds: [{ meaning: 'injuries', say: 'woonds' }, { meaning: 'wraps, turns', say: 'wownds' }],
  bow: [{ meaning: 'to bend at the waist, the front of a ship', say: 'bough' }, { meaning: 'a ribbon knot, the archery weapon', say: 'boh' }],
  bows: [{ meaning: 'bends at the waist, fronts of ships', say: 'boughs' }, { meaning: 'ribbon knots, archery weapons', say: 'bohs' }],
  row: [{ meaning: 'a line, to use oars', say: 'roh' }, { meaning: 'a loud argument', say: 'rau' }],
  rows: [{ meaning: 'lines, uses oars', say: 'rohs' }, { meaning: 'loud arguments', say: 'raus' }],
  dove: [{ meaning: 'the bird', say: 'duv' }, { meaning: 'dived', say: 'dohv' }],
  minute: [{ meaning: 'sixty seconds', say: 'minnit' }, { meaning: 'tiny', say: 'my-newt' }],
  bass: [{ meaning: 'low sound, the instrument', say: 'base' }, { meaning: 'the fish', say: 'bass' }],
  sow: [{ meaning: 'to plant seeds', say: 'soh' }, { meaning: 'a female pig', say: 'sau' }],
  sows: [{ meaning: 'plants seeds', say: 'sohs' }, { meaning: 'female pigs', say: 'saus' }],
}
const CHOICES: readonly Choice[] = ['A', 'B']
const LEVELS: readonly Level[] = [0, 1, 2, 3]
const PACES: readonly Pace[] = [-2, -1, 0, 1, 2]
const GENDERS: readonly Gender[] = ['m', 'f', '?']
const AGES: readonly Age[] = ['child', 'teen', 'adult', 'elderly', '?']
const UNKNOWN = '?'
const PARAGRAPH_BREAK = '\n\n'
const PROMPT_RETRIES = 1
/** A piece starting with one of these joins the one before without a space ("“Hi”" + ", she said") */
const CLOSING_PUNCTUATION: readonly string[] = [',', '.', ';', ':', '!', '?', ')', '…']

/** Pieces of `text` split around every match of `pattern`: [before, match, between, match, …, after] with the matches flagged */
function splitAround(text: string, pattern: RegExp): { readonly text: string; readonly hit: boolean }[] {
  const matches = [...text.matchAll(pattern)]
  const { parts, at } = matches.reduce<{ parts: { text: string; hit: boolean }[]; at: number }>((acc, m) => ({
    parts: [...acc.parts, { text: text.slice(acc.at, m.index), hit: false }, { text: m[0], hit: true }],
    at: (m.index ?? 0) + m[0].length,
  }), { parts: [], at: 0 })
  return [...parts, { text: text.slice(at), hit: false }].filter(p => p.text !== '')
}

interface Counters { readonly q: number; readonly h: number }

function markSegment(text: string, quote: boolean, n: Counters): { segment: Segment; next: Counters } {
  const pieces = splitAround(text, HETERONYM)
  const { bits, h } = pieces.reduce<{ bits: Bit[]; h: number }>((acc, p) => (p.hit
    ? { bits: [...acc.bits, { id: acc.h + 1, word: p.text }], h: acc.h + 1 }
    : { bits: [...acc.bits, p.text], h: acc.h }), { bits: [], h: n.h })
  const q = quote ? n.q + 1 : n.q
  return { segment: { bits, quote: quote ? q : null }, next: { q, h } }
}

/** The chapter's paragraphs with quotes and words spelled alike numbered (Q1, Q2 … and H1, H2 … through the chapter) */
export function markChapter(text: string): MarkedChapter {
  const paragraphs = text.split(PARAGRAPH_BREAK).map(p => p.trim()).filter(Boolean)
  return paragraphs.reduce<{ out: Segment[][]; n: Counters }>((acc, paragraph) => {
    const { segs, n } = splitAround(paragraph, QUOTED_SPEECH).reduce<{ segs: Segment[]; n: Counters }>((inner, part) => {
      const { segment, next } = markSegment(part.text, part.hit, inner.n)
      return { segs: [...inner.segs, segment], n: next }
    }, { segs: [], n: acc.n })
    return { out: [...acc.out, segs], n }
  }, { out: [], n: { q: 0, h: 0 } }).out
}

const isWord = (b: Bit): b is Word => typeof b !== 'string'

function paragraphPrompt(segments: readonly Segment[]): string {
  return segments.map(s => {
    const body = s.bits.map(b => (isWord(b) ? `[H${b.id}]${b.word}[/H${b.id}]` : b)).join('')
    return s.quote === null ? body : `[Q${s.quote}]${body}[/Q${s.quote}]`
  }).join('')
}

/** The chapter as Claude sees it: [Q1]…[/Q1] around spoken lines, [H1]…[/H1] around words spelled alike */
export function promptText(marked: MarkedChapter): string {
  return marked.map(paragraphPrompt).join(PARAGRAPH_BREAK)
}

/** "Tear" → "Teer": the respelling keeps a leading capital */
function withCase(original: string, say: string): string {
  const first = original.charAt(0)
  return first !== first.toLowerCase() ? say.charAt(0).toUpperCase() + say.slice(1) : say
}

function spokenBit(b: Bit, labels: Labels): string {
  if (!isWord(b)) return b
  const choice = labels.words[b.id]
  const meanings = HETERONYMS[b.word.toLowerCase()]
  if (!choice || !meanings) return b.word
  return withCase(b.word, meanings[CHOICES.indexOf(choice)]!.say)
}

/** The piece stops mid-sentence, so the next piece carries on its sentence (a rated quote cut out of its sentence, or
 * a sentence too long for one piece) – the two should join without a pause */
export const runsOn = (text: string): boolean => !CLOSES_SENTENCE.test(text)

const joinPieces = (a: string, b: string): string => (CLOSING_PUNCTUATION.includes(b.charAt(0)) ? `${a}${b}` : `${a} ${b}`)

/**
 * What the voice reads: per paragraph, runs of text with the same level (a rated quote on its own), each cut to `max`
 * characters; the pause follows a paragraph's last piece (not the chapter's last). Without labels every paragraph is
 * one run at the narration level – the reading of before.
 */
export function voicePieces(marked: MarkedChapter, labels: Labels, max: number, cast?: CastVoices, breaks?: Breaks, ellipsisBeats = true): VoicePiece[] {
  /** A quote's voice and speed, with a cast only (Chatterbox and Kokoro read as before) */
  const castOf = (quote: number | null): { voice?: string; speed?: number } => {
    if (!cast) return {}
    if (quote === null) return cast.narrator ? { voice: cast.narrator } : {}
    const voice = cast.voices[labels.speakers?.[quote] ?? ''] ?? cast.narrator
    const speed = C.PACE_SPEEDS[labels.paces?.[quote] ?? C.NORMAL_PACE]
    return { ...(voice ? { voice } : {}), ...(speed !== undefined && speed !== 1 ? { speed } : {}) }
  }
  const same = (a: Run, b: Run): boolean => a.level === b.level && a.voice === b.voice && a.speed === b.speed
  /** Two runs as one; the one with something to say keeps its level, voice and speed */
  const joined = (a: Run, b: Run): Run => ({ ...(SPEAKABLE.test(a.text) ? a : b), text: joinPieces(a.text, b.text) })
  // A run with nothing to say ("…" between two quotes) joins its neighbour: the voice cannot read it alone
  const merge = (acc: Run[], r: Run): Run[] => {
    const last = acc.at(-1)
    return last && (same(last, r) || !SPEAKABLE.test(r.text) || !SPEAKABLE.test(last.text))
      ? [...acc.slice(0, -1), joined(last, r)] : [...acc, r]
  }
  const mergeLoose = (acc: Run[], p: Run): Run[] => {
    const last = acc.at(-1)
    return last && (!SPEAKABLE.test(p.text) || !SPEAKABLE.test(last.text)) ? [...acc.slice(0, -1), joined(last, p)] : [...acc, p]
  }
  return marked.flatMap((segments, i) => {
    const runs = segments
      .map((s): Run => ({
        text: withBreaks(s.bits.map(b => spokenBit(b, labels)).join('').trim(), breaks?.[i + 1] ?? []),
        level: s.quote === null ? C.NARRATION_LEVEL as Level : labels.quotes[s.quote] ?? C.NARRATION_LEVEL as Level,
        ...castOf(s.quote),
      }))
      .filter(r => r.text !== '')
      .reduce<Run[]>(merge, [])
    const pieces = runs
      // an ellipsis is a piece end with a beat after it, unless it weighs as a comma (`ellipsisBeats` off: the Qwen reader)
      .flatMap(r => speechChunks(r.text, max).flatMap(c => (ellipsisBeats ? c.split(ELLIPSIS_BREAK) : [c])).map((text): Run => ({ ...r, text })))
      .reduce<Run[]>(mergeLoose, [])
      .filter(p => SPEAKABLE.test(p.text))
    const lastParagraph = i === marked.length - 1
    return pieces.map((p, j) => {
      const pause = !lastParagraph && j === pieces.length - 1
      const { text, level, ...voiced } = p
      const plain = unbroken(text)
      const said = cast?.names ? withNames(plain, cast.names) : plain
      return { text, level, ...voiced, ...(said === text ? {} : { said }), pause, beat: ellipsisBeats && !pause && j < pieces.length - 1 && TRAILING_ELLIPSIS.test(p.text) }
    })
  })
}

/** The chapter's paragraphs as plain text (what Claude marks natural breaks in) */
export function plainParagraphs(marked: MarkedChapter): string[] {
  return marked.map(segments => segments.map(s => s.bits.map(b => (isWord(b) ? b.word : b)).join('')).join('').trim())
}

/** The instructions for one section of a chapter; `known`: characters named in earlier sections and chapters */
export function labelPrompt(sectionText: string, known: readonly string[] = []): string {
  const words = [...new Set([...sectionText.matchAll(HETERONYM)].map(m => m[0].toLowerCase()))]
  const meanings = words.flatMap(w => {
    const pair = HETERONYMS[w]
    return pair ? [`${w}: A = ${pair[0].meaning}; B = ${pair[1].meaning}`] : []
  })
  return [
    'You help an audiobook narrator perform a chapter. Do NOT rewrite, summarise or correct any text. Answer only with numbers and letters.',
    'Spoken lines are marked [Q<n>]…[/Q<n>]. For each, say how animated it is spoken, judging from the story:',
    '0 = flat, whispered, muttered, sad or tired · 1 = ordinary talk · 2 = raised, eager, emphatic, angry · 3 = shouting, shocked, terrified or delighted.',
    'Also give each spoken line its speaker (s: the character\'s name as the book calls them, "?" if you cannot tell) and the pace it is said at',
    '(p: -2 very slow, drawn out or exhausted · -1 slower, hesitant · 0 normal · 1 quicker, eager · 2 rushed, panicked or breathless).',
    'Under C, describe every speaker you name: g = m, f or ?; a = child, teen, adult, elderly or ?; m = a few words on how they speak.',
    ...(known.length > 0 ? [`Known characters: ${known.join(', ')}. Use exactly these names for them.`] : []),
    ...(meanings.length > 0
      ? ['Some words are marked [H<n>]…[/H<n>]. For each, say which meaning it has here:', ...meanings]
      : []),
    'Reply with ONLY this JSON and nothing else: {"Q":{"1":{"l":2,"s":"Anne","p":1},"2":{"l":0,"s":"?","p":0}},"H":{"1":"A"},"C":{"Anne":{"g":"f","a":"child","m":"chatty, eager"}}}',
    '',
    sectionText,
  ].join('\n')
}

function idsIn(o: unknown, max: number): [number, unknown][] {
  if (typeof o !== 'object' || o === null || Array.isArray(o)) return []
  return Object.entries(o as Record<string, unknown>).flatMap(([k, v]) => {
    const id = Number(k)
    return Number.isInteger(id) && id >= 1 && id <= max ? [[id, v] as [number, unknown]] : []
  })
}

const nameOf = (v: unknown): string | null => {
  const name = typeof v === 'string' ? v.trim() : ''
  return CHARACTER_NAME.test(name) ? name : null
}

/** A character as Claude described them; an unknown gender or age becomes "?" */
function characterOf(v: unknown): CharacterInfo {
  const o = (typeof v === 'object' && v !== null ? v : {}) as { g?: unknown; a?: unknown; m?: unknown }
  return {
    gender: GENDERS.includes(o.g as Gender) ? o.g as Gender : UNKNOWN,
    age: AGES.includes(o.a as Age) ? o.a as Age : UNKNOWN,
    manner: typeof o.m === 'string' ? o.m.trim().slice(0, C.MANNER_MAX_CHARS) : '',
  }
}

/** Only the parts that hold something, so labels without a cast look as they always did */
function labelsOf(quotes: Record<number, Level>, words: Record<number, Choice>, speakers: Record<number, string>,
  paces: Record<number, Pace>, characters: Record<string, CharacterInfo>): Labels {
  return {
    quotes, words,
    ...(Object.keys(speakers).length > 0 ? { speakers } : {}),
    ...(Object.keys(paces).length > 0 ? { paces } : {}),
    ...(Object.keys(characters).length > 0 ? { characters } : {}),
  }
}

function charactersIn(o: unknown): Record<string, CharacterInfo> {
  if (typeof o !== 'object' || o === null || Array.isArray(o)) return {}
  return Object.fromEntries(Object.entries(o).flatMap(([k, v]) => {
    const name = nameOf(k)
    return name ? [[name, characterOf(v)]] : []
  }))
}

/** Claude's answer, checked: only ratings 0–3 for quotes 1…maxQuote, A/B for words 1…maxWord, names that look like
 * names and paces −2…2 survive; a quote's answer is its level alone (older form) or {l, s, p}; null if no JSON */
export function parseLabels(raw: string, maxQuote: number, maxWord: number): Labels | null {
  const o = objectIn(raw)
  if (!o) return null
  const answers = idsIn(o.Q, maxQuote).map(([id, v]) => [id, typeof v === 'object' && v !== null ? v as Record<string, unknown> : { l: v }] as const)
  const quotes = Object.fromEntries(answers.filter(([, v]) => LEVELS.includes(v.l as Level)).map(([id, v]) => [id, v.l as Level]))
  const speakers = Object.fromEntries(answers.flatMap(([id, v]) => {
    const name = nameOf(v.s)
    return name ? [[id, name]] : []
  }))
  const paces = Object.fromEntries(answers
    .filter(([, v]) => PACES.includes(v.p as Pace) && v.p !== C.NORMAL_PACE).map(([id, v]) => [id, v.p as Pace]))
  const words = Object.fromEntries(idsIn(o.H, maxWord).filter(([, v]) => CHOICES.includes(v as Choice)))
  return labelsOf(quotes, words as Record<number, Choice>, speakers, paces, charactersIn(o.C))
}

/** Every name a chapter's labels know: its characters and its speakers */
export function namesIn(labels: Labels | null): string[] {
  if (!labels) return []
  return [...new Set([...Object.keys(labels.characters ?? {}), ...Object.values(labels.speakers ?? {})])]
}

/** Paragraphs grouped so each group's prompt text stays near `size` characters (a paragraph is never split) */
function sectionsOf(marked: MarkedChapter, size: number): string[] {
  return marked.map(paragraphPrompt).reduce<string[]>((acc, p) => {
    const last = acc.at(-1)
    return last !== undefined && last.length + p.length <= size ? [...acc.slice(0, -1), `${last}${PARAGRAPH_BREAK}${p}`] : [...acc, p]
  }, [])
}

const counts = (marked: MarkedChapter): Counters => marked.flat().reduce<Counters>((n, s) => ({
  q: s.quote ?? n.q,
  h: s.bits.filter(isWord).reduce((h, w) => Math.max(h, w.id), n.h),
}), { q: 0, h: 0 })

async function askSection(text: string, run: Runner, model: string, max: Counters, known: readonly string[], triesLeft: number): Promise<Labels | null> {
  // Outside the repo: no project CLAUDE.md, hooks or MCP config for a pure text task
  const result = await run(claudeCommand(model), C.LABEL_PASS_TIMEOUT_MS, labelPrompt(text, known), tmpdir())
  const parsed = result.ok ? parseLabels(result.stdout, max.q, max.h) : null
  if (parsed || triesLeft <= 0) return parsed
  return askSection(text, run, model, max, known, triesLeft - 1)
}

/** Two sections' labels as one; a character keeps the description they were first given */
function merged(done: Labels | null, got: Labels): Labels {
  return labelsOf(
    { ...done?.quotes, ...got.quotes }, { ...done?.words, ...got.words }, { ...done?.speakers, ...got.speakers },
    { ...done?.paces, ...got.paces }, { ...got.characters, ...done?.characters })
}

async function passFrom(sections: readonly string[], run: Runner, model: string, max: Counters, known: readonly string[], done: Labels | null): Promise<Labels | null> {
  const [first, ...rest] = sections
  if (first === undefined) return done
  const got = await askSection(first, run, model, max, known, PROMPT_RETRIES)
  const next = got ? merged(done, got) : done
  return passFrom(rest, run, model, max, [...new Set([...known, ...namesIn(got)])], next)
}

/**
 * Claude's labels for a chapter, section by section (`sectionChars` each); a section without a usable answer is read
 * plainly. Null when no section answered; empty labels (and no call) when the chapter has nothing to rate.
 * `known`: the book's characters so far, so a name is said the same way in every section and chapter.
 */
export async function runLabelPass(marked: MarkedChapter, run: Runner, model: string, sectionChars: number = C.LABEL_SECTION_CHARS,
  known: readonly string[] = []): Promise<Labels | null> {
  const max = counts(marked)
  if (max.q === 0 && max.h === 0) return { quotes: {}, words: {} }
  const sections = sectionsOf(marked, sectionChars).filter(s => s.includes('[Q') || s.includes('[H'))
  return passFrom(sections, run, model, max, known, null)
}

/** A chapter's labels as saved: with the version, so labels from before speakers existed are asked again */
export function labelsFile(labels: Labels): string {
  return JSON.stringify({ version: C.LABELS_VERSION, ...labels })
}

/** Whether a saved labels file has this version's parts (speakers, paces, characters) */
export function labelsUpToDate(raw: string): boolean {
  try {
    const o: unknown = JSON.parse(raw)
    return typeof o === 'object' && o !== null && (o as { version?: unknown }).version === C.LABELS_VERSION
  } catch {
    return false
  }
}

/** Labels read back from a chapter's labels file; empty labels when the file is not valid */
export function labelsFromFile(raw: string): Labels {
  try {
    const o: unknown = JSON.parse(raw)
    const { quotes, words, speakers, paces, characters } = (o ?? {}) as Record<string, unknown>
    const any = Number.MAX_SAFE_INTEGER
    return labelsOf(
      Object.fromEntries(idsIn(quotes, any).filter(([, v]) => LEVELS.includes(v as Level))) as Record<number, Level>,
      Object.fromEntries(idsIn(words, any).filter(([, v]) => CHOICES.includes(v as Choice))) as Record<number, Choice>,
      Object.fromEntries(idsIn(speakers, any).flatMap(([id, v]) => {
        const name = nameOf(v)
        return name ? [[id, name]] : []
      })),
      Object.fromEntries(idsIn(paces, any).filter(([, v]) => PACES.includes(v as Pace) && v !== C.NORMAL_PACE)) as Record<number, Pace>,
      charactersIn(savedAsAnswer(characters)),
    )
  } catch {
    return { quotes: {}, words: {} }
  }
}

/** Saved characters ({gender, age, manner}) in the answer's form ({g, a, m}), so they pass the same checks */
function savedAsAnswer(o: unknown): unknown {
  if (typeof o !== 'object' || o === null || Array.isArray(o)) return {}
  return Object.fromEntries(Object.entries(o).map(([name, v]) => {
    const c = (typeof v === 'object' && v !== null ? v : {}) as { gender?: unknown; age?: unknown; manner?: unknown }
    return [name, { g: c.gender, a: c.age, m: c.manner }]
  }))
}
