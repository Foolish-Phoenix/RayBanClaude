/**
 * A book's cast: Lyra narrates, and each character who speaks often enough gets a voice of their own from the voice bank
 * (omni-voice-natural's voicebank: real readers, described by gender, pitch, pace and the user's notes). Claude picks
 * the voices from the characters its chapter pass described; code checks every pick (the voice exists, its gender
 * matches, nobody else in the book has it, the user did not note "skip"). A voice once given never changes – the cast
 * is saved per book (cast.json) and the user can edit it.
 * Example: Matthew (m, elderly, 40 lines) → "m07"; the porter (1 line) stays with Lyra.
 */

import { existsSync, readFileSync, renameSync, writeFileSync } from 'fs'
import * as C from './constants.ts'
import { objectIn } from './book-claude.ts'
import type { Age, CastVoices, CharacterInfo, Gender, Labels } from './book-labels.ts'
import { BANK_VOICE_ID, CHARACTER_NAME, SKIP_NOTE } from './patterns.ts'

export type BankGender = 'male' | 'female'
/** One voice of the bank as the PC's OmniVoice server lists it (GET /voicebank) */
export interface BankVoice { readonly id: string; readonly gender: BankGender; readonly describe: string; readonly notes: string }
/** A character in the book's cast: how Claude described them, how many lines they have, and their bank voice if any */
export interface CastMember extends CharacterInfo { readonly lines: number; readonly voice?: string }
export interface Cast { readonly characters: Readonly<Record<string, CastMember>> }

const BANK_GENDERS: Readonly<Record<string, BankGender>> = { m: 'male', f: 'female' }
const GENDERS: readonly Gender[] = ['m', 'f', '?']
const AGES: readonly Age[] = ['child', 'teen', 'adult', 'elderly', '?']
const UNKNOWN: CharacterInfo = { gender: '?', age: '?', manner: '' }
const EMPTY: Cast = { characters: {} }

const text = (v: unknown): string => (typeof v === 'string' ? v.trim().slice(0, C.BANK_TEXT_MAX_CHARS) : '')

/** The voices of the server's /voicebank answer; anything without a bank id and a gender is left out */
export function parseBank(raw: unknown): BankVoice[] {
  const voices = typeof raw === 'object' && raw !== null ? (raw as { voices?: unknown }).voices : null
  if (!Array.isArray(voices)) return []
  return voices.flatMap((v): BankVoice[] => {
    const o = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>
    const gender = o.gender === 'male' || o.gender === 'female' ? o.gender : null
    return typeof o.id === 'string' && BANK_VOICE_ID.test(o.id) && gender
      ? [{ id: o.id, gender, describe: text(o.describe), notes: text(o.notes) }] : []
  })
}

/** Every speaking character of the book with their lines counted; the first description a chapter gave is kept */
export function tally(chapters: readonly Labels[]): Record<string, CastMember> {
  return chapters.reduce<Record<string, CastMember>>((acc, labels) => {
    const counted = Object.values(labels.speakers ?? {}).reduce<Record<string, CastMember>>((a, name) => {
      const known = a[name] ?? { ...(labels.characters?.[name] ?? UNKNOWN), lines: 0 }
      return { ...a, [name]: { ...known, lines: known.lines + 1 } }
    }, acc)
    const described = Object.entries(labels.characters ?? {}).reduce<Record<string, CastMember>>((a, [name, info]) => {
      const known = a[name]
      return known && known.gender === UNKNOWN.gender && known.manner === '' ? { ...a, [name]: { ...info, lines: known.lines } } : a
    }, counted)
    return described
  }, {})
}

/** Bank voices still free for this book: not given to anyone yet and not noted "skip" by the user */
const usable = (bank: readonly BankVoice[], taken: ReadonlySet<string>): BankVoice[] =>
  bank.filter(v => !taken.has(v.id) && !SKIP_NOTE.test(v.notes))

/** The question for Claude: these characters, these voices, one voice each */
export function castPrompt(wanted: Readonly<Record<string, CastMember>>, bank: readonly BankVoice[], taken: ReadonlySet<string>): string {
  const characters = Object.entries(wanted).map(([name, c]) => `${name}: ${c.gender}, ${c.age}, ${c.lines} lines${c.manner ? ` – ${c.manner}` : ''}`)
  const voices = usable(bank, taken).map(v => `${v.id}: ${v.describe}${v.notes ? ` (notes: ${v.notes})` : ''}`)
  return [
    'You cast an audiobook: a narrator reads the story, and each character below speaks in a voice of their own.',
    'Give each character one voice from the list: the same gender (m = male, f = female), a voice that suits their age and',
    'manner (older or graver characters lower and slower, children and young people higher and livelier), never one voice',
    'for two characters. The user\'s notes on a voice matter most.',
    '',
    'Characters:',
    ...characters,
    '',
    'Voices:',
    ...voices,
    '',
    'Reply with ONLY this JSON and nothing else: {"Matthew":"m07","Anne":"f12"}',
  ].join('\n')
}

