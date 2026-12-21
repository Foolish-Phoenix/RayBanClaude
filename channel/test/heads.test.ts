/**
 * Unit tests of Balaur's heads (lib/heads.ts). Runs with `bun test`.
 */

import { describe, expect, test } from 'bun:test'
import { cleanHead, headFromText, headProfiles, headsInstructions, headVoices } from '../lib/heads.ts'

describe('a head named at the start of the message', () => {
  test('"Hey Atlas" alone or with a question picks Atlas; a name later in the sentence does not', () => {
    expect(headFromText('Hey Atlas')).toBe('atlas')
    expect(headFromText('hey atlas.')).toBe('atlas')
    expect(headFromText('Atlas, what is a joist?')).toBe('atlas')
    expect(headFromText('Hi Bella, tell me a story')).toBe('bella')
    expect(headFromText('Okay Sage')).toBe('sage')
    expect(headFromText('Tell Atlas I said hi')).toBeUndefined()
    expect(headFromText('Hey Balaur')).toBeUndefined()
    expect(headFromText('Atlases are heavy')).toBeUndefined()
  })

  test('a renamed head is found by its new name', () => {
    const profiles = headProfiles({ HEAD_ATLAS_NAME: 'Mary Jo' })
    expect(headFromText('Hey Mary Jo, quick question', profiles)).toBe('atlas')
    expect(headFromText('Hey Atlas', profiles)).toBeUndefined()
  })
})

describe('heads', () => {
  test('head ids are cleaned case-insensitively; anything else is no head', () => {
    expect(cleanHead(' Atlas ')).toBe('atlas')
    expect(cleanHead('BELLA')).toBe('bella')
    expect(cleanHead('balaur')).toBeUndefined()
    expect(cleanHead(3)).toBeUndefined()
  })

  test('default voices per head', () => {
    expect(headVoices({})).toEqual({
      atlas: { voice: 'am_michael', speed: 0.95 },
      sage: { voice: 'af_heart', speed: 0.95 },
      bella: { voice: 'af_bella', speed: 1.05 },
    })
  })

  test('voices and speeds from the .env, invalid values fall back to the defaults', () => {
    const voices = headVoices({
      HEAD_BELLA_VOICE: 'af_bella+af_sky',
      HEAD_BELLA_SPEED: '1.3',
      HEAD_SAGE_SPEED: 'fast',
      HEAD_ATLAS_VOICE: 'bad voice',
      HEAD_ATLAS_SPEED: '3',
    })
    expect(voices.bella).toEqual({ voice: 'af_bella+af_sky', speed: 1.3 })
    expect(voices.sage).toEqual({ voice: 'af_heart', speed: 0.95 })
    expect(voices.atlas).toEqual({ voice: 'am_michael', speed: 0.95 })
  })

  test('the instructions describe all three heads and the requested-head rule', () => {
    const text = headsInstructions()
    expect(text).toContain('Atlas')
    expect(text).toContain('Sage')
    expect(text).toContain('Bella')
    expect(text).toContain('[Head: ')
    expect(text).toContain('requested by the user')
  })

  test('a requested head binds only the message that carries it – "Hey Balaur" afterwards frees the pick', () => {
    // The app strips the wake word and re-sends the head on every forced follow-up, so Claude must not
    // keep a head on its own after a message without the line
    const text = headsInstructions()
    expect(text).toContain('only the message that carries this line')
    expect(text).not.toContain('also its follow-ups')
  })
})

describe('editable names and personalities', () => {
  test('dashboard edits override the defaults', async () => {
    const { headProfiles, cleanHeadUpdates } = await import('../lib/heads.ts')
    const profiles = headProfiles({ HEAD_BELLA_NAME: 'Zoë', HEAD_BELLA_PERSONALITY: 'a cheerful storyteller' })
    expect(profiles.bella).toEqual({ name: 'Zoë', personality: 'a cheerful storyteller' })
    expect(profiles.atlas.name).toBe('Atlas')
    expect(cleanHeadUpdates({ bella: { name: 'Zoë', personality: 'fun' } })).toEqual({ HEAD_BELLA_NAME: 'Zoë', HEAD_BELLA_PERSONALITY: 'fun' })
  })

  test('invalid names are refused', async () => {
    const { headProfiles, cleanHeadUpdates } = await import('../lib/heads.ts')
    expect(headProfiles({ HEAD_SAGE_NAME: '<script>' }).sage.name).toBe('Sage')
    expect(cleanHeadUpdates({ sage: { name: 'Sage!' } })).toBeNull()
  })
})
