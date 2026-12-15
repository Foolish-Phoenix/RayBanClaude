/**
 * Splitting a reply for faster speech: the first sentence(s) are voiced and sent at once,
 * the rest is voiced while the first part already plays on the glasses.
 */

import { MAX_FIRST_SPEECH_CHARS, MIN_CLAUSE_WORDS, MIN_FIRST_SPEECH_CHARS } from './constants.ts'
import { BALAUR_NAME, CLAUSE_GAP, SENTENCE_GAP, WHITESPACE_RUN } from './patterns.ts'

/** How the name is said: the user pronounces Balaur "Bay-lore" – the voices get that spelling, the screen keeps "Balaur" */
export const SPOKEN_NAME = 'Bay-lore'

/** Text for the voice. Example: "Hi, I am Balaur." → "Hi, I am Bay-lore." */
export function spokenForm(text: string): string {
  return text.replace(BALAUR_NAME, SPOKEN_NAME)
}

export interface SpeechParts {
  readonly first: string
  readonly rest: string
}

/**
 * First part = sentences up to the one that brings it to MIN_FIRST_SPEECH_CHARS; rest = everything after.
 * Example: "Sure. The pie bakes for 45 minutes at 200 degrees. Let it cool." →
 * first "Sure. The pie bakes for 45 minutes at 200 degrees.", rest "Let it cool."
 */
export function splitForSpeech(text: string): SpeechParts {
  const sentences = text.trim().split(SENTENCE_GAP).filter(Boolean)
  const totals = sentences.reduce<number[]>((acc, s) => [...acc, (acc.at(-1) ?? 0) + s.length], [])
  const cut = totals.findIndex(total => total >= MIN_FIRST_SPEECH_CHARS)
  const end = cut === -1 ? sentences.length : cut + 1
  const first = sentences.slice(0, end).join(' ')
  const rest = sentences.slice(end).join(' ')
  return first.length > MAX_FIRST_SPEECH_CHARS ? splitAtClause(first, rest) : { first, rest }
}

/**
 * A long first part starts at the first clause break that has MIN_CLAUSE_WORDS words before it.
 * Example: "The element is the coiled bar at the bottom, and it is burnt out." →
 * first "The element is the coiled bar at the bottom,", rest "and it is burnt out."
 */
function splitAtClause(first: string, rest: string): SpeechParts {
  const clauses = first.split(CLAUSE_GAP)
  const wordTotals = clauses.reduce<number[]>((acc, c) => [...acc, (acc.at(-1) ?? 0) + c.split(WHITESPACE_RUN).length], [])
  const cut = wordTotals.findIndex(total => total >= MIN_CLAUSE_WORDS)
  if (cut === -1 || cut === clauses.length - 1) return { first, rest }
  const head = clauses.slice(0, cut + 1).join(' ')
  const tail = [clauses.slice(cut + 1).join(' '), rest].filter(Boolean).join(' ')
  return { first: head, rest: tail }
}
