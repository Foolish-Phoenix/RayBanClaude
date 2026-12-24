/**
 * Lyra's Chatterbox voice for audiobooks (BOOK_TTS_URL): Chatterbox runs on the PC's graphics card, the server sends it
 * one chunk of text at a time and keeps hosting the books. Kokoro stays the heads' voice. Without BOOK_TTS_URL books use
 * Kokoro as before.
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import * as C from './constants.ts'
import { wordCheck, wordGaps, type Heard, type WordGap } from './book-words.ts'
import * as P from './patterns.ts'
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
    temperature: C.CHATTERBOX_TEMPERATURE,
  })
}

/** Lyra's OmniVoice (omnivoice/server.py on the PC): same requests as Chatterbox, no expression sliders */
export interface OmniVoiceConfig {
  /** Full speech endpoint, e.g. http://192.168.1.85:4124/v1/audio/speech */
  readonly url: string
  /** How strictly OmniVoice follows the text: lower reads looser, more like a person (its default is 2) */
  readonly guidance: number
  /** Speaking speed (1 = her own pace); none → her own */
  readonly speed?: number
  /** The retrained model the PC must run (BOOK_OMNIVOICE_MODEL, default OMNIVOICE_MODEL); none ("any") → any */
  readonly model?: string
}

/** OmniVoice settings from the .env: BOOK_OMNIVOICE_URL, else OmniVoice on this server (`local`, when
 * omnivoice/server-setup.sh installed it), else BOOK_TTS_URL's PC on port 4124; null with BOOK_OMNIVOICE=off or no address */
export function omnivoiceConfig(env: Readonly<Record<string, string | undefined>>, local: string | null = null): OmniVoiceConfig | null {
  if (env.BOOK_OMNIVOICE?.trim().toLowerCase() === 'off') return null
  const own = cleanTtsUrl(env.BOOK_OMNIVOICE_URL)
  const chatterbox = cleanTtsUrl(env.BOOK_TTS_URL)
  const nextDoor = chatterbox ? new URL(chatterbox) : null
  if (nextDoor) {
    nextDoor.port = String(C.OMNIVOICE_PORT)
    nextDoor.pathname = C.OMNIVOICE_SPEECH_PATH
    nextDoor.search = ''
  }
  const url = own ?? local ?? nextDoor?.toString() ?? null
  if (!url) return null
  const speed = numberIn(env.BOOK_OMNIVOICE_SPEED, C.OMNIVOICE_MIN_SPEED, C.OMNIVOICE_MAX_SPEED)
  const guidance = numberIn(env.BOOK_OMNIVOICE_GUIDANCE, C.OMNIVOICE_MIN_GUIDANCE, C.OMNIVOICE_MAX_GUIDANCE) ?? C.OMNIVOICE_GUIDANCE
  const asked = env.BOOK_OMNIVOICE_MODEL?.trim().toLowerCase() ?? ''
  const model = asked === C.OMNIVOICE_ANY_MODEL ? '' : P.OMNIVOICE_MODEL_NAME.test(asked) ? asked : C.OMNIVOICE_MODEL
  return { url, guidance, ...(speed !== null ? { speed } : {}), ...(model ? { model } : {}) }
}

/** JSON body of an OmniVoice speech request (it answers with WAV); `pace`: a quote's speed (Claude's pass), on top of
 * Lyra's own (BOOK_OMNIVOICE_SPEED) */
export function omnivoiceBody(text: string, config: OmniVoiceConfig, voice: string, pace?: number): string {
  const speed = (config.speed ?? 1) * (pace ?? 1)
  return JSON.stringify({
    input: text.slice(0, C.CHATTERBOX_MAX_CHARS),
    voice,
    guidance: config.guidance,
    denoise: C.OMNIVOICE_DENOISE,
    ...(config.speed !== undefined || speed !== 1 ? { speed } : {}),
  })
}

/** Where the PC's OmniVoice lists the voice bank (server.py GET /voicebank) */
export function omnivoiceBankUrl(config: OmniVoiceConfig): string {
  const url = new URL(config.url)
  url.pathname = C.OMNIVOICE_BANK_PATH
  url.search = ''
  return url.toString()
}

/**
 * "close" the verb: after to/will/would/… (not before to/by/enough), or before the/a/his/her/it/them/…
 * Example: "Close the door", "would close it" match; "so close to him", "close by" do not
 */
