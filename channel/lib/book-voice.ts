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

const DATA_CHUNK = 'data'
const CHUNK_HEADER_BYTES = 8

/** Seconds of speech in a WAV (from its byte rate and the bytes after the data chunk header); null if it is not a WAV */
export function wavSeconds(audio: Uint8Array): number | null {
  if (!isWav(audio) || audio.length < C.WAV_HEADER_BYTES) return null
  const buf = Buffer.from(audio.buffer, audio.byteOffset, audio.byteLength)
  const byteRate = buf.readUInt32LE(C.WAV_BYTE_RATE_OFFSET)
  const data = buf.indexOf(DATA_CHUNK, C.WAV_FORMAT_OFFSET, 'latin1')
  if (byteRate <= 0 || data < 0) return null
  return Math.max(0, audio.length - data - CHUNK_HEADER_BYTES) / byteRate
}

/**
 * Did Chatterbox run on past the text? It sometimes keeps making sound after the last word (its log says
 * "forcing EOS token, long_tail=True") – heard as a burp or babble. Lyra reads about 12–17 characters a second, so a
 * take longer than the text at a slow 10 a second plus a little room has a tail. "Troll gangsters?" (50 chars): 6.2 s.
 */
export function hasTail(text: string, seconds: number): boolean {
  return seconds > text.length / C.CHATTERBOX_SLOW_CHARS_PER_SECOND + C.CHATTERBOX_TAIL_ROOM_S
}

/**
 * Up to `takes` Chatterbox takes of `text`: the first one without a tail, else the shortest (a tail only adds time).
 * Null when the voice failed.
 */
export async function cleanTake(generate: () => Promise<Buffer | null>, text: string, takes: number, best: Buffer | null = null): Promise<Buffer | null> {
  if (takes <= 0) return best
  const audio = await generate()
  if (!audio) return best
  const seconds = wavSeconds(audio)
  if (seconds === null || !hasTail(text, seconds)) return audio
  const bestSeconds = best ? wavSeconds(best) ?? Infinity : Infinity
  return cleanTake(generate, text, takes - 1, seconds < bestSeconds ? audio : best)
}

/** Does this error say the voice server could not be reached (the PC is off or asleep)? */
export function voiceServerDown(error: string): boolean {
  return VOICE_SERVER_UNREACHABLE.test(error)
}
