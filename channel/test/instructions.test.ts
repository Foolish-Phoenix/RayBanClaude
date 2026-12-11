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
})
