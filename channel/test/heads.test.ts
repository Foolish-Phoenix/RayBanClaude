/**
 * Unit tests of Hydra's heads (lib/heads.ts). Runs with `bun test`.
 */

import { describe, expect, test } from 'bun:test'
import { cleanHead, headsInstructions, headVoices } from '../lib/heads.ts'

describe('heads', () => {
  test('head ids are cleaned case-insensitively; anything else is no head', () => {
    expect(cleanHead(' Atlas ')).toBe('atlas')
    expect(cleanHead('ZIGGY')).toBe('ziggy')
    expect(cleanHead('hydra')).toBeUndefined()
    expect(cleanHead(3)).toBeUndefined()
  })

  test('default voices per head', () => {
    expect(headVoices({})).toEqual({
      atlas: { voice: 'bm_george', speed: 1 },
      sage: { voice: 'af_heart', speed: 0.95 },
      ziggy: { voice: 'am_puck', speed: 1.1 },
    })
  })

  test('voices and speeds from the .env, invalid values fall back to the defaults', () => {
    const voices = headVoices({
      HEAD_ZIGGY_VOICE: 'af_bella+af_sky',
      HEAD_ZIGGY_SPEED: '1.3',
      HEAD_SAGE_SPEED: 'fast',
      HEAD_ATLAS_VOICE: 'bad voice',
      HEAD_ATLAS_SPEED: '3',
    })
    expect(voices.ziggy).toEqual({ voice: 'af_bella+af_sky', speed: 1.3 })
    expect(voices.sage).toEqual({ voice: 'af_heart', speed: 0.95 })
    expect(voices.atlas).toEqual({ voice: 'bm_george', speed: 1 })
  })

  test('the instructions describe all three heads and the requested-head rule', () => {
    const text = headsInstructions()
    expect(text).toContain('Atlas')
    expect(text).toContain('Sage')
    expect(text).toContain('Ziggy')
    expect(text).toContain('[Head: ')
    expect(text).toContain('requested by the user')
  })
})
