import { describe, expect, test } from 'bun:test'
import { bookEngine, omnivoiceBody, omnivoiceConfig } from '../lib/book-voice.ts'

const CHATTERBOX_ON_PC = 'http://192.168.1.85:4123/v1/audio/speech'
const OMNIVOICE_ON_PC = 'http://192.168.1.85:4124/v1/audio/speech'

describe('omnivoiceConfig', () => {
  test('next to Chatterbox on the same PC, port 4124', () => {
    expect(omnivoiceConfig({ BOOK_TTS_URL: CHATTERBOX_ON_PC })).toEqual({ url: OMNIVOICE_ON_PC })
  })

  test('its own address wins', () => {
    expect(omnivoiceConfig({ BOOK_TTS_URL: CHATTERBOX_ON_PC, BOOK_OMNIVOICE_URL: 'http://10.0.0.5:9000/v1/audio/speech' }))
      .toEqual({ url: 'http://10.0.0.5:9000/v1/audio/speech' })
  })

  test('off without any address, with BOOK_OMNIVOICE=off, or with an unsafe address', () => {
    expect(omnivoiceConfig({})).toBeNull()
    expect(omnivoiceConfig({ BOOK_TTS_URL: CHATTERBOX_ON_PC, BOOK_OMNIVOICE: 'Off' })).toBeNull()
    expect(omnivoiceConfig({ BOOK_OMNIVOICE_URL: 'file:///etc/passwd' })).toBeNull()
  })

  test('a speed only in range', () => {
    expect(omnivoiceConfig({ BOOK_TTS_URL: CHATTERBOX_ON_PC, BOOK_OMNIVOICE_SPEED: '0.9' })).toEqual({ url: OMNIVOICE_ON_PC, speed: 0.9 })
    expect(omnivoiceConfig({ BOOK_TTS_URL: CHATTERBOX_ON_PC, BOOK_OMNIVOICE_SPEED: '5' })).toEqual({ url: OMNIVOICE_ON_PC })
  })
})

describe('omnivoiceBody', () => {
  test('text and voice, speed only when set', () => {
    expect(JSON.parse(omnivoiceBody('Hello.', { url: OMNIVOICE_ON_PC }, 'lyra-ov'))).toEqual({ input: 'Hello.', voice: 'lyra-ov' })
    expect(JSON.parse(omnivoiceBody('Hello.', { url: OMNIVOICE_ON_PC, speed: 0.9 }, 'lyra-ov'))).toEqual({ input: 'Hello.', voice: 'lyra-ov', speed: 0.9 })
  })

  test('long text is cut to what one request takes', () => {
    expect(JSON.parse(omnivoiceBody('a'.repeat(5000), { url: OMNIVOICE_ON_PC }, 'lyra-ov')).input).toHaveLength(3000)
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
