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
import { claudeCommand, objectIn } from './book-claude.ts'
import { speechChunks } from './book-text.ts'
import { CLOSES_SENTENCE, ELLIPSIS_BREAK, HETERONYM, QUOTED_SPEECH, SPEAKABLE, TRAILING_ELLIPSIS } from './patterns.ts'
import type { Runner } from './photo-edit-run.ts'

/** 0 flat/whispered/sad · 1 normal (and narration) · 2 raised/emphatic · 3 shouting/shocked/delighted */
export type Level = 0 | 1 | 2 | 3
export type Choice = 'A' | 'B'
export interface Labels {
  readonly quotes: Readonly<Record<number, Level>>
  readonly words: Readonly<Record<number, Choice>>
}
/** `pause`: the paragraph ends after it · `beat`: it trails off with "…" and a brief silence follows */
export interface VoicePiece { readonly text: string; readonly level: Level; readonly pause: boolean; readonly beat: boolean }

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
export function voicePieces(marked: MarkedChapter, labels: Labels, max: number): VoicePiece[] {
  return marked.flatMap((segments, i) => {
    const runs = segments
      .map(s => ({
        text: s.bits.map(b => spokenBit(b, labels)).join('').trim(),
        level: s.quote === null ? C.NARRATION_LEVEL as Level : labels.quotes[s.quote] ?? C.NARRATION_LEVEL as Level,
      }))
      .filter(r => r.text !== '')
      .reduce<{ text: string; level: Level }[]>((acc, r) => {
        const last = acc.at(-1)
        // A run with nothing to say ("…" between two quotes) joins its neighbour: Chatterbox cannot voice it alone
        return last && (last.level === r.level || !SPEAKABLE.test(r.text) || !SPEAKABLE.test(last.text))
          ? [...acc.slice(0, -1), { text: joinPieces(last.text, r.text), level: SPEAKABLE.test(last.text) ? last.level : r.level }]
          : [...acc, r]
      }, [])
    const pieces = runs
      .flatMap(r => speechChunks(r.text, max).flatMap(c => c.split(ELLIPSIS_BREAK)).map(text => ({ text, level: r.level })))
      .reduce<{ text: string; level: Level }[]>((acc, p) => {
        const last = acc.at(-1)
        return last && (!SPEAKABLE.test(p.text) || !SPEAKABLE.test(last.text))
          ? [...acc.slice(0, -1), { text: joinPieces(last.text, p.text), level: SPEAKABLE.test(last.text) ? last.level : p.level }]
          : [...acc, p]
      }, [])
      .filter(p => SPEAKABLE.test(p.text))
    const lastParagraph = i === marked.length - 1
    return pieces.map((p, j) => {
      const pause = !lastParagraph && j === pieces.length - 1
      return { ...p, pause, beat: !pause && j < pieces.length - 1 && TRAILING_ELLIPSIS.test(p.text) }
    })
  })
}

/** The instructions for one section of a chapter */
export function labelPrompt(sectionText: string): string {
  const words = [...new Set([...sectionText.matchAll(HETERONYM)].map(m => m[0].toLowerCase()))]
  const meanings = words.flatMap(w => {
    const pair = HETERONYMS[w]
    return pair ? [`${w}: A = ${pair[0].meaning}; B = ${pair[1].meaning}`] : []
  })
  return [
    'You help an audiobook narrator perform a chapter. Do NOT rewrite, summarise or correct any text. Answer only with numbers and letters.',
    'Spoken lines are marked [Q<n>]…[/Q<n>]. For each, say how animated it is spoken, judging from the story:',
    '0 = flat, whispered, muttered, sad or tired · 1 = ordinary talk · 2 = raised, eager, emphatic, angry · 3 = shouting, shocked, terrified or delighted.',
    ...(meanings.length > 0
      ? ['Some words are marked [H<n>]…[/H<n>]. For each, say which meaning it has here:', ...meanings]
      : []),
    'Reply with ONLY this JSON and nothing else: {"Q":{"1":2,"2":0},"H":{"1":"A"}}',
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

/** Claude's answer, checked: only ratings 0–3 for quotes 1…maxQuote and A/B for words 1…maxWord survive; null if no JSON */
export function parseLabels(raw: string, maxQuote: number, maxWord: number): Labels | null {
  const o = objectIn(raw)
  if (!o) return null
  const quotes = Object.fromEntries(idsIn(o.Q, maxQuote).filter(([, v]) => LEVELS.includes(v as Level)))
  const words = Object.fromEntries(idsIn(o.H, maxWord).filter(([, v]) => CHOICES.includes(v as Choice)))
  return { quotes, words } as Labels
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

async function askSection(text: string, run: Runner, model: string, max: Counters, triesLeft: number): Promise<Labels | null> {
  // Outside the repo: no project CLAUDE.md, hooks or MCP config for a pure text task
  const result = await run(claudeCommand(model), C.LABEL_PASS_TIMEOUT_MS, labelPrompt(text), tmpdir())
  const parsed = result.ok ? parseLabels(result.stdout, max.q, max.h) : null
  if (parsed || triesLeft <= 0) return parsed
  return askSection(text, run, model, max, triesLeft - 1)
}

async function passFrom(sections: readonly string[], run: Runner, model: string, max: Counters, done: Labels | null): Promise<Labels | null> {
  const [first, ...rest] = sections
  if (first === undefined) return done
  const got = await askSection(first, run, model, max, PROMPT_RETRIES)
  const merged = got ? { quotes: { ...done?.quotes, ...got.quotes }, words: { ...done?.words, ...got.words } } : done
  return passFrom(rest, run, model, max, merged)
}

/**
 * Claude's labels for a chapter, section by section (`sectionChars` each); a section without a usable answer is read
 * plainly. Null when no section answered; empty labels (and no call) when the chapter has nothing to rate.
 */
export async function runLabelPass(marked: MarkedChapter, run: Runner, model: string, sectionChars: number = C.LABEL_SECTION_CHARS): Promise<Labels | null> {
  const max = counts(marked)
  if (max.q === 0 && max.h === 0) return { quotes: {}, words: {} }
  const sections = sectionsOf(marked, sectionChars).filter(s => s.includes('[Q') || s.includes('[H'))
  return passFrom(sections, run, model, max, null)
}

/** Labels read back from a chapter's labels file; empty labels when the file is not valid */
export function labelsFromFile(raw: string): Labels {
  try {
    const o: unknown = JSON.parse(raw)
    const { quotes, words } = (o ?? {}) as { quotes?: unknown; words?: unknown }
    return {
      quotes: Object.fromEntries(idsIn(quotes, Number.MAX_SAFE_INTEGER).filter(([, v]) => LEVELS.includes(v as Level))),
      words: Object.fromEntries(idsIn(words, Number.MAX_SAFE_INTEGER).filter(([, v]) => CHOICES.includes(v as Choice))),
    } as Labels
  } catch {
    return { quotes: {}, words: {} }
  }
}