/** Claude's picks, checked: a wanted character, a free bank voice of their gender, no voice twice */
export function parseCastAnswer(raw: string, wanted: Readonly<Record<string, { readonly gender: Gender }>>,
  bank: readonly BankVoice[], taken: ReadonlySet<string>): Record<string, string> {
  const o = objectIn(raw)
  if (!o) return {}
  const free = usable(bank, taken)
  return Object.entries(o).reduce<Record<string, string>>((acc, [name, id]) => {
    const character = wanted[name]
    const voice = free.find(v => v.id === id)
    const fits = !!character && !!voice && BANK_GENDERS[character.gender] === voice.gender && !Object.values(acc).includes(voice.id)
    return fits ? { ...acc, [name]: voice.id } : acc
  }, {})
}

/** The characters still to cast: enough lines, a known gender, no voice yet – the most lines first, no more per gender
 * than the bank has free voices for */
function stillToCast(characters: Readonly<Record<string, CastMember>>, bank: readonly BankVoice[], taken: ReadonlySet<string>): Record<string, CastMember> {
  const open = Object.entries(characters)
    .filter(([, c]) => c.voice === undefined && c.lines >= C.CAST_MIN_LINES && BANK_GENDERS[c.gender] !== undefined)
    .sort(([, a], [, b]) => b.lines - a.lines)
  const free = usable(bank, taken)
  const room = (gender: Gender): number => free.filter(v => v.gender === BANK_GENDERS[gender]).length
  return Object.fromEntries(['m', 'f'].flatMap(g => open.filter(([, c]) => c.gender === g).slice(0, room(g as Gender))))
}

/**
 * The book's cast brought up to date: line counts from `tallied`, new characters added, and voices for those who
 * need one (asked from Claude, once more if the answer had nothing usable). Voices already given never change.
 */
export async function settleCast(existing: Cast, tallied: Readonly<Record<string, CastMember>>, bank: readonly BankVoice[],
  ask: (prompt: string) => Promise<string | null>): Promise<Cast> {
  const characters = Object.entries(tallied).reduce<Record<string, CastMember>>((acc, [name, c]) => {
    const known = acc[name]
    return { ...acc, [name]: known ? { ...known, lines: Math.max(known.lines, c.lines) } : c }
  }, { ...existing.characters })
  const taken = new Set(Object.values(characters).flatMap(c => (c.voice ? [c.voice] : [])))
  const wanted = stillToCast(characters, bank, taken)
  if (Object.keys(wanted).length === 0) return { characters }
  const pick = async (triesLeft: number): Promise<Record<string, string>> => {
    const raw = await ask(castPrompt(wanted, bank, taken))
    const picked = raw ? parseCastAnswer(raw, wanted, bank, taken) : {}
    return Object.keys(picked).length > 0 || triesLeft <= 0 || raw === null ? picked : pick(triesLeft - 1)
  }
  const picked = await pick(C.CAST_RETRIES)
  return { characters: Object.fromEntries(Object.entries(characters).map(([name, c]) =>
    [name, picked[name] ? { ...c, voice: picked[name] } : c])) }
}

/** The cast as the voicing needs it: character → voice name on the voice server ("bank-m07") */
export function castVoices(cast: Cast): CastVoices {
  return { voices: Object.fromEntries(Object.entries(cast.characters).flatMap(([name, c]) =>
    (c.voice ? [[name, `${C.BANK_VOICE_PREFIX}${c.voice}`]] : []))) }
}

/**
 * The voice cast for a character, to read a whole book ("Colton" finds "Colton" or "Colton Reed", any case); undefined
 * when the cast has no voice for them
 */
export function readerVoice(cast: Cast, name: string): string | undefined {
  const wanted = name.trim().toLowerCase()
  const voices = castVoices(cast).voices
  const key = Object.keys(voices).find(k => k.toLowerCase() === wanted)
    ?? Object.keys(voices).find(k => k.toLowerCase().split(' ').includes(wanted))
  return key ? voices[key] : undefined
}

/** One saved character through the same checks as Claude's answers (the user may have edited the file) */
function memberOf(v: unknown): CastMember {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>
  const lines = typeof o.lines === 'number' && Number.isInteger(o.lines) && o.lines >= 0 ? o.lines : 0
  return {
    gender: GENDERS.includes(o.gender as Gender) ? o.gender as Gender : '?',
    age: AGES.includes(o.age as Age) ? o.age as Age : '?',
    manner: typeof o.manner === 'string' ? o.manner.trim().slice(0, C.MANNER_MAX_CHARS) : '',
    lines,
    ...(typeof o.voice === 'string' && BANK_VOICE_ID.test(o.voice) ? { voice: o.voice } : {}),
  }
}

/** A book's cast file; an empty cast when it is missing or not valid */
export function readCast(file: string): Cast {
  if (!existsSync(file)) return EMPTY
  try {
    const o: unknown = JSON.parse(readFileSync(file, 'utf8'))
    const characters = (typeof o === 'object' && o !== null ? (o as { characters?: unknown }).characters : null) ?? {}
    if (typeof characters !== 'object' || Array.isArray(characters)) return EMPTY
    return { characters: Object.fromEntries(Object.entries(characters)
      .filter(([name]) => CHARACTER_NAME.test(name)).map(([name, v]) => [name, memberOf(v)])) }
  } catch {
    return EMPTY
  }
}

export function writeCast(file: string, cast: Cast): void {
  writeFileSync(`${file}.part`, JSON.stringify(cast, null, 2))
  renameSync(`${file}.part`, file)
}
