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
})
