/**
 * Splitting a reply for faster speech: the first sentence(s) are voiced and sent at once,
 * the rest is voiced while the first part already plays on the glasses.
 */

import { MIN_FIRST_SPEECH_CHARS } from './constants.ts'
import { SENTENCE_GAP } from './patterns.ts'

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
  return { first: sentences.slice(0, end).join(' '), rest: sentences.slice(end).join(' ') }
}
