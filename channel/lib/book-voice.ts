/**
 * Lyra's Chatterbox voice for audiobooks (BOOK_TTS_URL): Chatterbox runs on the PC's graphics card, the server sends it
 * one chunk of text at a time and keeps hosting the books. Kokoro stays the heads' voice. Without BOOK_TTS_URL books use
 * Kokoro as before.
 */
import * as C from './constants.ts'
import { VOICE_SERVER_UNREACHABLE } from './patterns.ts'
import { cleanTtsUrl, cleanTtsVoice } from './tts.ts'

export interface ChatterboxConfig {
  /** Full speech endpoint, e.g. http://192.168.1.85:4123/v1/audio/speech */
  readonly url: string
  /** Name in Chatterbox's voice library (made from a sample); none → its default voice sample */
  readonly voice?: string
  /** Chatterbox `exaggeration` – how expressive the reading is */
  readonly exaggeration: number
  /** Chatterbox `cfg_weight` – lower reads slower and more deliberately */
  readonly cfgWeight: number
}

function numberIn(raw: string | undefined, min: number, max: number): number | null {
  const value = Number(raw?.trim() ? raw : NaN)
  return Number.isFinite(value) && value >= min && value <= max ? value : null
}

/** Chatterbox settings from the .env; null when BOOK_TTS_URL is missing or not a plain http(s) address */
export function chatterboxConfig(env: Readonly<Record<string, string | undefined>>): ChatterboxConfig | null {
  const url = cleanTtsUrl(env.BOOK_TTS_URL)
  if (!url) return null
  const voice = cleanTtsVoice(env.BOOK_TTS_VOICE)
  return {
    url,
    ...(voice ? { voice } : {}),
    exaggeration: numberIn(env.BOOK_EXPRESSION, C.CHATTERBOX_MIN_EXPRESSION, C.CHATTERBOX_MAX_EXPRESSION) ?? C.CHATTERBOX_DEFAULT_EXPRESSION,
    cfgWeight: numberIn(env.BOOK_PACE, C.CHATTERBOX_MIN_PACE, C.CHATTERBOX_MAX_PACE) ?? C.CHATTERBOX_DEFAULT_PACE,
  }
}

/** Chatterbox settings for a piece at `level` (0–3, lib/book-labels.ts): narration and ordinary talk (1) keep the
 * configured settings, quiet lines are calmer, raised and shouted lines livelier */
export function levelStyle(config: ChatterboxConfig, level: number): ChatterboxConfig {
  const styles: Readonly<Record<number, { exaggeration: number; cfgWeight: number }>> = {
    0: { exaggeration: C.QUIET_EXPRESSION, cfgWeight: C.QUIET_PACE },
    2: { exaggeration: C.LIVELY_EXPRESSION, cfgWeight: C.LIVELY_PACE },
    3: { exaggeration: C.INTENSE_EXPRESSION, cfgWeight: C.INTENSE_PACE },
  }
  return { ...config, ...styles[level] }
}

/** JSON body of a Chatterbox speech request (it always answers with WAV) */
export function chatterboxBody(text: string, config: ChatterboxConfig): string {
  return JSON.stringify({
    input: text.slice(0, C.CHATTERBOX_MAX_CHARS),
    ...(config.voice ? { voice: config.voice } : {}),
    exaggeration: config.exaggeration,
    cfg_weight: config.cfgWeight,
  })
}

const RIFF = 'RIFF'
const WAVE = 'WAVE'

/** Does the audio start with a RIFF/WAVE header? */
export function isWav(audio: Uint8Array): boolean {
  const head = Buffer.from(audio.subarray(0, C.WAV_FORMAT_OFFSET + WAVE.length)).toString('latin1')
  return head.startsWith(RIFF) && head.slice(C.WAV_FORMAT_OFFSET) === WAVE
}

/** Does this error say the voice server could not be reached (the PC is off or asleep)? */
export function voiceServerDown(error: string): boolean {
  return VOICE_SERVER_UNREACHABLE.test(error)
}
