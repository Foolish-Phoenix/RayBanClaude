import { describe, expect, test } from 'bun:test'
import {
  labelPrompt, labelsFile, labelsFromFile, labelsUpToDate, markChapter, parseLabels, promptText, runLabelPass, runsOn, voicePieces, type Labels,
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

describe('speaker, pace and characters (the cast)', () => {
  test('a quote can carry its speaker and pace; new characters come with gender, age and manner', () => {
    const raw = '{"Q":{"1":{"l":2,"s":"Matthew","p":-1},"2":{"l":1,"s":"?","p":0},"3":3},"H":{},'
      + '"C":{"Matthew":{"g":"m","a":"elderly","m":"shy, slow-spoken"},"Anne":{"g":"f","a":"child","m":"chatty"}}}'
    expect(parseLabels(raw, 3, 0)).toEqual({
      quotes: { 1: 2, 2: 1, 3: 3 },
      words: {},
      speakers: { 1: 'Matthew' },
      paces: { 1: -1 },
      characters: {
        Matthew: { gender: 'm', age: 'elderly', manner: 'shy, slow-spoken' },
        Anne: { gender: 'f', age: 'child', manner: 'chatty' },
      },
    })
  })

  test('odd speakers, paces and character details are dropped, not guessed', () => {
    const raw = '{"Q":{"1":{"l":1,"s":"<script>","p":5},"2":{"l":1,"s":"  Mrs. O\'Hara-Smith ","p":2}},'
      + '"C":{"Bob":{"g":"x","a":"ancient","m":"' + 'very '.repeat(30) + '"},"":{"g":"m"}}}'
    expect(parseLabels(raw, 2, 0)).toEqual({
      quotes: { 1: 1, 2: 1 },
      words: {},
      speakers: { 2: "Mrs. O'Hara-Smith" },
      paces: { 2: 2 },
      characters: { Bob: { gender: '?', age: '?', manner: 'very '.repeat(30).trim().slice(0, 60) } },
    })
  })

  test('the prompt asks for speaker and pace and names the characters already known', () => {
    const prompt = labelPrompt('[Q1]“Hi”[/Q1]', ['Matthew', 'Anne'])
    expect(prompt).toContain('speaker')
    expect(prompt).toContain('pace')
    expect(prompt).toContain('Known characters: Matthew, Anne')
    expect(labelPrompt('[Q1]“Hi”[/Q1]')).not.toContain('Known characters')
  })

  test('the pass merges speakers and characters, and later sections know the names found earlier', async () => {
    const prompts: string[] = []
    const run: Runner = async (_cmd, _ms, stdin) => {
      prompts.push(stdin ?? '')
      return {
        ok: true,
        stdout: stdin?.includes('[Q1]')
          ? '{"Q":{"1":{"l":1,"s":"Anne","p":1}},"C":{"Anne":{"g":"f","a":"child","m":"chatty"}}}'
          : '{"Q":{"2":{"l":1,"s":"Anne","p":0}}}',
      }
    }
    const para = (s: string): string => `${s} ${'Filler words go on here. '.repeat(30)}`
    const labels = await runLabelPass(markChapter([para('“Hi!”'), para('“Bye.”')].join('\n\n')), run, 'haiku', 900, ['Matthew'])
    expect(prompts[0]).toContain('Known characters: Matthew')
    expect(prompts[1]).toContain('Known characters: Matthew, Anne')
    expect(labels?.speakers).toEqual({ 1: 'Anne', 2: 'Anne' })
    expect(labels?.paces).toEqual({ 1: 1 })
    expect(labels?.characters).toEqual({ Anne: { gender: 'f', age: 'child', manner: 'chatty' } })
  })

  test('a labels file from before speakers existed is not up to date; a new one is', () => {
    expect(labelsUpToDate('{"quotes":{"1":2},"words":{}}')).toBe(false)
    expect(labelsUpToDate(labelsFile({ quotes: { 1: 2 }, words: {}, speakers: { 1: 'Anne' } }))).toBe(true)
    expect(labelsUpToDate('not json')).toBe(false)
  })

  test('a labels file keeps speakers, paces and characters', () => {
    const labels: Labels = { quotes: { 1: 2 }, words: {}, speakers: { 1: 'Anne' }, paces: { 1: -2 },
      characters: { Anne: { gender: 'f', age: 'child', manner: 'chatty' } } }
    expect(labelsFromFile(labelsFile(labels))).toEqual(labels)
  })
})

describe('voicePieces with a cast', () => {
  const labels: Labels = { quotes: {}, words: {}, speakers: { 1: 'Anne', 2: 'Matthew' }, paces: { 1: 2 } }

  test('a cast character\'s quote is its own piece in their voice, at its pace; others stay with the narration', () => {
    const pieces = voicePieces(markChapter('“Hi!” said Anne. “Hello,” said Matthew.'), labels, 600, { voices: { Anne: 'bank-f12' } })
    expect(pieces).toEqual([
      { text: '“Hi!”', level: 1, voice: 'bank-f12', speed: 1.15, pause: false, beat: false },
      { text: 'said Anne. “Hello,” said Matthew.', level: 1, pause: false, beat: false },
    ])
  })

  test('with a narrator voice, the narration and every uncast quote are read in it', () => {
    const pieces = voicePieces(markChapter('“Hi!” said Anne. “Hello,” said Matthew.'), labels, 600, { voices: { Anne: 'bank-f12' }, narrator: 'bank-m07' })
    expect(pieces).toEqual([
      { text: '“Hi!”', level: 1, voice: 'bank-f12', speed: 1.15, pause: false, beat: false },
      { text: 'said Anne. “Hello,” said Matthew.', level: 1, voice: 'bank-m07', pause: false, beat: false },
    ])
  })

  test('natural breaks are marked in the text the ear checks, never in what the voice reads', () => {
    const plain: Labels = { quotes: {}, words: {} }
    const pieces = voicePieces(markChapter('He sat on the couch trying not to laugh.\n\nAgatha left.'), plain, 600, { voices: {}, names: { Agatha: 'AE1 G AH0 TH AH0' } },
      { 1: ['couch trying'], 2: ['nothing here'] })
    expect(pieces[0]).toMatchObject({ text: 'He sat on the couch| trying not to laugh.', said: 'He sat on the couch trying not to laugh.' })
    expect(pieces[1]).toMatchObject({ text: 'Agatha left.', said: '[AE1 G AH0 TH AH0] left.' })
  })

  test('a quote read by Lyra but at another pace is its own piece too', () => {
    const slow: Labels = { quotes: {}, words: {}, speakers: { 1: 'Bob' }, paces: { 1: -1 } }
    expect(voicePieces(markChapter('“Wait.” Bob sat down.'), slow, 600, { voices: {} })).toEqual([
      { text: '“Wait.”', level: 1, speed: 0.93, pause: false, beat: false },
      { text: 'Bob sat down.', level: 1, pause: false, beat: false },
    ])
  })

  test('two quotes of the same character in a row stay one piece', () => {
    const both: Labels = { quotes: {}, words: {}, speakers: { 1: 'Anne', 2: 'Anne' } }
    expect(voicePieces(markChapter('“Oh!” “It isn’t heavy.”'), both, 600, { voices: { Anne: 'bank-f12' } })).toEqual([
      { text: '“Oh!” “It isn’t heavy.”', level: 1, voice: 'bank-f12', pause: false, beat: false },
    ])
  })

  test('without a cast, speakers and paces change nothing (Chatterbox and Kokoro read as before)', () => {
    expect(voicePieces(markChapter('“Hi!” said Anne.'), labels, 600)).toEqual([
      { text: '“Hi!” said Anne.', level: 1, pause: false, beat: false },
    ])
  })
})

describe('ellipses for the Qwen reader', () => {
  test('without ellipsis beats a trailing-off stays in its piece and no silence follows', () => {
    const pieces = voicePieces(markChapter('I don’t… know. Maybe… later.'), NONE, 600, undefined, undefined, false)
    expect(pieces).toEqual([{ text: 'I don’t… know. Maybe… later.', level: 1, pause: false, beat: false }])
  })
})
