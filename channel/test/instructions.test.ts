import { describe, expect, test } from 'bun:test'
import { FEATURE_INSTRUCTIONS } from '../lib/instructions.ts'

describe('feature instructions', () => {
  test('"what can you do?" is answered with an overview, app-only features included', () => {
    const text = FEATURE_INSTRUCTIONS.join('\n')
    expect(text).toContain('WHAT BALAUR CAN DO')
    expect(text).toContain('Without the PC the app itself answers')
    expect(text).toContain('AirPods')
    expect(text).toContain('four tabs')
  })

  test('council mode only on request, and in a fixed order of heads', () => {
    const text = FEATURE_INSTRUCTIONS.join('\n')
    expect(text).toContain('only when the user says "council"')
    expect(text.indexOf('Atlas – the strict')).toBeLessThan(text.indexOf('Bella – a creative'))
    expect(text.indexOf('Bella – a creative')).toBeLessThan(text.indexOf('Sage – a one-sentence'))
  })

  test('server changes need a yes; sizes are estimates; whispers get whisper: true', () => {
    const text = FEATURE_INSTRUCTIONS.join('\n')
    expect(text).toContain('ONLY after the user says yes')
    expect(text).toContain('credit card (85.6 × 54 mm)')
    expect(text).toContain('whisper: true')
  })

  test('made files are attached with reply files; meeting transcripts become a note with a summary', () => {
    const text = FEATURE_INSTRUCTIONS.join('\n')
    expect(text).toContain('MAKING FILES')
    expect(text).toContain('attach it with reply files')
    expect(text).toContain('[Meeting recording transcript')
    expect(text).toContain('note_save')
  })

  test('colour readings: resistor bands, no doneness temperature from colour; heads can hand over', () => {
    const text = FEATURE_INSTRUCTIONS.join('\n')
    expect(text).toContain('COLOURS')
    expect(text).toContain('yellow, violet, red = 4.7 kΩ')
    expect(text).toContain('Never give a doneness temperature from colour')
    expect(text).toContain('HANDING OVER BETWEEN HEADS')
  })
})
