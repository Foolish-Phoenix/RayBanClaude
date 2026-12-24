import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bookEngine, localOmnivoiceCommand, omnivoiceBankUrl, omnivoiceBody, omnivoiceConfig, omnivoiceUpToDate, takesNameSounds } from '../lib/book-voice.ts'

const CHATTERBOX_ON_PC = 'http://192.168.1.85:4123/v1/audio/speech'
const OMNIVOICE_ON_PC = 'http://192.168.1.85:4124/v1/audio/speech'
const LYRA_MODEL = 'lyra-r3'

describe('omnivoiceConfig', () => {
  test('next to Chatterbox on the same PC, port 4124', () => {
    expect(omnivoiceConfig({ BOOK_TTS_URL: CHATTERBOX_ON_PC })).toEqual({ url: OMNIVOICE_ON_PC, guidance: 1.5, model: LYRA_MODEL })
  })

  test('its own address wins', () => {
    expect(omnivoiceConfig({ BOOK_TTS_URL: CHATTERBOX_ON_PC, BOOK_OMNIVOICE_URL: 'http://10.0.0.5:9000/v1/audio/speech' }))
      .toEqual({ url: 'http://10.0.0.5:9000/v1/audio/speech', guidance: 1.5, model: LYRA_MODEL })
  })

  test('off without any address, with BOOK_OMNIVOICE=off, or with an unsafe address', () => {
    expect(omnivoiceConfig({})).toBeNull()
    expect(omnivoiceConfig({ BOOK_TTS_URL: CHATTERBOX_ON_PC, BOOK_OMNIVOICE: 'Off' })).toBeNull()
    expect(omnivoiceConfig({ BOOK_OMNIVOICE_URL: 'file:///etc/passwd' })).toBeNull()
  })

  test('guidance 1.5 – the looser reading the user chose (version 4) – or BOOK_OMNIVOICE_GUIDANCE in range', () => {
    expect(omnivoiceConfig({ BOOK_TTS_URL: CHATTERBOX_ON_PC, BOOK_OMNIVOICE_GUIDANCE: '2' })).toEqual({ url: OMNIVOICE_ON_PC, guidance: 2, model: LYRA_MODEL })
    expect(omnivoiceConfig({ BOOK_TTS_URL: CHATTERBOX_ON_PC, BOOK_OMNIVOICE_GUIDANCE: '9' })).toEqual({ url: OMNIVOICE_ON_PC, guidance: 1.5, model: LYRA_MODEL })
  })

  test('the chosen retrained model by default (blend of round 3 steps 300 and 500), another by name, or any', () => {
    expect(omnivoiceConfig({ BOOK_TTS_URL: CHATTERBOX_ON_PC, BOOK_OMNIVOICE_MODEL: 'lyra-other' })?.model).toBe('lyra-other')
    expect(omnivoiceConfig({ BOOK_TTS_URL: CHATTERBOX_ON_PC, BOOK_OMNIVOICE_MODEL: 'any' })).toEqual({ url: OMNIVOICE_ON_PC, guidance: 1.5 })
    expect(omnivoiceConfig({ BOOK_TTS_URL: CHATTERBOX_ON_PC, BOOK_OMNIVOICE_MODEL: '../etc' })?.model).toBe(LYRA_MODEL)
  })

  test('a speed only in range', () => {
    expect(omnivoiceConfig({ BOOK_TTS_URL: CHATTERBOX_ON_PC, BOOK_OMNIVOICE_SPEED: '0.9' })).toEqual({ url: OMNIVOICE_ON_PC, guidance: 1.5, speed: 0.9, model: LYRA_MODEL })
    expect(omnivoiceConfig({ BOOK_TTS_URL: CHATTERBOX_ON_PC, BOOK_OMNIVOICE_SPEED: '5' })).toEqual({ url: OMNIVOICE_ON_PC, guidance: 1.5, model: LYRA_MODEL })
  })
})

