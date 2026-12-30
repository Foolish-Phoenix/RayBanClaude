/**
 * Lyra's voice clip for Chatterbox and OmniVoice, built on the server instead of kept in the repo: two recordings of one studio
 * narrator (Meta's Expresso set, speaker ex02, CC BY-NC 4.0 – personal listening only, never published) are fetched from
 * Hugging Face's dataset service, checked by their sha256, cut to 10 s with ffmpeg and added to Chatterbox's voice
 * library on the PC under the clip's name. Chatterbox hears a clip's first 6 s for her style and 10 s for her sound;
 * OmniVoice takes 3–10 s and the clip's words (refText).
 */
import { createHash } from 'node:crypto'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as C from './constants.ts'
import type { Runner } from './photo-edit-run.ts'
import { voiceServerDown } from './book-voice.ts'

export interface ClipPart {
  /** Row in the dataset's split */
  readonly row: number
  /** sha256 of the row's audio file as the dataset service serves it */
  readonly sha256: string
  /** Seconds kept from the recording */
  readonly from: number
  readonly to: number
}

export interface NarratorClip {
  /** Name in Chatterbox's voice library – the books ask for it */
  readonly name: string
  readonly dataset: string
  readonly config: string
  readonly split: string
  /** Silence between two parts */
  readonly gapSeconds: number
  readonly parts: readonly ClipPart[]
  /** What the clip says, word for word – OmniVoice needs it to learn the voice (Chatterbox does not) */
  readonly refText?: string
}

/** Lyra since 2026-12-17: the user chose this narrator, then this cut of her (5 of 7 renders): her book narration,
 * then two plain lines with ordinary pitch movement – one a question – so she does not read monotone. Cut at 10 s, as
 * the user heard it (the last line only begins). */
export const LYRA_CLIP: NarratorClip = {
  name: 'lyra-b',
  dataset: 'ylacombe/expresso',
  config: 'read',
  split: 'train',
  gapSeconds: 0.3,
  parts: [
    // Listed as long-form narration, but Whisper hears an assistant line: "There's an alarm tomorrow at 12:15 AM, …"
    { row: 5043, sha256: 'e0571f8f2197e964998253d06dfa1d4804235f937e1def725c31cc9dc8e0ac96', from: 0.11, to: 7.09 },
    // "How do you say "welcome" in Japanese?"
    { row: 3431, sha256: '32e72e20dedde83dfd58e382a5fb9e62d799f8c24adf28499c3600deeeca95c1', from: 0.11, to: 2.18 },
    // "Deleted the first, second, or third one?" – only its start fits in the 10 s
    { row: 3354, sha256: '286fdd8ae1e58e9fb4d8c8d21bba2e509ac29cb6c388df04049a13582b6930f8', from: 0.1, to: 0.45 },
  ],
}

/** Lyra on OmniVoice: the user chose her OmniVoice render of the first two recordings of LYRA_CLIP (9.35 s; OmniVoice
 * takes 3–10 s and wants the words, so the cut-off third recording is left out) */
export const LYRA_OMNI_CLIP: NarratorClip = {
  ...LYRA_CLIP,
  name: 'lyra-ov',
  parts: LYRA_CLIP.parts.slice(0, 2),
  refText: "There's an alarm tomorrow at twelve fifteen AM, one Friday at nine AM, and one next Saturday at eight PM. How do you say welcome in Japanese?",
}

const DATASET_SERVICE = 'datasets-server.huggingface.co'
const CLIP_FILE = 'narrator-clip.wav'
const VOICE_LANGUAGE = 'en'

export type ClipResult = 'present' | 'installed' | 'offline' | 'failed'

export interface ClipDeps {
  readonly fetch: (url: string, init?: RequestInit) => Promise<Response>
  readonly run: Runner
  /** A private folder for the downloads (they are removed afterwards) */
  readonly work: string
  /** The voice server's speech endpoint (BOOK_TTS_URL, or OmniVoice's) */
  readonly speechUrl: string
  readonly clip: NarratorClip
  readonly log?: (line: string) => void
}

/** The voice library of the Chatterbox server whose speech endpoint this is */
export const voicesUrl = (speechUrl: string): string => `${new URL(speechUrl).origin}/voices`

/** Does Chatterbox's voice list (GET /voices) hold this name? */
export function hasVoice(list: unknown, name: string): boolean {
  const voices = (list as { voices?: unknown } | null)?.voices
  return Array.isArray(voices) && voices.some(v => (v as { name?: unknown } | null)?.name === name)
}

/** The audio link in the dataset service's answer for one row – only a link back to that service is taken */
export function rowAudioUrl(rows: unknown): string | null {
  const src = (rows as { rows?: { row?: { audio?: { src?: unknown }[] } }[] } | null)?.rows?.[0]?.row?.audio?.[0]?.src
  if (typeof src !== 'string' || !URL.canParse(src)) return null
  const url = new URL(src)
  return url.protocol === 'https:' && url.hostname === DATASET_SERVICE ? src : null
}

