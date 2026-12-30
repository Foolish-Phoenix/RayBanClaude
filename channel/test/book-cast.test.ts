import { describe, expect, test } from 'bun:test'
import { mkdtempSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  castPrompt, castVoices, parseBank, parseCastAnswer, readCast, settleCast, tally, writeCast, type BankVoice, type Cast,
} from '../lib/book-cast.ts'
import type { Labels } from '../lib/book-labels.ts'

const BANK: BankVoice[] = [
  { id: 'm04', gender: 'male', describe: 'male, low pitch, brisk, flat delivery', notes: '' },
  { id: 'm07', gender: 'male', describe: 'male, moderate pitch, even pace, even delivery', notes: 'warm, older' },
  { id: 'm09', gender: 'male', describe: 'male, moderate pitch, brisk, even delivery', notes: 'sounds sad – skip' },
  { id: 'f04', gender: 'female', describe: 'female, low pitch, brisk, flat delivery', notes: '' },
  { id: 'f12', gender: 'female', describe: 'female, high pitch, even pace, lively delivery', notes: '' },
]

const chapter = (speakers: Record<number, string>, characters: Labels['characters'] = {}): Labels =>
  ({ quotes: {}, words: {}, speakers, characters })

describe('parseBank', () => {
  test('keeps voices with a bank id and a gender; drops the rest', () => {
    const raw = { voices: [
      { id: 'm07', gender: 'male', describe: 'male, moderate pitch', notes: 'warm', pitch_hz: 126 },
      { id: '../x', gender: 'male', describe: 'bad id' },
      { id: 'f12', gender: 'robot', describe: 'bad gender' },
      { id: 'f04', gender: 'female' },
    ] }
    expect(parseBank(raw)).toEqual([
      { id: 'm07', gender: 'male', describe: 'male, moderate pitch', notes: 'warm' },
      { id: 'f04', gender: 'female', describe: '', notes: '' },
    ])
    expect(parseBank('nonsense')).toEqual([])
  })
})

describe('tally', () => {
  test('counts each character\'s lines over the book and keeps the first description', () => {
    const t = tally([
      chapter({ 1: 'Matthew', 2: 'Anne', 3: 'Anne' }, { Anne: { gender: 'f', age: 'child', manner: 'chatty' } }),
      chapter({ 1: 'Anne', 2: 'Marilla' }, { Anne: { gender: 'f', age: 'teen', manner: 'grown up' },
        Marilla: { gender: 'f', age: 'adult', manner: 'stern' } }),
    ])
    expect(t).toEqual({
      Anne: { gender: 'f', age: 'child', manner: 'chatty', lines: 3 },
      Matthew: { gender: '?', age: '?', manner: '', lines: 1 },
      Marilla: { gender: 'f', age: 'adult', manner: 'stern', lines: 1 },
    })
  })
})

describe('parseCastAnswer', () => {
  const wanted = { Matthew: { gender: 'm' as const }, Anne: { gender: 'f' as const }, Marilla: { gender: 'f' as const } }

  test('takes voices that exist, match the gender and are free', () => {
    expect(parseCastAnswer('Here {"Matthew":"m07","Anne":"f12","Marilla":"f04"}', wanted, BANK, new Set()))
      .toEqual({ Matthew: 'm07', Anne: 'f12', Marilla: 'f04' })
  })

  test('refuses a wrong gender, a "skip" voice, a voice taken or used twice, and unknown names or ids', () => {
    const answer = '{"Matthew":"m09","Anne":"m04","Marilla":"f12","Bob":"m04","Ghost":"x1"}'
    expect(parseCastAnswer(answer, { ...wanted, Bob: { gender: 'm' } }, BANK, new Set(['f12']))).toEqual({ Bob: 'm04' })
    expect(parseCastAnswer('{"Anne":"f12","Marilla":"f12"}', wanted, BANK, new Set())).toEqual({ Anne: 'f12' })
    expect(parseCastAnswer('no json', wanted, BANK, new Set())).toEqual({})
  })
})