describe('omnivoiceBody', () => {
  test('text and voice, speed only when set', () => {
    expect(JSON.parse(omnivoiceBody('Hello.', { url: OMNIVOICE_ON_PC, guidance: 1.5 }, 'lyra-ov'))).toEqual({ input: 'Hello.', voice: 'lyra-ov', guidance: 1.5, denoise: false })
    expect(JSON.parse(omnivoiceBody('Hello.', { url: OMNIVOICE_ON_PC, guidance: 1.5, speed: 0.9 }, 'lyra-ov'))).toEqual({ input: 'Hello.', voice: 'lyra-ov', guidance: 1.5, denoise: false, speed: 0.9 })
  })

  test("a quote's pace multiplies Lyra's own speed; a speed of 1 adds nothing", () => {
    const body = (config: { url: string, guidance: number, speed?: number }, pace?: number) =>
      JSON.parse(omnivoiceBody('Run!', config, 'bank-f12', pace))
    expect(body({ url: OMNIVOICE_ON_PC, guidance: 1.5 }, 1.15).speed).toBe(1.15)
    expect(body({ url: OMNIVOICE_ON_PC, guidance: 1.5, speed: 0.9 }, 1.15).speed).toBeCloseTo(1.035, 6)
    expect(body({ url: OMNIVOICE_ON_PC, guidance: 1.5 }, 1).speed).toBeUndefined()
    expect(body({ url: OMNIVOICE_ON_PC, guidance: 1.5 }).voice).toBe('bank-f12')
  })

  test('long text is cut to what one request takes', () => {
    expect(JSON.parse(omnivoiceBody('a'.repeat(5000), { url: OMNIVOICE_ON_PC, guidance: 1.5 }, 'lyra-ov')).input).toHaveLength(3000)
  })
})

describe('bookEngine', () => {
  test('Chatterbox until OmniVoice has answered once', () => {
    expect(bookEngine({ omnivoice: true, omnivoiceSeen: false, chatterbox: true })).toBe('chatterbox')
  })

  test('OmniVoice from then on – even while it is off, so a book never switches back and forth', () => {
    expect(bookEngine({ omnivoice: true, omnivoiceSeen: true, chatterbox: true })).toBe('omnivoice')
  })

  test('only OmniVoice set up: it, waiting for it if need be', () => {
    expect(bookEngine({ omnivoice: true, omnivoiceSeen: false, chatterbox: false })).toBe('omnivoice')
  })

  test('OmniVoice switched off: Chatterbox, else Kokoro', () => {
    expect(bookEngine({ omnivoice: false, omnivoiceSeen: true, chatterbox: true })).toBe('chatterbox')
    expect(bookEngine({ omnivoice: false, omnivoiceSeen: false, chatterbox: false })).toBe('kokoro')
  })
})

describe('OmniVoice on this server (omnivoice/server-setup.sh)', () => {
  const LOCAL = 'http://127.0.0.1:4124/v1/audio/speech'

  test('a local OmniVoice wins over the PC', () => {
    expect(omnivoiceConfig({ BOOK_TTS_URL: CHATTERBOX_ON_PC }, LOCAL)).toEqual({ url: LOCAL, guidance: 1.5, model: LYRA_MODEL })
    expect(omnivoiceConfig({}, LOCAL)).toEqual({ url: LOCAL, guidance: 1.5, model: LYRA_MODEL })
  })

  test('BOOK_OMNIVOICE_URL still wins, and off is off', () => {
    expect(omnivoiceConfig({ BOOK_OMNIVOICE_URL: 'http://10.0.0.5:9000/v1/audio/speech' }, LOCAL)).toEqual({ url: 'http://10.0.0.5:9000/v1/audio/speech', guidance: 1.5, model: LYRA_MODEL })
    expect(omnivoiceConfig({ BOOK_OMNIVOICE: 'off' }, LOCAL)).toBeNull()
  })
})

describe('localOmnivoiceCommand', () => {
  const home = mkdtempSync(join(tmpdir(), 'home-'))

  test('none until server-setup.sh has made ~/omnivoice', () => {
    expect(localOmnivoiceCommand({}, home, '/repo')).toBeNull()
  })

  test('uvicorn on this machine only, port 4124, with the repo\'s server', () => {
    mkdirSync(join(home, 'omnivoice', 'bin'), { recursive: true })
    writeFileSync(join(home, 'omnivoice', 'bin', 'python'), '')
    expect(localOmnivoiceCommand({}, home, '/repo')).toEqual([
      join(home, 'omnivoice', 'bin', 'python'), '-m', 'uvicorn', '--app-dir', join('/repo', 'omnivoice'), 'server:app',
      '--host', '127.0.0.1', '--port', '4124',
    ])
  })

  test('not with BOOK_OMNIVOICE=off or an address of its own', () => {
    expect(localOmnivoiceCommand({ BOOK_OMNIVOICE: 'off' }, home, '/repo')).toBeNull()
    expect(localOmnivoiceCommand({ BOOK_OMNIVOICE_URL: 'http://10.0.0.5:9000/v1/audio/speech' }, home, '/repo')).toBeNull()
  })
})