const CLOSE_VERB = /\b(?:(?<=\b(?:to|will|would|could|should|can|must|might|did|didn't|don't|please) )close\b(?! (?:to|by|enough)\b)|close(?= (?:the|a|an|his|her|its|their|my|your|our|it|them|him|me|us|this|that|these|those|both)\b))/gi
/** Every "close" left once the verbs are respelled. Example: "so close" */
const CLOSE_WORD = /\bclose\b/gi

const sameCase = (word: string, sound: string): string =>
  word === word.toUpperCase() && word.length > 1 ? sound.toUpperCase() : word[0] === word[0]!.toUpperCase() ? sound[0]!.toUpperCase() + sound.slice(1) : sound

/** The text with words the Qwen reader says wrong respelled: Agatha, "close" (cloze / clohss) */
export function qwenSaid(text: string): string {
  const named = Object.entries(C.QWEN_SAY).reduce((t, [word, sound]) => t.replace(new RegExp(`\\b${word}\\b`, 'gi'), w => sameCase(w, sound)), text)
  return named.replace(CLOSE_VERB, w => sameCase(w, C.QWEN_CLOSE_VERB)).replace(CLOSE_WORD, w => sameCase(w, C.QWEN_CLOSE_NEAR))
}

/** Whether the voice on port 4124 takes the book's name sounds (OmniVoice) or plain names (the Qwen reader) */
export function takesNameSounds(config: OmniVoiceConfig): boolean {
  return !(config.model ?? '').startsWith(C.QWEN_MODEL_PREFIX)
}

/** Whether the OmniVoice that answered applies the denoise setting (an older server.py ignores it and would read
 * over-enunciated) and, when a retrained model is chosen, runs that model – otherwise its takes are not kept and the
 * book waits until the PC runs omnivoice-setup.ps1 (with -Model) again */
export function omnivoiceUpToDate(headers: Headers, model?: string): boolean {
  const features = (headers.get(C.OMNIVOICE_FEATURES_HEADER) ?? '').split(',').map(f => f.trim())
  return features.includes(C.OMNIVOICE_DENOISE_FEATURE) && (!model || features.includes(`${C.OMNIVOICE_MODEL_FEATURE}${model}`))
}

/** OmniVoice on this server: the address the channel starts it on */
export const LOCAL_OMNIVOICE_URL = `http://${C.LOCAL_HOST}:${C.OMNIVOICE_PORT}${C.OMNIVOICE_SPEECH_PATH}`

/** The command that starts OmniVoice on this server (omnivoice/server.py with ~/omnivoice's Python, this machine
 * only); null when it is not installed, switched off or BOOK_OMNIVOICE_URL points elsewhere */
export function localOmnivoiceCommand(env: Readonly<Record<string, string | undefined>>, home: string, repo: string): string[] | null {
  if (env.BOOK_OMNIVOICE?.trim().toLowerCase() === 'off' || cleanTtsUrl(env.BOOK_OMNIVOICE_URL)) return null
  const python = join(home, C.OMNIVOICE_VENV, 'bin', 'python')
  return existsSync(python)
    ? [python, '-m', 'uvicorn', '--app-dir', join(repo, 'omnivoice'), 'server:app', '--host', C.LOCAL_HOST, '--port', String(C.OMNIVOICE_PORT)]
    : null
}

export type BookEngine = 'omnivoice' | 'chatterbox' | 'kokoro'

/** Who reads the books: OmniVoice once it has answered (from then on only it – a book that waits for the PC never
 * switches back to Chatterbox halfway), Chatterbox before that, Kokoro without either */
