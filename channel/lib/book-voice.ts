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
const CHUNK_SIZE_BYTES = 4 // the chunk size sits in the last 4 bytes of its header

/** Where a WAV's samples start and how they are laid out; null if it is not a WAV or not 16-bit mono */
function pcmOf(audio: Uint8Array): { buf: Buffer, data: number, rate: number, byteRate: number } | null {
  if (!isWav(audio) || audio.length < C.WAV_HEADER_BYTES) return null
  const buf = Buffer.from(audio.buffer, audio.byteOffset, audio.byteLength)
  const byteRate = buf.readUInt32LE(C.WAV_BYTE_RATE_OFFSET)
  const found = buf.indexOf(DATA_CHUNK, C.WAV_FORMAT_OFFSET, 'latin1')
  if (byteRate <= 0 || found < 0) return null
  return { buf, data: found + CHUNK_HEADER_BYTES, rate: buf.readUInt32LE(C.WAV_SAMPLE_RATE_OFFSET), byteRate }
}

/** Seconds of speech in a WAV (from its byte rate and the bytes after the data chunk header); null if it is not a WAV */
export function wavSeconds(audio: Uint8Array): number | null {
  const pcm = pcmOf(audio)
  return pcm ? Math.max(0, pcm.buf.length - pcm.data) / pcm.byteRate : null
}

const is16BitMono = (buf: Buffer): boolean =>
  buf.readUInt16LE(C.WAV_CHANNELS_OFFSET) === 1 && buf.readUInt16LE(C.WAV_BITS_OFFSET) === C.PCM16_BITS

/**
 * One flag per 20 ms frame: is it hiss? Hiss is sound (above a quiet floor) that crosses zero far more often than a voice
 * does – a voice crosses at 5–15 % of its samples, hiss at 35 % or more. An "s" in a word is hissy too, but short.
 */
export function hissFrames(audio: Uint8Array): boolean[] {
  const pcm = pcmOf(audio)
  if (!pcm || !is16BitMono(pcm.buf)) return []
  const size = Math.max(1, Math.round(pcm.rate * C.HISS_FRAME_S))
  const count = Math.floor((pcm.buf.length - pcm.data) / C.PCM16_BYTES / size)
  const sample = (i: number): number => pcm.buf.readInt16LE(pcm.data + i * C.PCM16_BYTES) / C.PCM16_FULL_SCALE
  return Array.from({ length: count }, (_, f) => {
    const values = Array.from({ length: size }, (_, k) => sample(f * size + k))
    const rms = Math.sqrt(values.reduce((sum, v) => sum + v * v, 0) / size)
    const crossings = values.reduce((n, v, k) => n + (k > 0 && (v >= 0) !== (values[k - 1] >= 0) ? 1 : 0), 0)
    return rms > C.HISS_FLOOR && crossings / size >= C.HISS_CROSSINGS
  })
}

/** Seconds of the longest run of hiss frames */
export function longestHiss(frames: boolean[]): number {
  const runs = frames.reduce((acc, hiss) => {
    const run = hiss ? acc.run + 1 : 0
    return { run, longest: Math.max(acc.longest, run) }
  }, { run: 0, longest: 0 })
  return runs.longest * C.HISS_FRAME_S
}

/**
 * Did Chatterbox run on past the text? It sometimes keeps making sound after the last word (its log says
 * "forcing EOS token, long_tail=True") – heard as a burp or babble. Lyra reads about 12–17 characters a second, so a
 * take longer than the text at a slow 10 a second plus a little room has a tail. "Troll gangsters?" (49 chars): 6.1 s.
 */
export function hasTail(text: string, seconds: number): boolean {
  return seconds > text.length / C.CHATTERBOX_SLOW_CHARS_PER_SECOND + C.CHATTERBOX_TAIL_ROOM_S
}

/** Seconds of sound in a take that are not the text: a tail past its length plus a long hiss. 0 = clean. */
export function takeFault(text: string, audio: Uint8Array): number {
  const seconds = wavSeconds(audio)
  if (seconds === null) return 0
  const tail = hasTail(text, seconds) ? seconds - text.length / C.CHATTERBOX_SLOW_CHARS_PER_SECOND : 0
  const hiss = longestHiss(hissFrames(audio))
  return tail + (hiss >= C.HISS_RUN_S ? hiss : 0)
}

/** The take with hiss cut off its start and end (a voice never starts or ends on a hiss); other takes as they are */
export function trimEdgeHiss(audio: Buffer): Buffer {
  const pcm = pcmOf(audio)
  const frames = hissFrames(audio)
  if (!pcm || frames.length === 0) return audio
  const lead = frames.findIndex(hiss => !hiss)
  const last = frames.findLastIndex(hiss => !hiss)
  if (lead < 0) return audio
  const frameBytes = Math.max(1, Math.round(pcm.rate * C.HISS_FRAME_S)) * C.PCM16_BYTES
  const from = pcm.data + lead * frameBytes
  const to = last === frames.length - 1 ? pcm.buf.length : pcm.data + (last + 1) * frameBytes
  if (from === pcm.data && to === pcm.buf.length) return audio
  const head = Buffer.from(pcm.buf.subarray(0, pcm.data))
  head.writeUInt32LE(to - from, pcm.data - CHUNK_SIZE_BYTES)
  head.writeUInt32LE(pcm.data - CHUNK_HEADER_BYTES + (to - from), C.WAV_RIFF_SIZE_OFFSET)
  return Buffer.concat([head, pcm.buf.subarray(from, to)])
}

/**
 * Up to `takes` Chatterbox takes of `text`: the first clean one (no tail, no long hiss), else the least faulty with
 * hiss cut off its edges. Null when the voice failed.
 */
export async function cleanTake(generate: () => Promise<Buffer | null>, text: string, takes: number, best: { audio: Buffer, fault: number } | null = null): Promise<Buffer | null> {
  if (takes <= 0) return best ? trimEdgeHiss(best.audio) : null
  const audio = await generate()
  if (!audio) return best ? trimEdgeHiss(best.audio) : null
  const fault = takeFault(text, audio)
  if (fault === 0) return audio
  return cleanTake(generate, text, takes - 1, best && best.fault <= fault ? best : { audio, fault })
}

/** Does this error say the voice server could not be reached (the PC is off or asleep)? */
export function voiceServerDown(error: string): boolean {
  return VOICE_SERVER_UNREACHABLE.test(error)
}