describe('omnivoiceUpToDate', () => {
  test('only an OmniVoice that says it applies the denoise setting reads for Lyra (an older one would ignore it)', () => {
    expect(omnivoiceUpToDate(new Headers({ 'X-Balaur-OmniVoice': 'denoise' }))).toBe(true)
    expect(omnivoiceUpToDate(new Headers({ 'x-balaur-omnivoice': 'speed, denoise' }))).toBe(true)
    expect(omnivoiceUpToDate(new Headers())).toBe(false)
    expect(omnivoiceUpToDate(new Headers({ 'X-Balaur-OmniVoice': 'speed' }))).toBe(false)
  })

  test('with a retrained model chosen, only an OmniVoice running that model reads for Lyra', () => {
    expect(omnivoiceUpToDate(new Headers({ 'X-Balaur-OmniVoice': 'denoise,model=lyra-relaxed' }), 'lyra-relaxed')).toBe(true)
    expect(omnivoiceUpToDate(new Headers({ 'X-Balaur-OmniVoice': 'denoise' }), 'lyra-relaxed')).toBe(false)
    expect(omnivoiceUpToDate(new Headers({ 'X-Balaur-OmniVoice': 'denoise,model=base' }), 'lyra-relaxed')).toBe(false)
    expect(omnivoiceUpToDate(new Headers({ 'X-Balaur-OmniVoice': 'model=lyra-relaxed' }), 'lyra-relaxed')).toBe(false)
  })

  test('without a chosen model any model will do, as before', () => {
    expect(omnivoiceUpToDate(new Headers({ 'X-Balaur-OmniVoice': 'denoise,model=lyra-relaxed' }))).toBe(true)
  })
})

describe('omnivoiceConfig model', () => {
  test('BOOK_OMNIVOICE_MODEL names the retrained model the PC must run', () => {
    expect(omnivoiceConfig({ BOOK_TTS_URL: CHATTERBOX_ON_PC, BOOK_OMNIVOICE_MODEL: 'lyra-relaxed' }))
      .toEqual({ url: OMNIVOICE_ON_PC, guidance: 1.5, model: 'lyra-relaxed' })
  })

  test('a model name outside lower-case letters, digits and dashes falls back to the chosen model', () => {
    expect(omnivoiceConfig({ BOOK_TTS_URL: CHATTERBOX_ON_PC, BOOK_OMNIVOICE_MODEL: '../etc' }))
      .toEqual({ url: OMNIVOICE_ON_PC, guidance: 1.5, model: LYRA_MODEL })
    expect(omnivoiceConfig({ BOOK_TTS_URL: CHATTERBOX_ON_PC, BOOK_OMNIVOICE_MODEL: 'a'.repeat(41) }))
      .toEqual({ url: OMNIVOICE_ON_PC, guidance: 1.5, model: LYRA_MODEL })
  })
})

describe('omnivoiceBankUrl', () => {
  test('the voice bank sits beside the speech endpoint', () => {
    expect(omnivoiceBankUrl({ url: OMNIVOICE_ON_PC, guidance: 1.5 })).toBe('http://192.168.1.85:4124/voicebank')
  })
})

describe('takesNameSounds', () => {
  test('OmniVoice takes the bracketed name sounds, the Qwen reader plain names', () => {
    expect(takesNameSounds(omnivoiceConfig({ BOOK_TTS_URL: 'http://192.168.1.85:4123/v1/audio/speech' })!)).toBe(true)
    expect(takesNameSounds(omnivoiceConfig({ BOOK_TTS_URL: 'http://192.168.1.85:4123/v1/audio/speech', BOOK_OMNIVOICE_MODEL: 'qwen-velvet' })!)).toBe(false)
    expect(takesNameSounds(omnivoiceConfig({ BOOK_TTS_URL: 'http://192.168.1.85:4123/v1/audio/speech', BOOK_OMNIVOICE_MODEL: 'any' })!)).toBe(true)
  })
})
