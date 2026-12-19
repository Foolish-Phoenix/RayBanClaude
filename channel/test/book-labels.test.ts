import { describe, expect, test } from 'bun:test'
import {
  labelPrompt, markChapter, parseLabels, promptText, runLabelPass, runsOn, voicePieces, type Labels,
} from '../lib/book-labels.ts'
import type { Runner } from '../lib/photo-edit-run.ts'

const NONE: Labels = { quotes: {}, words: {} }

describe('markChapter / promptText', () => {
  test('marks spoken lines and words spelled alike, numbered through the chapter', () => {
    const text = '“Whoa!” said Colton. A tear fell.\n\nShe read it. "Run!"'
    expect(promptText(markChapter(text))).toBe(
      '[Q1]“Whoa!”[/Q1] said Colton. A [H1]tear[/H1] fell.\n\nShe [H2]read[/H2] it. [Q2]"Run!"[/Q2]')
  })

  test('an unclosed quote runs to the end of its paragraph', () => {
    expect(promptText(markChapter('She said, “And then'))).toBe('She said, [Q1]“And then[/Q1]')
  })

  test('words inside a quote are marked too; parts of words are not', () => {
    expect(promptText(markChapter('“Lead the way,” said the reader, tearful.'))).toBe('[Q1]“[H1]Lead[/H1] the way,”[/Q1] said the reader, tearful.')
  })
})

describe('voicePieces', () => {
  test('without labels a paragraph is one piece at the narration level, as before', () => {
    const pieces = voicePieces(markChapter('“Whoa!” said Colton.\n\nThe end.'), NONE, 600)
    expect(pieces).toEqual([
      { text: '“Whoa!” said Colton.', level: 1, pause: true, beat: false },
      { text: 'The end.', level: 1, pause: false, beat: false },
    ])
  })

  test('a rated line is its own piece; pieces of one paragraph have no pause between them', () => {
    const labels: Labels = { quotes: { 1: 3, 2: 1 }, words: {} }
    const pieces = voicePieces(markChapter('“Whoa!” said Colton. “Look.”\n\nNext.'), labels, 600)
    expect(pieces).toEqual([
      { text: '“Whoa!”', level: 3, pause: false, beat: false },
      { text: 'said Colton. “Look.”', level: 1, pause: true, beat: false },
      { text: 'Next.', level: 1, pause: false, beat: false },
    ])
  })

  test('nothing to say alone: "…" between two rated lines joins a neighbour, a bare "—" is never sent', () => {
    const labels: Labels = { quotes: { 1: 3, 2: 0 }, words: {} }
    const pieces = voicePieces(markChapter('“Wait!” … “No.”\n\n—\n\nEnd.'), labels, 600)
    expect(pieces).toEqual([
      { text: '“Wait!”…', level: 3, pause: false, beat: true },
      { text: '“No.”', level: 0, pause: true, beat: false },
      { text: 'End.', level: 1, pause: false, beat: false },
    ])
  })

  test('a quote of only "…" is read with the line after it', () => {
    const labels: Labels = { quotes: { 1: 2 }, words: {} }
    expect(voicePieces(markChapter('“…” she sighed.'), labels, 600)).toEqual([{ text: '“…” she sighed.', level: 1, pause: false, beat: false }])
  })

  test('an ellipsis with more after it is a brief beat; at a paragraph end the paragraph pause is enough', () => {
    const pieces = voicePieces(markChapter('I don’t… know. “Well...” she said.\n\nThe end…\n\nLast.'), NONE, 600)
    expect(pieces).toEqual([
      { text: 'I don’t…', level: 1, pause: false, beat: true },
      { text: 'know. “Well...”', level: 1, pause: false, beat: true },
      { text: 'she said.', level: 1, pause: true, beat: false },
      { text: 'The end…', level: 1, pause: true, beat: false },
      { text: 'Last.', level: 1, pause: false, beat: false },
    ])
  })

  test('"Wait...what" without a space is not a beat', () => {
    expect(voicePieces(markChapter('Wait...what?'), NONE, 600)).toEqual([{ text: 'Wait...what?', level: 1, pause: false, beat: false }])
  })

  test('words spelled alike are respelled by their meaning, keeping a capital', () => {
    const labels: Labels = { quotes: {}, words: { 1: 'B', 2: 'A', 3: 'B' } }
    const pieces = voicePieces(markChapter('Read it. A tear fell. Lead pipes.'), labels, 600)
    expect(pieces[0]?.text).toBe('Red it. A teer fell. Led pipes.')
  })

  test('an unrated word stays as printed', () => {
    expect(voicePieces(markChapter('A tear fell.'), NONE, 600)[0]?.text).toBe('A tear fell.')
  })

  test('long text is still cut to the chunk size', () => {
    const long = Array.from({ length: 30 }, (_, i) => `Sentence number ${i} goes here.`).join(' ')
    const pieces = voicePieces(markChapter(long), NONE, 200)
    expect(pieces.length).toBeGreaterThan(1)
    expect(pieces.every(p => p.text.length <= 200)).toBe(true)
    expect(pieces.at(-1)?.pause).toBe(false)
  })
})

