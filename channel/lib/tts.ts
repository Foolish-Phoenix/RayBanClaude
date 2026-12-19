/**
 * Voice output on the server: which backend speaks Claude's replies.
 *
 * - `iphone`: no audio from the server – the app uses the free iPhone voice
 * - `elevenlabs`: ElevenLabs (paid, API key)
 * - `openai`: any OpenAI-compatible `/v1/audio/speech` endpoint, e.g. a self-hosted Kokoro server –
 *   free and local (http://localhost:8880/v1/audio/speech)
 */

import { MAX_TTS_CHARS, OPENAI_TTS_DEFAULT_MODEL, OPENAI_TTS_DEFAULT_VOICE, OPENAI_TTS_FORMAT } from './constants.ts'
import { TTS_MODEL, TTS_VOICE } from './patterns.ts'

export const TTS_BACKENDS = ['iphone', 'elevenlabs', 'openai'] as const
export type TtsBackend = (typeof TTS_BACKENDS)[number]

export const TTS_BACKEND_LABELS: Readonly<Record<TtsBackend, string>> = {
  iphone: 'iPhone (free)',
  elevenlabs: 'ElevenLabs',
  openai: 'Local TTS (OpenAI-compatible)',
}

/** Only these URL schemes may be called – no file:, data: or anything else */
const ALLOWED_URL_PROTOCOLS: readonly string[] = ['http:', 'https:']

export function isTtsBackend(raw: unknown): raw is TtsBackend {
  return TTS_BACKENDS.some(b => b === raw)
}

/**
 * Backend from the .env. Without TTS_BACKEND (installations before this setting) it stays as it was:
 * ElevenLabs if a key is stored, otherwise the iPhone voice.
 */
export function resolveBackend(raw: string | undefined, elevenLabsKey: string): TtsBackend {
  if (isTtsBackend(raw)) return raw
  return elevenLabsKey ? 'elevenlabs' : 'iphone'
}

/**
 * Validated endpoint URL, or null. Only http/https, no credentials in the URL, no fragment.
 * Example: "http://localhost:8880/v1/audio/speech" → same string; "file:///etc/passwd" → null.
 */
export function cleanTtsUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!URL.canParse(trimmed)) return null
  const url = new URL(trimmed)
  const valid = ALLOWED_URL_PROTOCOLS.includes(url.protocol) && !url.username && !url.password && !url.hash
  return valid ? url.toString() : null
}

/** Voice name such as "af_heart" or a Kokoro mix "af_bella+af_sky"; null if invalid */
export function cleanTtsVoice(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  return TTS_VOICE.test(trimmed) ? trimmed : null
}

/** Model name such as "kokoro" or "tts-1"; null if invalid */
export function cleanTtsModel(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  return TTS_MODEL.test(trimmed) ? trimmed : null
}

export interface OpenAiTtsConfig {
  readonly url: string
  readonly voice: string
  readonly model: string
}

export const DEFAULT_OPENAI_TTS: Omit<OpenAiTtsConfig, 'url'> = {
  voice: OPENAI_TTS_DEFAULT_VOICE,
  model: OPENAI_TTS_DEFAULT_MODEL,
}

/** JSON body of an OpenAI-compatible speech request (MP3, which the app plays directly); `speed` per head */
export function openAiSpeechBody(text: string, config: OpenAiTtsConfig & { readonly speed?: number }): string {
  return JSON.stringify({
    model: config.model,
    voice: config.voice,
    input: text.slice(0, MAX_TTS_CHARS),
    response_format: OPENAI_TTS_FORMAT,
    ...(config.speed === undefined ? {} : { speed: config.speed }),
  })
}
