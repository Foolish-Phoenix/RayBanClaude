/**
 * Unit tests of the voice output helpers (lib/tts.ts). Runs with `bun test`.
 */

import { describe, expect, test } from 'bun:test'
import { MAX_TTS_CHARS } from '../lib/constants.ts'
import { cleanTtsModel, cleanTtsUrl, cleanTtsVoice, openAiSpeechBody, resolveBackend } from '../lib/tts.ts'

const KOKORO_URL = 'http://localhost:8880/v1/audio/speech'

describe('voice output backend', () => {
  test('older installations keep what they had', () => {
    expect(resolveBackend(undefined, 'sk_0123456789abcdef01234567')).toBe('elevenlabs')
    expect(resolveBackend(undefined, '')).toBe('iphone')
  })

  test('an explicit backend wins, unknown values fall back', () => {
    expect(resolveBackend('openai', '')).toBe('openai')
    expect(resolveBackend('iphone', 'sk_0123456789abcdef01234567')).toBe('iphone')
    expect(resolveBackend('piper', '')).toBe('iphone')
  })
})

describe('OpenAI-compatible TTS input', () => {
  test('accepts http(s) URLs of a local server', () => {
    expect(cleanTtsUrl(` ${KOKORO_URL} `)).toBe(KOKORO_URL)
    expect(cleanTtsUrl('https://tts.example.com/v1/audio/speech')).toBe('https://tts.example.com/v1/audio/speech')
  })

  test('rejects other schemes, credentials in the URL and garbage', () => {
    expect(cleanTtsUrl('file:///etc/passwd')).toBeNull()
    expect(cleanTtsUrl('http://user:pass@localhost:8880/v1/audio/speech')).toBeNull()
    expect(cleanTtsUrl('http://localhost:8880/v1/audio/speech#x')).toBeNull()
    expect(cleanTtsUrl('not a url')).toBeNull()
    expect(cleanTtsUrl(undefined)).toBeNull()
  })

  test('voice and model names', () => {
    expect(cleanTtsVoice('af_bella+af_sky')).toBe('af_bella+af_sky')
    expect(cleanTtsVoice('voice with spaces')).toBeNull()
    expect(cleanTtsModel('gpt-4o-mini-tts')).toBe('gpt-4o-mini-tts')
    expect(cleanTtsModel('../x')).toBeNull()
  })

  test('request body follows the OpenAI speech API and caps the text', () => {
    const body = JSON.parse(openAiSpeechBody('x'.repeat(MAX_TTS_CHARS + 1), { url: KOKORO_URL, voice: 'af_heart', model: 'kokoro' }))
    expect(body).toEqual({ model: 'kokoro', voice: 'af_heart', input: 'x'.repeat(MAX_TTS_CHARS), response_format: 'mp3' })
  })

  test('a head speed goes into the request; without one there is no speed field', () => {
    const withSpeed = JSON.parse(openAiSpeechBody('hi', { url: KOKORO_URL, voice: 'am_puck', model: 'kokoro', speed: 1.1 }))
    expect(withSpeed.speed).toBe(1.1)
    expect('speed' in JSON.parse(openAiSpeechBody('hi', { url: KOKORO_URL, voice: 'am_puck', model: 'kokoro' }))).toBe(false)
  })
})