const rowsUrl = (clip: NarratorClip, row: number): string =>
  `https://${DATASET_SERVICE}/rows?${new URLSearchParams({ dataset: clip.dataset, config: clip.config, split: clip.split, offset: String(row), length: '1' })}`

/** ffmpeg: every part cut and joined with a short silence between – a 48 kHz mono WAV */
export function clipCommand(inputs: readonly string[], clip: NarratorClip, out: string): string[] {
  const cuts = clip.parts.map((p, i) => `[${i}]atrim=${p.from}:${p.to},asetpts=PTS-STARTPTS,aformat=sample_rates=${C.NARRATOR_CLIP_RATE}:channel_layouts=mono[p${i}]`)
  const gaps = clip.parts.slice(1).map((_, i) =>
    `anullsrc=r=${C.NARRATOR_CLIP_RATE}:cl=mono,atrim=0:${clip.gapSeconds},aformat=sample_rates=${C.NARRATOR_CLIP_RATE}:channel_layouts=mono[g${i}]`)
  const order = clip.parts.map((_, i) => (i === 0 ? `[p0]` : `[g${i - 1}][p${i}]`)).join('')
  const pieces = clip.parts.length * 2 - 1
  return ['ffmpeg', '-y', '-loglevel', 'error', ...inputs.flatMap(f => ['-i', f]),
    '-filter_complex', [...cuts, ...gaps, `${order}concat=n=${pieces}:v=0:a=1[out]`].join(';'),
    '-map', '[out]', '-c:a', 'pcm_s24le', out]
}

/** One part's recording, saved to `file`; false if it could not be fetched or is not the expected recording */
async function fetchPart(deps: ClipDeps, part: ClipPart, file: string): Promise<boolean> {
  const rows = await deps.fetch(rowsUrl(deps.clip, part.row), { signal: AbortSignal.timeout(C.NARRATOR_CLIP_TIMEOUT_MS) })
  const src = rows.ok ? rowAudioUrl(await rows.json()) : null
  if (!src) return false
  const audio = await deps.fetch(src, { signal: AbortSignal.timeout(C.NARRATOR_CLIP_TIMEOUT_MS) })
  const bytes = audio.ok ? Buffer.from(await audio.arrayBuffer()) : Buffer.alloc(0)
  if (bytes.length === 0 || bytes.length > C.NARRATOR_CLIP_MAX_BYTES) return false
  if (createHash('sha256').update(bytes).digest('hex') !== part.sha256) return false
  writeFileSync(file, bytes)
  return true
}

async function uploadClip(deps: ClipDeps, file: string): Promise<boolean> {
  const form = new FormData()
  form.set('voice_name', deps.clip.name)
  form.set('language', VOICE_LANGUAGE)
  if (deps.clip.refText) form.set('ref_text', deps.clip.refText)
  form.set('voice_file', new File([readFileSync(file)], `${deps.clip.name}.wav`, { type: 'audio/wav' }))
  const resp = await deps.fetch(voicesUrl(deps.speechUrl), { method: 'POST', body: form, signal: AbortSignal.timeout(C.NARRATOR_CLIP_TIMEOUT_MS) })
  return resp.ok
}

/**
 * Makes sure Chatterbox has the narrator's clip: 'present' when its library already holds the name, 'installed' when it
 * was built and uploaded now, 'offline' when the PC cannot be reached, 'failed' otherwise (nothing is uploaded unless
 * both recordings match their checksums).
 */
export async function installNarratorClip(deps: ClipDeps): Promise<ClipResult> {
  const inputs = deps.clip.parts.map((_, i) => join(deps.work, `part-${i}.wav`))
  const out = join(deps.work, CLIP_FILE)
  try {
    const list = await deps.fetch(voicesUrl(deps.speechUrl), { signal: AbortSignal.timeout(C.NARRATOR_CLIP_TIMEOUT_MS) })
    if (!list.ok) return 'offline' // e.g. 503 while the voice model still loads – nothing is fetched until it answers
    if (hasVoice(await list.json(), deps.clip.name)) return 'present'
    const fetched = await Promise.all(deps.clip.parts.map((p, i) => fetchPart(deps, p, inputs[i]!)))
    if (!fetched.every(Boolean)) {
      deps.log?.('📚 Lyra\'s voice clip: the recordings could not be fetched or did not match')
      return 'failed'
    }
    const cut = await deps.run(clipCommand(inputs, deps.clip, out), C.FFMPEG_TIMEOUT_MS)
    if (!cut.ok) return 'failed'
    return (await uploadClip(deps, out)) ? 'installed' : 'failed'
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    deps.log?.(`📚 Lyra's voice clip: ${message}`)
    return voiceServerDown(message) ? 'offline' : 'failed'
  } finally {
    ;[...inputs, out].forEach(f => rmSync(f, { force: true }))
  }
}
