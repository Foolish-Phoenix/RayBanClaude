/**
 * Balaur's three heads: one assistant (Claude), three personalities with their own voices.
 * Claude picks the head per answer; a head the user named ("Hey Sage") always wins.
 */

import {
  HEAD_ATLAS_DEFAULT_SPEED, HEAD_ATLAS_DEFAULT_VOICE, HEAD_MAX_SPEED, HEAD_MIN_SPEED, HEAD_SAGE_DEFAULT_SPEED,
  HEAD_SAGE_DEFAULT_VOICE, HEAD_BELLA_DEFAULT_SPEED, HEAD_BELLA_DEFAULT_VOICE,
} from './constants.ts'
import { cleanTtsVoice } from './tts.ts'

export const HEAD_IDS = ['atlas', 'sage', 'bella'] as const
export type HeadId = (typeof HEAD_IDS)[number]

/** Used when Claude names no head or an unknown one */
export const DEFAULT_HEAD: HeadId = 'sage'

export interface Head {
  readonly name: string
  readonly personality: string
}

export const HEADS: Readonly<Record<HeadId, Head>> = {
  atlas: {
    name: 'Atlas',
    personality: 'the know-it-all: confident, precise, loves the details and explains the why. For specialty work – baking, electrical, plumbing, HVAC, cars, workplace safety, documents.',
  },
  sage: {
    name: 'Sage',
    personality: 'calm and collected: short, steady, reassuring answers, no fuss. For general questions, search, surroundings, translation and phone tasks (timers, reminders, calls).',
  },
  bella: {
    name: 'Bella',
    personality: 'whimsical: playful, curious, full of ideas – a little silly but still useful. For creating – stories, recipes, names, gift ideas, plans, brainstorming.',
  },
}

export interface HeadVoice {
  readonly voice: string
  readonly speed: number
}

const DEFAULT_VOICES: Readonly<Record<HeadId, HeadVoice>> = {
  atlas: { voice: HEAD_ATLAS_DEFAULT_VOICE, speed: HEAD_ATLAS_DEFAULT_SPEED },
  sage: { voice: HEAD_SAGE_DEFAULT_VOICE, speed: HEAD_SAGE_DEFAULT_SPEED },
  bella: { voice: HEAD_BELLA_DEFAULT_VOICE, speed: HEAD_BELLA_DEFAULT_SPEED },
}

export function cleanHead(raw: unknown): HeadId | undefined {
  if (typeof raw !== 'string') return undefined
  const id = raw.trim().toLowerCase()
  return HEAD_IDS.find(h => h === id)
}

/** Speed within 0.5–2.0, or null. Example: "1.3" → 1.3; "fast", "3" → null. */
export function cleanHeadSpeed(raw: unknown): number | null {
  const speed = typeof raw === 'number' ? raw : Number(typeof raw === 'string' && raw.trim() ? raw : NaN)
  return Number.isFinite(speed) && speed >= HEAD_MIN_SPEED && speed <= HEAD_MAX_SPEED ? speed : null
}

/** .env keys of a head, e.g. HEAD_BELLA_VOICE / HEAD_BELLA_SPEED */
export function headEnvKeys(head: HeadId): { readonly voice: string; readonly speed: string } {
  const prefix = `HEAD_${head.toUpperCase()}`
  return { voice: `${prefix}_VOICE`, speed: `${prefix}_SPEED` }
}

/** Kokoro voice and speed per head from the .env; invalid values fall back to the defaults */
export function headVoices(env: Readonly<Record<string, string | undefined>>): Record<HeadId, HeadVoice> {
  const entries = HEAD_IDS.map(head => {
    const keys = headEnvKeys(head)
    return [head, {
      voice: cleanTtsVoice(env[keys.voice]) ?? DEFAULT_VOICES[head].voice,
      speed: cleanHeadSpeed(env[keys.speed]) ?? DEFAULT_VOICES[head].speed,
    }] as const
  })
  return Object.fromEntries(entries) as Record<HeadId, HeadVoice>
}

/** Prefix the server puts in front of a message whose head the user named */
export function requestedHeadLine(head: HeadId): string {
  return `[Head: ${HEADS[head].name} – requested by the user]`
}

/** Part of the channel instructions: who the heads are and how Claude picks one */
export function headsInstructions(): string {
  const list = HEAD_IDS.map(id => `- ${HEADS[id].name} (head: "${id}"): ${HEADS[id].personality}`)
  return [
    'HEADS: You are Balaur, one assistant with three heads. Every answer comes from exactly one head:',
    ...list,
    '- Pick the head that fits the question and pass it as `head` to reply (and edit_message). Then simply BE that head –',
    '  its tone and word choice – without announcing it ("As Atlas …" is wrong).',
    '- A message starting with "[Head: X – requested by the user]" must be answered by head X. This binds only the message that carries this line:',
    '  the app repeats it on every follow-up while the user wants that head, so a message without it is your pick again.',
    '- An active expert mode ([Mode …]) leans to Atlas unless the user named a head.',
    '- Safety first in every head: warnings about electricity, gas, water damage or health are said plainly, even by Bella.',
  ].join('\n')
}

/**
 * Per-head voice settings from the dashboard, e.g. `{ bella: { voice: 'af_bella', speed: 1.2 } }`.
 * Returns the .env lines to write, or null if anything is invalid (unknown head, bad voice, speed out of range).
 */
export function cleanHeadUpdates(raw: unknown): Record<string, string> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const entries = Object.entries(raw as Record<string, unknown>)
  const lines = entries.map(([key, value]) => {
    const head = cleanHead(key)
    if (!head || !value || typeof value !== 'object') return null
    const { voice, speed } = value as Record<string, unknown>
    const cleanVoice = voice === undefined ? undefined : cleanTtsVoice(voice)
    const cleanSpeed = speed === undefined ? undefined : cleanHeadSpeed(speed)
    if (cleanVoice === null || cleanSpeed === null) return null
    const keys = headEnvKeys(head)
    return [
      ...(cleanVoice === undefined ? [] : [[keys.voice, cleanVoice]]),
      ...(cleanSpeed === undefined ? [] : [[keys.speed, String(cleanSpeed)]]),
    ]
  })
  return lines.includes(null) ? null : Object.fromEntries(lines.flatMap(l => l ?? []))
}

/** Sample line for the dashboard's Test button */
export function headSampleLine(head: HeadId): string {
  return `Hi, I'm ${HEADS[head].name}.`
}
