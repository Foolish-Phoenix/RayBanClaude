/**
 * Splitting a reply for faster speech: the first sentence(s) are voiced and sent at once,
 * the rest is voiced while the first part already plays on the glasses.
 */

import { MAX_FIRST_SPEECH_CHARS, MIN_CLAUSE_WORDS, MIN_FIRST_SPEECH_CHARS } from './constants.ts'
import { BALAUR_NAME, CLAUSE_GAP, NEW_SENTENCE_AHEAD, SENTENCE_GAP, SUFFIX_ABBREVIATION, TITLE_ABBREVIATION, WHITESPACE_RUN } from './patterns.ts'

/** How the name is said: the user pronounces Balaur "Bay-lore" – the voices get that spelling, the screen keeps "Balaur" */
export const SPOKEN_NAME = 'Bay-lore'

/** How abbreviations are said – with their period they sound like the end of a sentence and the voice stops */
const SPOKEN_ABBREVIATIONS: Readonly<Record<string, string>> = {
  Mr: 'Mister', Mrs: 'Missus', Ms: 'Miz', Dr: 'Doctor', Prof: 'Professor', Capt: 'Captain', Lt: 'Lieutenant',
  Sgt: 'Sergeant', Rev: 'Reverend', Mt: 'Mount', Jr: 'Junior', Sr: 'Senior', vs: 'versus',
}

/** Titles and Jr./Sr./vs. in full. Example: "Mr. Smith Jr. left." → "Mister Smith Junior left." */
export function spokenAbbreviations(text: string): string {
  return text
    .replace(TITLE_ABBREVIATION, (_m, word: string) => SPOKEN_ABBREVIATIONS[word] ?? word)
    .replace(SUFFIX_ABBREVIATION, (m: string, word: string, at: number, whole: string) => {
      const full = SPOKEN_ABBREVIATIONS[word] ?? word
      return NEW_SENTENCE_AHEAD.test(whole.slice(at + m.length)) ? `${full}.` : full
    })
}

/** Text for the voice. Example: "Hi, I am Balaur. Mr. Hale is here." → "Hi, I am Bay-lore. Mister Hale is here." */
export function spokenForm(text: string): string {
  return spokenAbbreviations(text.replace(BALAUR_NAME, SPOKEN_NAME))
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
  const sentences = spokenAbbreviations(text.trim()).split(SENTENCE_GAP).filter(Boolean)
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
