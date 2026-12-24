/**
 * Lyra's takes checked against their text by the words Whisper hears: what to keep, and when to read again.
 */

import { describe, expect, test } from 'bun:test'
import { textWords, wordCheck, wordGaps, type Heard } from '../lib/book-words.ts'

/** Heard words, each 0.3 s long with 0.05 s between them, from `at`; a sentence end leaves a 1 s gap */
function heard(text: string, at = 0.5): Heard[] {
  return text.split(' ').reduce<{ t: number, words: Heard[] }>((acc, w) => {
    const word: Heard = { word: w, start: acc.t, end: acc.t + 0.3 }
    return { t: word.end + (/[.!?]$/.test(w) ? 1 : 0.05), words: [...acc.words, word] }
  }, { t: at, words: [] }).words
}

describe('textWords', () => {
  test('words in lower case, without punctuation; sentence ends marked', () => {
    expect(textWords('“Don’t go,” she said. Run!')).toEqual([
      { word: "don't", end: false }, { word: 'go', end: false }, { word: 'she', end: false },
      { word: 'said', end: true }, { word: 'run', end: true },
    ])
  })
})

describe('wordCheck', () => {
  const LINE = 'That was enough to convince Colton. He wrapped a pillow around his head.'

  test('all words heard: keep from the first word to the last, with a gap between the sentences silenced', () => {
    const h = heard('That was enough to convince Colton. He wrapped a pillow around his head.')
    const check = wordCheck(LINE, h)
    expect(check.ok).toBe(true)
    const colton = h[5]!
    const he = h[6]!
    expect(check.keep).toEqual([[h[0]!.start - 0.1, colton.end + 0.15], [he.start - 0.1, h[h.length - 1]!.end + 0.15]])
  })

  test('words Whisper invents on a noise after the line ("Thanks for watching!") are not kept', () => {
    const h = heard('That was enough to convince Colton. He wrapped a pillow around his head. Thanks for watching!')
    const check = wordCheck(LINE, h)
    expect(check.ok).toBe(true)
    expect(check.keep![check.keep!.length - 1]![1]).toBeCloseTo(h[12]!.end + 0.15, 5)
  })

  test('one word misheard is fine; the end cut off or most words missing means reading it again', () => {
    expect(wordCheck(LINE, heard('That was enough to convince Coltan. He wrapped a pillow around his head.')).ok).toBe(true)
    expect(wordCheck(LINE, heard('That was enough to convince Colton. He wrapped a pillow')).ok).toBe(false)
    expect(wordCheck(LINE, heard('Thanks for watching!')).ok).toBe(false)
    expect(wordCheck(LINE, []).ok).toBe(false)
  })

  test('the last word misheard ("hissed" as "hiss", seen in 5 of tab 17\'s 80 paragraphs) still ends the take there', () => {
    const misheard = heard('That was enough to convince Colton. He wrapped a pillow around his bed.')
    const check = wordCheck(LINE, misheard)
    expect(check.ok).toBe(true)
    expect(check.keep![check.keep!.length - 1]![1]).toBeCloseTo(misheard[12]!.end + 0.15, 5)
    const thenInvented = heard('That was enough to convince Colton. He wrapped a pillow around his bed. Thanks for watching!')
    expect(wordCheck(LINE, thenInvented).keep![1]![1]).toBeCloseTo(thenInvented[12]!.end + 0.15, 5)
    expect(wordCheck('and you got caught', heard('And you got chords.')).ok).toBe(true) // 3 of 4 matched, the last misheard
  })

  test('a missed word right after a sentence end keeps that gap (it may be spoken there)', () => {
    const h = heard('That was enough to convince Colton. wrapped a pillow around his head.')
    const check = wordCheck(LINE, h)
    expect(check.ok).toBe(true)
    expect(check.keep!.length).toBe(1)
  })

  test('a missed first word keeps the start; a short line is never read again for a mishearing', () => {
    const h = heard('was enough to convince Colton. He wrapped a pillow around his head.')
    expect(wordCheck(LINE, h).keep![0]![0]).toBe(0)
    expect(wordCheck('“Yeah.”', heard('Yay.')).ok).toBe(true)
    expect(wordCheck('“Yeah.”', heard('Yay.')).keep).toBeNull()
  })
})

describe('wordGaps', () => {
  test('each gap between two words heard in a row, with the longest pause it may have by the punctuation in it', () => {
    const h: Heard[] = [
      { word: 'Well,', start: 0, end: 0.3 }, { word: 'I', start: 0.9, end: 1 }, { word: 'think', start: 1.6, end: 1.9 },
      { word: 'so.', start: 2, end: 2.3 }, { word: 'Go', start: 3.5, end: 3.7 },
    ]
    expect(wordGaps('Well, I think so. Go!', h)).toEqual([
      { from: 0.3, to: 0.9, max: 0.35 }, { from: 1, to: 1.6, max: 0.1 }, { from: 1.9, to: 2, max: 0.1 }, { from: 2.3, to: 3.5, max: 0.7 },
    ])
  })

  test('at a natural break (marked |) her own pause stays, up to a sentence pause', () => {
    const h: Heard[] = [{ word: 'the', start: 0, end: 0.2 }, { word: 'couch', start: 0.25, end: 0.6 }, { word: 'trying', start: 0.9, end: 1.2 }]
    expect(wordGaps('the couch| trying', h).map(g => g.max)).toEqual([0.1, 0.7])
  })

  test('a word Whisper missed: the gap may be as long as any punctuation it could stand for', () => {
    const h: Heard[] = [{ word: 'Well', start: 0, end: 0.3 }, { word: 'think', start: 1.6, end: 1.9 }]
    expect(wordGaps('Well, I think.', h)).toEqual([{ from: 0.3, to: 1.6, max: 0.35 }])
    const misheard: Heard[] = [{ word: 'Go', start: 0, end: 0.3 }, { word: 'hum', start: 0.4, end: 0.6 }, { word: 'now', start: 0.7, end: 1 }]
    expect(wordGaps('Go home now', misheard)).toEqual([{ from: 0.3, to: 0.4, max: 0.1 }, { from: 0.6, to: 0.7, max: 0.1 }])
  })
})

describe('list commas and ellipses', () => {
  /** Whisper hearing every word of `text` in a row, 0.3 s each with 0.5 s between */
  const heardAll = (text: string): Heard[] =>
    [...text.matchAll(/[\p{L}\p{N}’']+/gu)].map((m, i) => ({ word: m[0], start: i * 0.8, end: i * 0.8 + 0.3 }))
  const limits = (text: string): number[] => wordGaps(text, heardAll(text)).map(g => g.max)

  test('commas in a list get a quick beat; a comma between clauses does not', () => {
    // oranges, pears, and plums: both list commas short
    expect(limits('She bought oranges, pears, and plums.')).toEqual([0.1, 0.1, 0.2, 0.2, 0.1])
    // one comma before "and he left" is a clause, not a list
    expect(limits('She stopped, and he left.')).toEqual([0.1, 0.35, 0.1, 0.1])
  })

  test('an ellipsis weighs as a comma', () => {
    expect(limits('I don’t… know.')).toEqual([0.1, 0.35])
    expect(limits('Wait...what?')).toEqual([0.35])
  })
})