export function bookEngine(setup: { omnivoice: boolean, omnivoiceSeen: boolean, chatterbox: boolean }): BookEngine {
  if (setup.omnivoice && (setup.omnivoiceSeen || !setup.chatterbox)) return 'omnivoice'
  return setup.chatterbox ? 'chatterbox' : 'kokoro'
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

/** Loudness (RMS, full scale 1) and share of samples crossing zero, per 40 ms frame; [] if not 16-bit mono WAV */
export function takeFrames(audio: Uint8Array, frameSeconds = C.TAKE_FRAME_S): { level: number, crossings: number }[] {
  const pcm = pcmOf(audio)
  if (!pcm || !is16BitMono(pcm.buf)) return []
  const size = Math.max(1, Math.round(pcm.rate * frameSeconds))
  const count = Math.floor((pcm.buf.length - pcm.data) / C.PCM16_BYTES / size)
  const sample = (i: number): number => pcm.buf.readInt16LE(pcm.data + i * C.PCM16_BYTES) / C.PCM16_FULL_SCALE
  return Array.from({ length: count }, (_, f) => {
    const values = Array.from({ length: size }, (_, k) => sample(f * size + k))
    const level = Math.sqrt(values.reduce((sum, v) => sum + v * v, 0) / size)
    const crossings = values.reduce((n, v, k) => n + (k > 0 && (v >= 0) !== (values[k - 1] >= 0) ? 1 : 0), 0)
    return { level, crossings: crossings / size }
  })
}

/**
 * One flag per frame: is it hiss? Hiss is sound, however faint, that crosses zero far more often than a voice does –
 * a voice crosses at 2–10 % of its samples, Chatterbox's hiss at 20–50 %. An "s" in a word is hissy too, but short.
 */
export function hissFrames(audio: Uint8Array): boolean[] {
  return takeFrames(audio).map(f => f.level > C.HISS_FLOOR && f.crossings >= C.HISS_CROSSINGS)
}

const decibels = (level: number): number => C.DB_PER_DECADE * Math.log10(Math.max(level, Number.MIN_VALUE))

/**
 * One flag per frame: is it part of a hum? Words rise and fall several times a second; the moan Chatterbox sometimes
 * makes after a line swells and fades smoothly. A frame is smooth when it is clearly audible, voiced (not hiss) and
 * within 4.5 dB of the frame before; a long smooth run is a hum, not words.
 */
export function humFrames(audio: Uint8Array): boolean[] {
  const frames = takeFrames(audio)
  return frames.map((f, i) => i > 0 && f.level > C.HUM_FLOOR && frames[i - 1].level > C.HUM_FLOOR && f.crossings < C.HISS_CROSSINGS
    && Math.abs(decibels(f.level) - decibels(frames[i - 1].level)) < C.HUM_STEP_DB)
}

/**
 * One flag per frame: is it a blast? Chatterbox sometimes ends a line with a burst of noise far louder than the voice –
 * heard as a fart. A frame is a blast when it is more than 10 dB above the take's usual voice (the median of its audible
 * frames); stressed words reach that for a frame or three (up to 0.12 s), the burst for a quarter second or more.
 */
export function blastFrames(audio: Uint8Array): boolean[] {
  const levels = takeFrames(audio).map(f => f.level)
  const audible = levels.filter(l => l > C.BLAST_VOICE_FLOOR).sort((a, b) => a - b)
  if (audible.length === 0) return levels.map(() => false)
  const usual = audible[Math.floor(audible.length / 2)]
  return levels.map(l => decibels(l) - decibels(usual) > C.BLAST_ABOVE_DB)
}

/** Seconds of the longest run of flagged frames */
export function longestRun(frames: boolean[]): number {
  const runs = frames.reduce((acc, on) => {
    const run = on ? acc.run + 1 : 0
    return { run, longest: Math.max(acc.longest, run) }
  }, { run: 0, longest: 0 })
  return runs.longest * C.TAKE_FRAME_S
}
export const longestHiss = longestRun

/** The runs of flagged frames as [first, after last] */
function runsOf(frames: boolean[]): Array<[number, number]> {
  return [...frames, false].reduce<{ start: number, runs: Array<[number, number]> }>((acc, on, i) =>
    on ? (acc.start < 0 ? { ...acc, start: i } : acc)
      : acc.start >= 0 ? { start: -1, runs: [...acc.runs, [acc.start, i]] } : acc, { start: -1, runs: [] }).runs
}

/**
 * Seconds of the longest hiss at a take's edges: one starting in its first 0.3 s or ending in its last 0.8 s (a click
 * may follow it). Faint noise in a pause inside a sentence is a room's tone, as in any recording – only Chatterbox's
 * lead-ins and run-ons count.
 */
export function edgeHiss(frames: boolean[]): number {
  const lead = Math.round(C.HISS_LEAD_ZONE_S / C.TAKE_FRAME_S)
  const end = frames.length - Math.round(C.HISS_END_ZONE_S / C.TAKE_FRAME_S)
  return runsOf(frames)
    .filter(([from, to]) => from <= lead || to >= end)
    .reduce((longest, [from, to]) => Math.max(longest, (to - from) * C.TAKE_FRAME_S), 0)
}

/**
 * How long Lyra takes per character, learnt from clean takes (median of the latest ones). Until enough are in, a slow
 * 10 characters a second stands in.
 */
export class Pace {
  private rates: number[] = []
  record(text: string, seconds: number): void {
    if (text.length === 0) return
    this.rates = [...this.rates, seconds / text.length].slice(-C.PACE_SAMPLES)
  }
  /** The longest a take of `text` may be before the rest counts as a tail */
  limit(text: string): number {
    if (this.rates.length < C.PACE_MIN_SAMPLES) return text.length / C.CHATTERBOX_SLOW_CHARS_PER_SECOND + C.CHATTERBOX_TAIL_ROOM_S
    const sorted = [...this.rates].sort((a, b) => a - b)
    const median = sorted[Math.floor(sorted.length / 2)]
    return text.length * median * C.PACE_ALLOWANCE + C.PACE_ROOM_S
  }
}

/**
 * Did Chatterbox run on past the text? It sometimes keeps making sound after the last word (its log says
 * "forcing EOS token, long_tail=True") – heard as a burp, a moan or babble. "Troll gangsters?" (49 chars): 6.1 s
 * while Lyra's pace is not learnt yet.
 */
export function hasTail(text: string, seconds: number, pace: Pace = new Pace()): boolean {
  return seconds > pace.limit(text)
}

/** Seconds of sound in a take that are not the text: a tail past its length, a long hiss at its edges, a hum, a blast. 0 = clean. */
export function takeFault(text: string, audio: Uint8Array, pace: Pace = new Pace()): number {
  const seconds = wavSeconds(audio)
  if (seconds === null) return 0
  const tail = hasTail(text, seconds, pace) ? seconds - pace.limit(text) : 0
  const hiss = edgeHiss(hissFrames(audio))
  const hum = longestRun(humFrames(audio))
  const blast = longestRun(blastFrames(audio))
  return tail + (hiss >= C.HISS_RUN_S ? hiss : 0) + (hum >= C.HUM_RUN_S ? hum : 0) + (blast >= C.BLAST_RUN_S ? blast : 0)
}

/** The take with hiss cut off its start and end (a voice never starts or ends on a hiss); other takes as they are */
export function trimEdgeHiss(audio: Buffer): Buffer {
  const pcm = pcmOf(audio)
  const frames = hissFrames(audio)
  if (!pcm || frames.length === 0) return audio
  const lead = frames.findIndex(hiss => !hiss)
  const last = frames.findLastIndex(hiss => !hiss)
  if (lead < 0) return audio
  const frameBytes = Math.max(1, Math.round(pcm.rate * C.TAKE_FRAME_S)) * C.PCM16_BYTES
  const from = pcm.data + lead * frameBytes
  const to = last === frames.length - 1 ? pcm.buf.length : pcm.data + (last + 1) * frameBytes
  if (from === pcm.data && to === pcm.buf.length) return audio
  const head = Buffer.from(pcm.buf.subarray(0, pcm.data))
  head.writeUInt32LE(to - from, pcm.data - CHUNK_SIZE_BYTES)
  head.writeUInt32LE(pcm.data - CHUNK_HEADER_BYTES + (to - from), C.WAV_RIFF_SIZE_OFFSET)
  return Buffer.concat([head, pcm.buf.subarray(from, to)])
}

/**
 * The take with the silence at its start and/or end cut down to a breath (JOIN_EDGE_S): where a sentence runs on from
 * one piece into the next, each piece's own lead-in and trail-off silence (about 0.4 s together) sounded like an odd
 * pause mid-sentence. A take with no voice at all is left as it is.
 */
export function tightEdges(audio: Buffer, start: boolean, end: boolean): Buffer {
  const pcm = pcmOf(audio)
  if (!pcm || (!start && !end)) return audio
  const levels = takeFrames(audio).map(f => f.level)
  const first = levels.findIndex(l => l >= C.QUIET_FLOOR)
  const last = levels.findLastIndex(l => l >= C.QUIET_FLOOR)
  if (first < 0) return audio
  const frameBytes = Math.max(1, Math.round(pcm.rate * C.TAKE_FRAME_S)) * C.PCM16_BYTES
  const edgeFrames = Math.round(C.JOIN_EDGE_S / C.TAKE_FRAME_S)
  const from = start ? pcm.data + Math.max(0, first - edgeFrames) * frameBytes : pcm.data
  const to = end ? Math.min(pcm.buf.length, pcm.data + (last + 1 + edgeFrames) * frameBytes) : pcm.buf.length
  if (from === pcm.data && to === pcm.buf.length) return audio
  const head = Buffer.from(pcm.buf.subarray(0, pcm.data))
  head.writeUInt32LE(to - from, pcm.data - CHUNK_SIZE_BYTES)
  head.writeUInt32LE(pcm.data - CHUNK_HEADER_BYTES + (to - from), C.WAV_RIFF_SIZE_OFFSET)
  return Buffer.concat([head, pcm.buf.subarray(from, to)])
}

/**
 * A character's piece with short fades at both ends (CAST_FADE_IN_S, CAST_FADE_OUT_S): their quotes are cut out of a
 * paragraph and a take that stops while still loud clicks at the join (heard in the voice test). Other audio is left as it is.
 */
export function fadeEdges(audio: Buffer): Buffer {
  const pcm = pcmOf(audio)
  if (!pcm || !is16BitMono(pcm.buf)) return audio
  const out = Buffer.from(audio)
  const samples = Math.floor((out.length - pcm.data) / C.PCM16_BYTES)
  const fadeIn = Math.min(samples, Math.round(pcm.rate * C.CAST_FADE_IN_S))
  const fadeOut = Math.min(samples, Math.round(pcm.rate * C.CAST_FADE_OUT_S))
  const scale = (i: number, gain: number): void => {
    const at = pcm.data + i * C.PCM16_BYTES
    out.writeInt16LE(Math.round(out.readInt16LE(at) * gain), at)
  }
  Array.from({ length: fadeIn }).forEach((_, i) => scale(i, i / fadeIn))
  Array.from({ length: fadeOut }).forEach((_, i) => scale(samples - 1 - i, i / fadeOut))
  return out
}

/**
 * Pauses joined across the faint sounds between them: a blip of up to 0.5 s that is 15 dB or more under the take's
 * usual voice, alone between two pauses (or a pause and the take's edge), is noise – once the whisper around it is
 * silenced it would stick out on its own (heard at 0:30 of tab 17). Words that short are as loud as the rest.
 */
function withFaintIslands(pauses: Array<[number, number]>, levels: number[]): Array<[number, number]> {
  const audible = levels.filter(l => l > C.BLAST_VOICE_FLOOR).sort((a, b) => a - b)
  if (pauses.length === 0 || audible.length === 0) return pauses
  const ceiling = decibels(audible[Math.floor(audible.length / 2)]) - C.QUIET_ISLAND_BELOW_DB
  const longest = Math.round(C.QUIET_ISLAND_MAX_S / C.TAKE_FRAME_S)
  const faint = (from: number, to: number): boolean =>
    to - from <= longest && levels.slice(from, to).every(l => decibels(l) < ceiling)
  const first = pauses[0]!
  const last = pauses[pauses.length - 1]!
  const lead: Array<[number, number]> = first[0] > 0 && faint(0, first[0]) ? [[0, first[1]]] : [first]
  const joined = pauses.slice(1).reduce((acc, [from, to]) => {
    const prev = acc[acc.length - 1]!
    return faint(prev[1], from) ? [...acc.slice(0, -1), [prev[0], to] as [number, number]] : [...acc, [from, to] as [number, number]]
  }, lead)
  const end = joined[joined.length - 1]!
  return end[1] === last[1] && last[1] < levels.length && faint(last[1], levels.length)
    ? [...joined.slice(0, -1), [end[0], levels.length]] : joined
}

/**
 * The take with its pauses silenced: Chatterbox fills them with faint whispers and breathy noise (−53…−65 dBFS, heard
 * at 2:10 of Trailer Park Elves' Ch. 14) that denoisers such as RNNoise keep, as they sound like a voice. Every stretch
 * of 0.2 s or more below −48 dBFS fades to silence; the words, and short gaps between them, stay as they were.
 */
export function quietPauses(audio: Buffer): Buffer {
  const pcm = pcmOf(audio)
  const frames = takeFrames(audio)
  if (!pcm || frames.length === 0) return audio
  const size = Math.max(1, Math.round(pcm.rate * C.TAKE_FRAME_S))
  const fade = Math.max(1, Math.round(pcm.rate * C.QUIET_FADE_S))
  const shortest = Math.round(C.QUIET_RUN_S / C.TAKE_FRAME_S)
  const found = runsOf(frames.map(f => f.level < C.QUIET_FLOOR)).filter(([from, to]) => to - from >= shortest)
  const pauses = withFaintIslands(found, frames.map(f => f.level))
  if (pauses.length === 0) return audio
  const out = Buffer.from(audio)
  pauses.forEach(([from, to]) => {
    const length = (to - from) * size
    Array.from({ length }, (_, k) => {
      const edge = Math.min(k, length - 1 - k)
      const at = pcm.data + (from * size + k) * C.PCM16_BYTES
      out.writeInt16LE(edge >= fade ? 0 : Math.round(out.readInt16LE(at) * (1 - edge / fade)), at)
    })
  })
  return out
}

/**
 * The take cut to the stretches to keep (seconds, in order): it starts at the first and ends with the last, and the gaps
 * between them fade to silence (10 ms fades) – the noise Chatterbox makes before, between and after Lyra's sentences.
 */
export function keepOnly(audio: Buffer, keep: ReadonlyArray<readonly [number, number]>): Buffer {
  const pcm = pcmOf(audio)
  if (!pcm || keep.length === 0) return audio
  const samples = (pcm.buf.length - pcm.data) / C.PCM16_BYTES
  const at = (seconds: number): number => Math.min(samples, Math.max(0, Math.round(seconds * pcm.rate)))
  const from = at(keep[0]![0])
  const to = at(keep[keep.length - 1]![1])
  if (to <= from) return audio
  const out = Buffer.concat([Buffer.from(pcm.buf.subarray(0, pcm.data)), pcm.buf.subarray(pcm.data + from * C.PCM16_BYTES, pcm.data + to * C.PCM16_BYTES)])
  out.writeUInt32LE((to - from) * C.PCM16_BYTES, pcm.data - CHUNK_SIZE_BYTES)
  out.writeUInt32LE(out.length - CHUNK_HEADER_BYTES, C.WAV_RIFF_SIZE_OFFSET)
  const fade = Math.max(1, Math.round(pcm.rate * C.QUIET_FADE_S))
  keep.slice(1).forEach(([start], k) => {
    const gapFrom = at(keep[k]![1]) - from
    const length = at(start) - from - gapFrom
    Array.from({ length: Math.max(0, length) }, (_, n) => {
      const edge = Math.min(n, length - 1 - n)
      const byte = pcm.data + (gapFrom + n) * C.PCM16_BYTES
      out.writeInt16LE(edge >= fade ? 0 : Math.round(out.readInt16LE(byte) * (1 - edge / fade)), byte)
    })
  })
  return out
}

/**
 * The stretches to keep moved to where Lyra's voice really starts and fades: Whisper's word times are off by up to a
 * few tenths of a second, so cutting at them clipped the ends of sentences and the first sound of the next one (heard
 * in From Blood and Ash). Each end follows the voice until it stays below the quiet floor, or faint, for 0.12 s – at
 * most 0.5 s past Whisper's end, 0.3 s before its start – and keeps one quiet frame for the fade. Noise stays out.
 */
export function snapKeep(audio: Buffer, keep: ReadonlyArray<readonly [number, number]>): Array<[number, number]> {
  const frames = takeFrames(audio)
  const spans = keep.map(([a, b]): [number, number] => [a, b])
  if (frames.length === 0) return spans
  // a noise straight after a word, without a pause, is faint (15 dB or more under her usual voice) and stays faint;
  // a fading word passes through that level in a frame or two
  const audible = frames.map(f => f.level).filter(l => l > C.BLAST_VOICE_FLOOR).sort((x, y) => x - y)
  const faint = audible.length > 0 ? decibels(audible[Math.floor(audible.length / 2)]!) - C.QUIET_ISLAND_BELOW_DB : -Infinity
  const quiet = frames.map(f => f.level < C.QUIET_FLOOR || decibels(f.level) < faint)
  const run = Math.round(C.WORD_EDGE_QUIET_S / C.TAKE_FRAME_S)
  const isQuiet = (i: number): boolean => i < 0 || i >= quiet.length || quiet[i]!
  const quietFrom = (i: number): boolean => Array.from({ length: run }, (_, k) => isQuiet(i + k)).every(Boolean)
  const quietTo = (i: number): boolean => Array.from({ length: run }, (_, k) => isQuiet(i - k)).every(Boolean)
  const seconds = frames.length * C.TAKE_FRAME_S
  const tail = Math.round(C.WORD_TAIL_MAX_S / C.TAKE_FRAME_S)
  const onset = Math.round(C.WORD_ONSET_MAX_S / C.TAKE_FRAME_S)
  const snapped = spans.map(([a, b]): [number, number] => {
    const last = Math.floor(b / C.TAKE_FRAME_S)
    const stop = Array.from({ length: tail + 1 }, (_, k) => last + k).find(quietFrom)
    const first = Math.ceil(a / C.TAKE_FRAME_S) - 1
    const lead = Array.from({ length: onset + 1 }, (_, k) => first - k).find(quietTo)
    const from = lead === undefined ? a - C.WORD_ONSET_MAX_S : lead * C.TAKE_FRAME_S
    const to = stop === undefined ? b + C.WORD_TAIL_MAX_S : (stop + 1) * C.TAKE_FRAME_S
    return [Math.max(0, Math.min(a, from)), Math.min(seconds, Math.max(b, to) === b ? b : to)]
  })
  return snapped.reduce<Array<[number, number]>>((out, [a, b]) => {
    const prev = out[out.length - 1]
    return prev && a <= prev[1] ? [...out.slice(0, -1), [prev[0], Math.max(prev[1], b)]] : [...out, [a, b]]
  }, [])
}

/**
 * The take with each pause between words cut down to what its punctuation allows (OmniVoice gives some words a long
 * gap: "odd spacing"). The pauses are found in the sound itself (10 ms quiet runs: below the quiet floor, or faint),
 * since Whisper stretches a word over the pause after it and rarely leaves a gap where the pause is. Each pause takes
 * the limit of Whisper's word boundary nearest it (within 0.2 s; the largest of equally near ones), else the larger of
 * the nearest one on each side; quiet at
 * the take's start and end is left alone. Its middle goes, so the fade out of the word before and into the word after
 * stay. Voice is never cut. Not a 16-bit mono WAV, or nothing too long → the take as it is.
 */
export function tightenGaps(audio: Buffer, gaps: readonly WordGap[]): Buffer {
  const pcm = pcmOf(audio)
  const frames = takeFrames(audio, C.GAP_FRAME_S)
  if (!pcm || frames.length === 0 || gaps.length === 0) return audio
  const audible = takeFrames(audio).map(f => f.level).filter(l => l > C.BLAST_VOICE_FLOOR).sort((x, y) => x - y)
  const faint = audible.length > 0 ? decibels(audible[Math.floor(audible.length / 2)]!) - C.QUIET_ISLAND_BELOW_DB : -Infinity
  const quiet = frames.map(f => f.level < C.QUIET_FLOOR || decibels(f.level) < faint)
  // quiet runs [from, to) in seconds, not touching the take's start or end
  const runs = quiet.reduce<Array<[number, number]>>((out, q, i) => {
    if (!q) return out
    const last = out[out.length - 1]
    return last && last[1] === i ? [...out.slice(0, -1), [last[0], i + 1]] : [...out, [i, i + 1]]
  }, []).filter(([a, b]) => a > 0 && b < frames.length).map(([a, b]): [number, number] => [a * C.GAP_FRAME_S, b * C.GAP_FRAME_S])
  /** The longest a pause from `a` to `b` may be */
  const allowed = (a: number, b: number): number => {
    const distance = (g: WordGap): number => Math.max(0, a - g.to, g.from - b)
    const near = gaps.filter(g => distance(g) <= C.GAP_SEARCH_S)
    const closest = Math.min(...near.map(distance))
    const sides = [gaps.filter(g => g.to < a).at(-1), gaps.find(g => g.from > b)].filter(g => g !== undefined)
    return Math.max(...(near.length > 0 ? near.filter(g => distance(g) === closest) : sides).map(g => g.max), C.GAP_MAX_WORD_S)
  }
  // seconds to take out, as [from, to), in order
  const cuts = runs.flatMap(([a, b]): Array<[number, number]> => {
    const max = allowed(a, b)
    const start = a + max * C.GAP_KEEP_TAIL_SHARE
    return b - a > max + C.GAP_SLACK_S ? [[start, start + (b - a) - max]] : []
  })
  if (cuts.length === 0) return audio
  const samples = (pcm.buf.length - pcm.data) / C.PCM16_BYTES
  const at = (seconds: number): number => Math.min(samples, Math.max(0, Math.round(seconds * pcm.rate)))
  const edges = [0, ...cuts.flatMap(([a, b]) => [at(a), at(b)]), samples]
  // each cut dips to silence over QUIET_FADE_S on both sides: a cut through a breath (velvet breathes in her pauses)
  // scratched without it
  const fade = Math.max(1, Math.round(pcm.rate * C.QUIET_FADE_S))
  const tailFade = Math.max(1, Math.round(pcm.rate * C.GAP_TAIL_FADE_S))
  const pieces = Array.from({ length: edges.length / 2 }, (_, k) => {
    const piece = Buffer.from(pcm.buf.subarray(pcm.data + edges[2 * k]! * C.PCM16_BYTES, pcm.data + edges[2 * k + 1]! * C.PCM16_BYTES))
    const count = piece.length / C.PCM16_BYTES
    const scale = (i: number, gain: number): void => { piece.writeInt16LE(Math.round(piece.readInt16LE(i * C.PCM16_BYTES) * gain), i * C.PCM16_BYTES) }
    const n = Math.min(fade, Math.floor(count / 2))
    const tail = Math.min(tailFade, Math.floor(count / 2))
    if (k > 0) for (let i = 0; i < n; i++) scale(i, i / n)
    if (k < edges.length / 2 - 1) for (let i = 0; i < tail; i++) scale(count - 1 - i, i / tail)
    return piece
  })
  const out = Buffer.concat([Buffer.from(pcm.buf.subarray(0, pcm.data)), ...pieces])
  out.writeUInt32LE(out.length - pcm.data, pcm.data - CHUNK_SIZE_BYTES)
  out.writeUInt32LE(out.length - CHUNK_HEADER_BYTES, C.WAV_RIFF_SIZE_OFFSET)
  return out
}

/** Whisper on the server: the words it hears in a take with their times, or null when it cannot listen */
export type Ear = (audio: Buffer) => Promise<Heard[] | null>

/** Lyra's pause limit (GAP_MAX_*) → velvet's, longer: her breaths stay, only overlong pauses go */
function velvetLimit(max: number): number {
  return max <= C.GAP_MAX_WORD_S ? C.QWEN_GAP_WORD_S : max <= C.GAP_MAX_LIST_S ? C.QWEN_GAP_LIST_S
    : max <= C.GAP_MAX_PHRASE_S ? C.QWEN_GAP_PHRASE_S : C.QWEN_GAP_SENTENCE_S
}

/**
 * A take checked by ear: cut to Lyra's words when they are right (her pauses shortened to the GAP_MAX_* limits; with
 * `ownTiming`, the Qwen reader's velvet, to the longer QWEN_GAP_* ones), and a fault of 10 s when words are missing
 */
async function heardTake(text: string, audio: Buffer, ear: Ear | null, ownTiming = false): Promise<{ audio: Buffer, wordFault: number }> {
  const heard = ear ? await ear(audio).catch(() => null) : null
  if (!heard) return { audio, wordFault: 0 }
  const check = wordCheck(text, heard)
  if (!check.ok) return { audio, wordFault: C.WORD_FAULT_S }
  const gaps = ownTiming ? wordGaps(text, heard).map(g => ({ ...g, max: velvetLimit(g.max) })) : wordGaps(text, heard)
  if (!check.keep) return { audio: tightenGaps(audio, gaps), wordFault: 0 }
  // cut to her words first, then the pauses shortened (the kept take starts where the first stretch does)
  const spans = snapKeep(audio, check.keep)
  const start = spans[0]?.[0] ?? 0
  const kept = keepOnly(audio, spans)
  return { audio: tightenGaps(kept, gaps.map(g => ({ ...g, from: g.from - start, to: g.to - start }))), wordFault: 0 }
}

/**
 * Up to `takes` Chatterbox takes of `text`: the first clean one (no tail, long hiss, hum or blast, and with an ear: all
 * its words, cut to them), else the least faulty with hiss cut off its edges. A clean take teaches `pace` how fast Lyra
 * reads. Null when the voice failed. `ownTiming`: her pauses are left as she reads them (the Qwen reader).
 */
export async function cleanTake(generate: () => Promise<Buffer | null>, text: string, takes: number, pace: Pace = new Pace(), ear: Ear | null = null, ownTiming = false, best: { audio: Buffer, fault: number } | null = null): Promise<Buffer | null> {
  if (takes <= 0) return best ? trimEdgeHiss(best.audio) : null
  const raw = await generate()
  if (!raw) return best ? trimEdgeHiss(best.audio) : null
  const { audio, wordFault } = await heardTake(text, raw, ear, ownTiming)
  const fault = takeFault(text, audio, pace) + wordFault
  if (fault === 0) {
    const seconds = wavSeconds(audio)
    if (seconds !== null) pace.record(text, seconds)
    return audio
  }
  return cleanTake(generate, text, takes - 1, pace, ear, ownTiming, best && best.fault <= fault ? best : { audio, fault })
}

/** Does this error say the voice server could not be reached (the PC is off or asleep)? */
export function voiceServerDown(error: string): boolean {
  return VOICE_SERVER_UNREACHABLE.test(error)
}
