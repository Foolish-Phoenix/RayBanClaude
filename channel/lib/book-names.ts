/**
 * Name sounds: each character's name is said the same way throughout a book (OmniVoice only). Once a book's cast is
 * known, Claude gives every name word its sounds as CMU dictionary phonemes; code checks them, saves them per book
 * (names.json, never changed once set – the user may edit the file) and puts them in brackets where the name appears,
 * which OmniVoice reads as a pronunciation. Whisper still checks each take against the plain text.
 * Example: "said Agatha." → "said [AE1 G AH0 TH AH0]."; "Agatha's" → "[AE1 G AH0 TH AH0 Z]".
 */

import { existsSync, readFileSync, renameSync, writeFileSync } from 'fs'
import * as C from './constants.ts'
import { objectIn } from './book-claude.ts'
import { NAME_SOUNDS, NAME_WORD, POSSESSIVE_END } from './patterns.ts'

/** A book's name words and their sounds: { "Agatha": "AE1 G AH0 TH AH0" } */
export type NameSounds = Readonly<Record<string, string>>

/** The words of the cast's names that could need their sounds, once each (short ones are left to the voice) */
export function nameWords(names: readonly string[]): string[] {
  const words = names.flatMap(name => [...name.matchAll(NAME_WORD)].map(m => m[0].replace(POSSESSIVE_END, '')))
  return [...new Set(words.filter(w => w.length >= C.NAME_MIN_LETTERS))]
}

export function namesPrompt(words: readonly string[]): string {
  return [
    'These are names of characters in a novel that a text-to-speech voice will read aloud. For each name, give its',
    'pronunciation as CMU pronouncing dictionary phonemes (ARPAbet: upper case, a stress digit 0/1/2 on every vowel, one',
    'space apart) – the way the author most likely means it, else the usual English reading. Leave out names that are',
    'also ordinary English words (Will, Hope, Rose) and titles (Mrs, Doctor).',
    'Answer with JSON only, e.g. {"Agatha": "AE1 G AH0 TH AH0", "Siobhan": "SH IH0 V AO1 N"}.',
    `Names: ${words.join(', ')}`,
  ].join('\n')
}

/** Claude's sounds for the names asked about; anything else, or not valid phonemes, is left out */
export function parseNames(raw: string, asked: readonly string[]): Record<string, string> {
  const answer = objectIn(raw) ?? {}
  return Object.fromEntries(asked.flatMap(word => {
    const sounds = answer[word]
    return typeof sounds === 'string' && NAME_SOUNDS.test(sounds.trim()) ? [[word, sounds.trim()]] : []
  }))
}

/** A possessive's ending sound after the name's last sound: -iz, -s or -z */
const possessive = (sounds: string): string => {
  const last = sounds.split(' ').at(-1) ?? ''
  if ((C.NAME_SIBILANT_END as readonly string[]).includes(last)) return ' IH0 Z'
  return (C.NAME_VOICELESS_END as readonly string[]).includes(last) ? ' S' : ' Z'
}

/** The text as OmniVoice gets it: every known name (and its possessive) as its sounds in brackets */
export function withNames(text: string, names: NameSounds): string {
  if (Object.keys(names).length === 0) return text
  return text.replace(NAME_WORD, word => {
    const base = word.replace(POSSESSIVE_END, '')
    const sounds = Object.hasOwn(names, base) ? names[base] : undefined
    if (!sounds) return word
    return `[${sounds}${base === word ? '' : possessive(sounds)}]`
  })
}

/** The book's name sounds with the new words asked once; a saved name never changes; Claude unreachable → as saved */
export async function settleNames(existing: NameSounds, words: readonly string[],
  ask: (prompt: string) => Promise<string | null>): Promise<NameSounds> {
  const missing = words.filter(w => !Object.hasOwn(existing, w))
  if (missing.length === 0) return existing
  const raw = await ask(namesPrompt(missing))
  return raw ? { ...parseNames(raw, missing), ...existing } : existing
}

export function readNames(file: string): NameSounds {
  if (!existsSync(file)) return {}
  try {
    const o = objectIn(readFileSync(file, 'utf8')) ?? {}
    const words = Object.keys(o).filter(w => nameWords([w]).includes(w))
    return parseNames(JSON.stringify(o), words)
  } catch {
    return {}
  }
}

export function writeNames(file: string, names: NameSounds): void {
  writeFileSync(`${file}.part`, JSON.stringify(names, null, 2))
  renameSync(`${file}.part`, file)
}
