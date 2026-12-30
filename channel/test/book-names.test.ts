import { describe, expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { nameWords, namesPrompt, parseNames, readNames, settleNames, withNames, writeNames } from '../lib/book-names.ts'

describe('nameWords', () => {
  test('the words of the cast names, once each, without short words', () => {
    expect(nameWords(['Agatha', 'Mrs. Dorrigan', 'Agatha Dorrigan', 'Jo', "O'Hara"])).toEqual(['Agatha', 'Mrs', 'Dorrigan', 'Hara'])
  })
})

describe('namesPrompt', () => {
  test('asks for dictionary sounds of the listed names only', () => {
    const prompt = namesPrompt(['Agatha', 'Dorrigan'])
    expect(prompt).toContain('Agatha, Dorrigan')
    expect(prompt).toContain('AE1 G AH0 TH AH0')
  })
})

describe('parseNames', () => {
  test('keeps valid sounds for asked names, drops the rest', () => {
    const raw = 'Sure: {"Agatha": "AE1 G AH0 TH AH0", "Dorrigan": "d ao1 r", "Bob": "B AA1 B", "Hara": "[HH AA1 R AH0]"}'
    expect(parseNames(raw, ['Agatha', 'Dorrigan', 'Hara'])).toEqual({ Agatha: 'AE1 G AH0 TH AH0' })
  })

  test('nothing from an answer without JSON', () => {
    expect(parseNames('no idea', ['Agatha'])).toEqual({})
  })
})

describe('withNames', () => {
  const names = { Agatha: 'AE1 G AH0 TH AH0', Kris: 'K R IH1 S', Brit: 'B R IH1 T' }

  test('a name becomes its sounds in brackets, other words stay', () => {
    expect(withNames('“Hello,” said Agatha. agatha AGATHA', names)).toBe('“Hello,” said [AE1 G AH0 TH AH0]. agatha AGATHA')
  })

  test('a possessive gets its ending sound', () => {
    expect(withNames("Agatha's book, Kris’s car, Brit's hat", names))
      .toBe('[AE1 G AH0 TH AH0 Z] book, [K R IH1 S IH0 Z] car, [B R IH1 T S] hat')
  })

  test('no names, no change', () => {
    expect(withNames('Agatha left.', {})).toBe('Agatha left.')
  })
})

describe('settleNames', () => {
  test('asks only for names without sounds and never changes a saved one', async () => {
    const asked: string[] = []
    const names = await settleNames({ Agatha: 'AE1 G AH0 TH AH0' }, ['Agatha', 'Dorrigan'], async prompt => {
      asked.push(prompt)
      return '{"Agatha": "EY1 G AH0", "Dorrigan": "D AO1 R IH0 G AH0 N"}'
    })
    expect(names).toEqual({ Agatha: 'AE1 G AH0 TH AH0', Dorrigan: 'D AO1 R IH0 G AH0 N' })
    expect(asked).toHaveLength(1)
    expect(asked[0]).not.toContain('Agatha,')
  })

  test('nothing new to ask: no question', async () => {
    const names = await settleNames({ Agatha: 'AE1 G AH0 TH AH0' }, ['Agatha'], async () => { throw new Error('asked') })
    expect(names).toEqual({ Agatha: 'AE1 G AH0 TH AH0' })
  })

  test('Claude unreachable: the saved names stay', async () => {
    expect(await settleNames({}, ['Agatha'], async () => null)).toEqual({})
  })
})

describe('readNames / writeNames', () => {
  test('round trip; edited entries go through the same checks', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'names-')), 'names.json')
    expect(readNames(file)).toEqual({})
    writeNames(file, { Agatha: 'AE1 G AH0 TH AH0' })
    expect(readNames(file)).toEqual({ Agatha: 'AE1 G AH0 TH AH0' })
    writeFileSync(file, '{"Agatha": "AE1 G AH0 TH AH0", "x": "[evil]", "Bob": 5}')
    expect(readNames(file)).toEqual({ Agatha: 'AE1 G AH0 TH AH0' })
  })
})