describe('castPrompt', () => {
  test('lists the characters and only the voices that may still be used', () => {
    const prompt = castPrompt({ Matthew: { gender: 'm', age: 'elderly', manner: 'shy, slow', lines: 40 } }, BANK, new Set(['m04']))
    expect(prompt).toContain('Matthew: m, elderly, 40 lines – shy, slow')
    expect(prompt).toContain('m07: male, moderate pitch, even pace, even delivery (notes: warm, older)')
    expect(prompt).not.toContain('m09')
    expect(prompt).not.toContain('m04:')
    expect(prompt).toContain('Reply with ONLY')
  })
})

describe('settleCast', () => {
  const t = tally([chapter(
    { 1: 'Matthew', 2: 'Matthew', 3: 'Matthew', 4: 'Anne', 5: 'Anne', 6: 'Anne', 7: 'Anne', 8: 'Porter', 9: 'Ghost', 10: 'Ghost', 11: 'Ghost' },
    { Matthew: { gender: 'm', age: 'elderly', manner: 'shy' }, Anne: { gender: 'f', age: 'child', manner: 'chatty' },
      Porter: { gender: 'm', age: 'adult', manner: 'gruff' } })])

  test('characters with 3+ lines and a known gender get a voice; walk-ons and unknown genders stay with the narrator', async () => {
    const asked: string[] = []
    const cast = await settleCast({ characters: {} }, t, BANK, async p => {
      asked.push(p)
      return '{"Matthew":"m07","Anne":"f12"}'
    })
    expect(asked[0]).toContain('Matthew')
    expect(asked[0]).not.toContain('Porter')
    expect(asked[0]).not.toContain('Ghost')
    expect(cast.characters.Matthew).toEqual({ gender: 'm', age: 'elderly', manner: 'shy', lines: 3, voice: 'm07' })
    expect(cast.characters.Porter?.voice).toBeUndefined()
    expect(cast.characters.Ghost?.voice).toBeUndefined()
  })

  test('a voice once given is never changed, and nobody is asked about when nothing is open', async () => {
    const before: Cast = { characters: {
      Matthew: { gender: 'm', age: 'elderly', manner: 'shy', lines: 3, voice: 'm04' },
      Anne: { gender: 'f', age: 'child', manner: 'chatty', lines: 4, voice: 'f12' },
    } }
    const cast = await settleCast(before, t, BANK, async () => { throw new Error('should not ask') })
    expect(cast.characters.Matthew?.voice).toBe('m04')
    expect(cast.characters.Anne?.voice).toBe('f12')
  })

  test('a new character gets a voice nobody in the book has; a bad answer is asked once more', async () => {
    const before: Cast = { characters: { Matthew: { gender: 'm', age: 'elderly', manner: 'shy', lines: 3, voice: 'm07' } } }
    const answers = ['{"Anne":"m04"}', '{"Anne":"f04"}']
    const cast = await settleCast(before, t, BANK, async () => answers.shift() ?? null)
    expect(cast.characters.Anne?.voice).toBe('f04')
  })

  test('no answer at all leaves everyone with the narrator', async () => {
    const cast = await settleCast({ characters: {} }, t, BANK, async () => null)
    expect(cast.characters.Anne?.voice).toBeUndefined()
  })
})

describe('castVoices / cast file', () => {
  test('cast characters map to their voice on the voice server', () => {
    const cast: Cast = { characters: {
      Anne: { gender: 'f', age: 'child', manner: '', lines: 4, voice: 'f12' },
      Porter: { gender: 'm', age: 'adult', manner: '', lines: 1 },
    } }
    expect(castVoices(cast)).toEqual({ voices: { Anne: 'bank-f12' } })
  })

  test('written and read back; a missing or broken file is an empty cast, a voice edited to junk is dropped', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cast-'))
    const cast: Cast = { characters: { Anne: { gender: 'f', age: 'child', manner: 'chatty', lines: 4, voice: 'f12' } } }
    writeCast(join(dir, 'cast.json'), cast)
    expect(readCast(join(dir, 'cast.json'))).toEqual(cast)
    expect(readCast(join(dir, 'none.json'))).toEqual({ characters: {} })
    writeCast(join(dir, 'odd.json'), { characters: { Anne: { gender: 'f', age: 'child', manner: '', lines: 4, voice: '../x' } } })
    expect(readCast(join(dir, 'odd.json')).characters.Anne?.voice).toBeUndefined()
  })
})