describe('parseLabels', () => {
  test('keeps ratings 0–3 and choices A/B for known ids', () => {
    expect(parseLabels('Here: {"Q":{"1":3,"2":0,"9":2},"H":{"1":"B","2":"C"}}', 2, 1))
      .toEqual({ quotes: { 1: 3, 2: 0 }, words: { 1: 'B' } })
  })

  test('drops out-of-range ratings and junk', () => {
    expect(parseLabels('{"Q":{"1":7,"2":1.5},"H":[]}', 2, 0)).toEqual({ quotes: {}, words: {} })
    expect(parseLabels('no json', 1, 1)).toBeNull()
  })
})

describe('labelPrompt', () => {
  test('explains the scale and lists the meanings of the words that appear', () => {
    const prompt = labelPrompt('A [H1]tear[/H1] fell. [Q1]“Hi”[/Q1]')
    expect(prompt).toContain('0 =')
    expect(prompt).toContain('tear: A =')
    expect(prompt).not.toContain('bass:')
    expect(prompt).toContain('Do NOT rewrite')
  })
})

describe('runLabelPass', () => {
  test('asks Claude (no tools) and merges the answers of every section', async () => {
    const asked: string[] = []
    const run: Runner = async (cmd, _ms, stdin) => {
      asked.push(cmd.join(' '))
      return { ok: true, stdout: stdin?.includes('[Q1]') ? '{"Q":{"1":3},"H":{}}' : '{"Q":{"2":0},"H":{"1":"A"}}' }
    }
    const para = (s: string): string => `${s} ${'Filler words go on here. '.repeat(30)}`
    const text = [para('“Whoa!”'), para('“Hush.” A tear.')].join('\n\n')
    const labels = await runLabelPass(markChapter(text), run, 'haiku', 900)
    expect(asked.length).toBe(2)
    expect(asked[0]).toContain('--model haiku')
    expect(labels).toEqual({ quotes: { 1: 3, 2: 0 }, words: { 1: 'A' } })
  })

  test('null when Claude never gives a usable answer (the chapter is read plainly)', async () => {
    const run: Runner = async () => ({ ok: false, stdout: '' })
    expect(await runLabelPass(markChapter('“Hi.”'), run, 'haiku', 900)).toBeNull()
  })

  test('a chapter with nothing to rate asks nothing', async () => {
    const run: Runner = async () => { throw new Error('should not run') }
    expect(await runLabelPass(markChapter('Plain narration only.'), run, 'haiku', 900)).toEqual(NONE)
  })
})

describe('runsOn', () => {
  test('a piece that stops mid-sentence runs on into the next (a rated quote cut out of its sentence)', () => {
    expect(runsOn('“Chastity restored it,”')).toBe(true)
    expect(runsOn('she said, turning')).toBe(true)
    expect(runsOn('Crystal said.')).toBe(false)
    expect(runsOn('“Look right here!”')).toBe(false)
    expect(runsOn('Is it? ')).toBe(false)
  })
})
