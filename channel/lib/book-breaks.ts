/**
 * Natural breaks (OmniVoice only): where a reader pauses between two word strings that have no punctuation between
 * them – before a long prepositional phrase, between two clauses. Claude marks them once per chapter as word pairs
 * ("couch trying"); code keeps only pairs that stand in their paragraph with nothing but a space between, saves them
 * (chapters/NNN.breaks.json) and marks them in the text Whisper checks ("couch| trying"), never in what the voice reads.
 * Inside a phrase the pause between words is cut to 0.05 s; at a break her own pause stays (the user).
 */

import { existsSync, readFileSync, renameSync, writeFileSync } from 'fs'
import * as C from './constants.ts'
import { objectIn } from './book-claude.ts'
import { BREAK_MARK, ONLY_SPACE, WORD_TOKEN } from './patterns.ts'

/** A chapter's breaks: paragraph number (from 1) → word pairs, lower case ("couch trying") */
export type Breaks = Readonly<Record<number, readonly string[]>>

export function breaksPrompt(paragraphs: readonly string[]): string {
  return [
    'You help an audiobook narrator phrase a chapter. Do NOT rewrite any text.',
    'Find where a good reader takes a short natural pause between two words that have NO punctuation between them:',
    'between clauses, before a long prepositional phrase or a "while"/"because"/"and"-clause, after a long subject.',
    'Not inside a short phrase, not where there is already a comma or other punctuation. Most short sentences have none.',
    'Give each break as the two words around it, exactly as written, under the paragraph number.',
    'Reply with ONLY JSON, e.g. {"1": ["couch trying"]} – {} when there are none.',
    '',
    ...paragraphs.map((p, i) => `[${i + 1}] ${p}`),
  ].join('\n')
}

const lower = (word: string): string => word.toLowerCase()

/** The pair as found in `text`: the position right after its first word, or -1 */
function pairAt(text: string, pair: string): number {
  const [first, second, ...rest] = [...pair.matchAll(WORD_TOKEN)].map(m => lower(m[0]))
  if (!first || !second || rest.length > 0) return -1
  const tokens = [...text.matchAll(WORD_TOKEN)]
  const hit = tokens.findIndex((t, i) => {
    const next = tokens[i + 1]
    if (!next || lower(t[0]) !== first || lower(next[0]) !== second) return false
    return ONLY_SPACE.test(text.slice(t.index! + t[0].length, next.index))
  })
  return hit < 0 ? -1 : tokens[hit]!.index! + tokens[hit]![0].length
}

/** Claude's breaks that stand in their paragraph; anything else is left out */
export function parseBreaks(raw: string, paragraphs: readonly string[]): Breaks {
  const answer = objectIn(raw) ?? {}
  return Object.fromEntries(Object.entries(answer).flatMap(([key, pairs]) => {
    const n = Number(key)
    const paragraph = Number.isInteger(n) ? paragraphs[n - 1] : undefined
    if (paragraph === undefined || !Array.isArray(pairs)) return []
    const kept = pairs.filter((p): p is string => typeof p === 'string' && p.length <= C.BREAK_PAIR_MAX_CHARS)
      .map(p => lower(p.trim())).filter(p => pairAt(paragraph, p) >= 0)
    return kept.length > 0 ? [[n, [...new Set(kept)]]] : []
  }))
}

/** The text with each break marked right after its first word ("couch| trying"); pairs not in it are left out */
export function withBreaks(text: string, pairs: readonly string[]): string {
  const at = [...new Set(pairs.map(p => pairAt(text, p)).filter(i => i >= 0))].sort((a, b) => b - a)
  return at.reduce((t, i) => `${t.slice(0, i)}${C.BREAK_MARK_CHAR}${t.slice(i)}`, text)
}

/** The text without break marks: what the voice reads */
export const unbroken = (text: string): string => text.replace(BREAK_MARK, '')

/** A chapter's saved breaks, or null when not asked yet (or the file is not valid) */
export function readBreaks(file: string): Breaks | null {
  if (!existsSync(file)) return null
  try {
    const o = JSON.parse(readFileSync(file, 'utf8')) as unknown
    if (typeof o !== 'object' || o === null || Array.isArray(o)) return null
    return Object.fromEntries(Object.entries(o as Record<string, unknown>).flatMap(([k, v]) =>
      (Array.isArray(v) ? [[Number(k), v.filter((p): p is string => typeof p === 'string')]] : [])))
  } catch {
    return null
  }
}

export function writeBreaks(file: string, breaks: Breaks): void {
  writeFileSync(`${file}.part`, JSON.stringify(breaks))
  renameSync(`${file}.part`, file)
}
