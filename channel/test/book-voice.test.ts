import { describe, expect, test } from 'bun:test'
import { blastFrames, fadeEdges, keepOnly, tightenGaps, snapKeep, tightEdges, chatterboxBody, chatterboxConfig, cleanTake, edgeHiss, hasTail, hissFrames, humFrames, isWav, quietPauses, levelStyle, longestHiss, longestRun, Pace, takeFault, trimEdgeHiss, voiceServerDown, wavSeconds, qwenSaid } from '../lib/book-voice.ts'

const URL_ON_PC = 'http://192.168.1.85:4123/v1/audio/speech'

describe('chatterboxConfig', () => {
  test('off without BOOK_TTS_URL', () => {
    expect(chatterboxConfig({})).toBeNull()
  })

  test('off with an unsafe address', () => {
    expect(chatterboxConfig({ BOOK_TTS_URL: 'file:///etc/passwd' })).toBeNull()
    expect(chatterboxConfig({ BOOK_TTS_URL: 'http://user:pw@pc:4123/v1/audio/speech' })).toBeNull()
  })

  test('defaults: no voice name, lively but steady reading', () => {
    expect(chatterboxConfig({ BOOK_TTS_URL: URL_ON_PC })).toEqual({ url: URL_ON_PC, exaggeration: 0.6, cfgWeight: 0.4 })
  })

  test('takes a voice name and expression settings in range', () => {
    expect(chatterboxConfig({ BOOK_TTS_URL: URL_ON_PC, BOOK_TTS_VOICE: 'lyra', BOOK_EXPRESSION: '0.8', BOOK_PACE: '0.3' }))
      .toEqual({ url: URL_ON_PC, voice: 'lyra', exaggeration: 0.8, cfgWeight: 0.3 })
  })

  test('ignores values out of range or malformed', () => {
    expect(chatterboxConfig({ BOOK_TTS_URL: URL_ON_PC, BOOK_TTS_VOICE: 'a/b', BOOK_EXPRESSION: '5', BOOK_PACE: '-1' }))
      .toEqual({ url: URL_ON_PC, exaggeration: 0.6, cfgWeight: 0.4 })
  })
})

describe('chatterboxBody', () => {
  test('sends text, voice and expression, at Chatterbox\'s usual temperature 0.8 (0.6 read monotone)', () => {
    const body = JSON.parse(chatterboxBody('Whoa! Look at that.', { url: URL_ON_PC, voice: 'lyra', exaggeration: 0.7, cfgWeight: 0.3 }))
    expect(body).toEqual({ input: 'Whoa! Look at that.', voice: 'lyra', exaggeration: 0.7, cfg_weight: 0.3, temperature: 0.8 })
  })

  test('leaves the voice out when none is named (the server default sample reads)', () => {
    const body = JSON.parse(chatterboxBody('Hello.', { url: URL_ON_PC, exaggeration: 0.6, cfgWeight: 0.4 }))
    expect(body.voice).toBeUndefined()
  })

  test('cuts text to Chatterbox limit of 3000 characters', () => {
    const body = JSON.parse(chatterboxBody('a'.repeat(4000), { url: URL_ON_PC, exaggeration: 0.6, cfgWeight: 0.4 }))
    expect(body.input).toHaveLength(3000)
  })
})

describe('isWav', () => {
  test('recognises a RIFF/WAVE header', () => {
    expect(isWav(Buffer.from('RIFF\0\0\0\0WAVEfmt '))).toBe(true)
  })

  test('mp3 and short data are not WAV', () => {
    expect(isWav(Buffer.from('ID3\x04\0\0\0\0\0\0\0\0'))).toBe(false)
    expect(isWav(Buffer.from('RIFF'))).toBe(false)
  })
})

describe('voiceServerDown', () => {
  test('connection errors mean the PC is off or unreachable', () => {
    expect(voiceServerDown('Unable to connect. Is the computer able to access the url?')).toBe(true)
    expect(voiceServerDown('connect ECONNREFUSED 192.168.1.85:4123')).toBe(true)
    expect(voiceServerDown('The operation timed out.')).toBe(true)
  })

  test('other errors are not', () => {
    expect(voiceServerDown('HTTP 422')).toBe(false)
  })
})

describe('levelStyle', () => {
  const base = { url: URL_ON_PC, voice: 'lyra', exaggeration: 0.6, cfgWeight: 0.4 }
  test('narration and ordinary talk keep the configured settings', () => {
    expect(levelStyle(base, 1)).toEqual(base)
  })
  test('quiet lines are calmer, shouted lines livelier, the voice stays', () => {
    expect(levelStyle(base, 0)).toEqual({ ...base, exaggeration: 0.4, cfgWeight: 0.5 })
    expect(levelStyle(base, 2)).toEqual({ ...base, exaggeration: 0.8, cfgWeight: 0.4 })
    expect(levelStyle(base, 3)).toEqual({ ...base, exaggeration: 1.0, cfgWeight: 0.35 })
  })
})

describe('Chatterbox takes that run on past the text', () => {
  /** A 24 kHz 16-bit mono WAV of `seconds` (byte rate 48000) */
  const wav = (seconds: number): Buffer => {
    const data = Math.round(seconds * 48000)
    const head = Buffer.alloc(44)
    head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(36 + data, 4); head.write('WAVE', 8, 'latin1')
    head.write('fmt ', 12, 'latin1'); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22)
    head.writeUInt32LE(24000, 24); head.writeUInt32LE(48000, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34)
    head.write('data', 36, 'latin1'); head.writeUInt32LE(data, 40)
    return Buffer.concat([head, Buffer.alloc(data)])
  }
  const LINE = '“What, trying to rob a bunch of troll gangsters?”'

  test('a WAV knows its length; other audio does not', () => {
    expect(wavSeconds(wav(3.5))).toBeCloseTo(3.5, 3)
    expect(wavSeconds(Buffer.from('ID3 mp3 bytes'))).toBeNull()
  })

  test('a line of 49 characters has a tail past about 6.1 seconds', () => {
    expect(LINE.length).toBe(49)
    expect(hasTail(LINE, 3.5)).toBe(false)
    expect(hasTail(LINE, 8)).toBe(true)
  })

  test('a take with a tail is asked again; a clean one is kept', async () => {
    const takes = [wav(9), wav(3.4)]
    const calls = { n: 0 }
    const got = await cleanTake(async () => takes[calls.n++] ?? null, LINE, 3)
    expect(calls.n).toBe(2)
    expect(wavSeconds(got!)).toBeCloseTo(3.4, 3)
  })

  test('when every take has a tail the shortest is kept; a failed voice gives null', async () => {
    const takes = [wav(9), wav(7), wav(10)]
    const calls = { n: 0 }
    const got = await cleanTake(async () => takes[calls.n++] ?? null, LINE, 3)
    expect(calls.n).toBe(3)
    expect(wavSeconds(got!)).toBeCloseTo(7, 3)
    expect(await cleanTake(async () => null, LINE, 3)).toBeNull()
  })
})

describe('hiss in a take', () => {
  const RATE = 24000
  /**
   * 16-bit mono WAV from parts: "voice" = syllables of a 200 Hz tone (0.15 s on, 0.1 s off, as words rise and fall),
   * "hum" = the tone swelling and fading smoothly, "hiss" = noise flipping sign almost every sample, "quiet" = silence
   */
  const take = (...parts: Array<[ 'voice' | 'hum' | 'hiss' | 'quiet' | 'blast' | 'whisper' | 'blip', number ]>): Buffer => {
    const samples = parts.flatMap(([kind, seconds]) => Array.from({ length: Math.round(seconds * RATE) }, (_, i) => {
      const tone = Math.sin(2 * Math.PI * 200 * i / RATE)
      if (kind === 'voice') return (i / RATE) % 0.25 < 0.2 ? Math.round(8000 * tone) : 0 // syllables with 0.05 s between them
      if (kind === 'blip') return Math.round(600 * tone) // about 22 dB under the voice, as the bits left at 0:30 of tab 17
      if (kind === 'whisper') return (i % 3 === 0 ? 60 : -60) * (i % 7 === 0 ? 0.5 : 1) // about −55 dBFS, as heard at 2:10 of Ch. 14
      if (kind === 'blast') return Math.round(30000 * Math.sin(2 * Math.PI * 90 * i / RATE))
      if (kind === 'hum') return Math.round(3000 * Math.sin(Math.PI * i / (seconds * RATE)) * tone + 300 * tone)
      return kind === 'hiss' ? (i % 3 === 0 ? 1500 : -1500) * (i % 7 === 0 ? 0.5 : 1) : 0
    }))
    const data = Buffer.alloc(samples.length * 2)
    samples.forEach((v, i) => data.writeInt16LE(Math.round(v), i * 2))
    const head = Buffer.alloc(44)
    head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(36 + data.length, 4); head.write('WAVE', 8, 'latin1')
    head.write('fmt ', 12, 'latin1'); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22)
    head.writeUInt32LE(RATE, 24); head.writeUInt32LE(RATE * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34)
    head.write('data', 36, 'latin1'); head.writeUInt32LE(data.length, 40)
    return Buffer.concat([head, data])
  }
  const LINE = '“What, trying to rob a bunch of troll gangsters?”'

  test('words are no hum; a moan swelling and fading after the line is', () => {
    expect(longestRun(humFrames(take(['voice', 3])))).toBeLessThan(0.8)
    expect(longestRun(humFrames(take(['voice', 1.25], ['hum', 2])))).toBeGreaterThan(1.5)
    expect(takeFault('“He likes me better.”', take(['voice', 1.25], ['hum', 2]))).toBeGreaterThan(1.5)
  })

  test('a burst far louder than the voice is a blast; the voice alone is not', () => {
    expect(longestRun(blastFrames(take(['voice', 3])))).toBe(0)
    expect(longestRun(blastFrames(take(['voice', 2], ['blast', 0.4])))).toBeCloseTo(0.4, 1)
    expect(takeFault('“What, trying to rob a bunch of troll gangsters?”', take(['voice', 2], ['blast', 0.4]))).toBeGreaterThan(0.3)
  })

  test('only hiss at the edges counts: faint noise in a pause inside a sentence is room tone', () => {
    expect(edgeHiss(hissFrames(take(['voice', 2], ['hiss', 1], ['voice', 2])))).toBe(0)
    expect(edgeHiss(hissFrames(take(['voice', 2], ['hiss', 1])))).toBeCloseTo(1, 1)
    expect(edgeHiss(hissFrames(take(['hiss', 1], ['voice', 2])))).toBeCloseTo(1, 1)
  })

  test('a voice and silence are not hiss; a second of noise is', () => {
    expect(longestHiss(hissFrames(take(['voice', 2], ['quiet', 0.5])))).toBe(0)
    expect(longestHiss(hissFrames(take(['voice', 1], ['hiss', 1], ['voice', 1])))).toBeCloseTo(1, 1)
  })

  test('an "s"-long hiss is no fault; a long hiss before the line is', () => {
    expect(takeFault(LINE, take(['voice', 3], ['hiss', 0.2], ['voice', 0.5]))).toBe(0)
    expect(takeFault(LINE, take(['hiss', 1.5], ['voice', 3.5]))).toBeCloseTo(1.5, 1)
  })

  test('a hissing take is voiced again', async () => {
    const takes = [take(['hiss', 1.5], ['voice', 3.5]), take(['voice', 3.5])]
    const calls = { n: 0 }
    const got = await cleanTake(async () => takes[calls.n++] ?? null, LINE, 3)
    expect(calls.n).toBe(2)
    expect(takeFault(LINE, got!)).toBe(0)
  })

  test('when every take hisses, the hiss is cut off the edges of the best one', async () => {
    const hissing = take(['hiss', 1.5], ['voice', 3], ['hiss', 0.6])
    const got = await cleanTake(async () => hissing, LINE, 3)
    expect(wavSeconds(got!)).toBeCloseTo(3, 1)
    expect(longestHiss(hissFrames(got!))).toBe(0)
    expect(got!.readUInt32LE(40)).toBe(got!.length - 44)
    expect(got!.readUInt32LE(4)).toBe(got!.length - 8)
  })

  test('a whisper in a pause is silenced; the words around it stay as they were', () => {
    const before = take(['voice', 1], ['whisper', 1], ['voice', 1])
    const after = quietPauses(before)
    expect(after.length).toBe(before.length)
    const at = (b: Buffer, s: number): number => b.readInt16LE(44 + Math.round(s * RATE) * 2)
    expect([1.05, 1.3, 1.5, 1.7, 1.95].map(s => at(after, s))).toEqual([0, 0, 0, 0, 0])
    expect(after.subarray(44, 44 + RATE * 2).equals(before.subarray(44, 44 + RATE * 2))).toBe(true)
    expect(after.subarray(44 + RATE * 4 + 2000).equals(before.subarray(44 + RATE * 4 + 2000))).toBe(true)
  })

  test('a faint blip alone in a pause is silenced with it; a short word at full voice stays', () => {
    const loudness = (b: Buffer, from: number, to: number): number => Array.from({ length: Math.round((to - from) * RATE) },
      (_, k) => Math.abs(b.readInt16LE(44 + (Math.round(from * RATE) + k) * 2))).reduce((a, v) => a + v, 0)
    const before = take(['voice', 1], ['whisper', 0.5], ['blip', 0.1], ['whisper', 0.5], ['voice', 1])
    expect(loudness(before, 1.5, 1.6)).toBeGreaterThan(0)
    expect(loudness(quietPauses(before), 1.5, 1.6)).toBe(0)
    const word = take(['voice', 1], ['quiet', 0.5], ['voice', 0.15], ['quiet', 0.5], ['voice', 1])
    expect(quietPauses(word).equals(word)).toBe(true)
  })

  test('a short quiet gap between words is left alone', () => {
    const gap = take(['voice', 1], ['whisper', 0.05], ['voice', 1]) // with the syllables' own 0.1 s gap: 0.15 s
    expect(quietPauses(gap).equals(gap)).toBe(true)
  })

  const level = (audio: Buffer, from: number, to: number): number => {
    const at = (s: number): number => 44 + Math.round(s * RATE) * 2
    const n = (at(to) - at(from)) / 2
    return Array.from({ length: n }, (_, k) => Math.abs(audio.readInt16LE(at(from) + k * 2))).reduce((a, b) => a + b, 0) / n
  }

  test('only the stretches to keep are left: the take is cut to them, the gaps between go silent', () => {
    const got = keepOnly(take(['whisper', 0.5], ['voice', 1], ['blip', 0.5], ['voice', 1], ['whisper', 1]), [[0.4, 1.5], [2, 3.1]])
    expect(wavSeconds(got)).toBeCloseTo(2.7, 2)
    expect(level(got, 0.2, 1)).toBeGreaterThan(1000) // first second of words, from 0.6 s in the take
    expect(level(got, 1.15, 1.55)).toBe(0) // the blip between the sentences
    expect(level(got, 1.65, 2.55)).toBeGreaterThan(1000)
  })

  test('Whisper\'s edges are moved to where her voice really starts and fades (heard cut short in From Blood and Ash)', () => {
    // voice from 0.5 s, its last syllable ending at 2.4 s; Whisper says the words run from 0.8 to 2.1 s
    const audio = take(['quiet', 0.5], ['voice', 2], ['quiet', 1])
    const [[from, to]] = snapKeep(audio, [[0.7, 2.25]])
    expect(from).toBeLessThanOrEqual(0.5)
    expect(from).toBeGreaterThan(0.35)
    expect(to).toBeGreaterThanOrEqual(2.4)
    expect(to).toBeLessThan(2.55)
  })

  test('where a sentence runs on into the next piece, the silence at that edge shrinks to a breath (heard as odd pauses mid-sentence)', () => {
    const audio = take(['quiet', 0.4], ['voice', 1], ['quiet', 0.35])
    // the last syllable ends 0.95 s into the voice; up to a frame and a half of silence is kept at a tightened edge
    const both = tightEdges(audio, true, true)
    expect(wavSeconds(both)!).toBeGreaterThan(0.95)
    expect(wavSeconds(both)!).toBeLessThan(0.95 + 2 * 0.1)
    expect(level(both, 0.1, 0.8)).toBeGreaterThan(1000)
    const end = wavSeconds(tightEdges(audio, false, true))!
    expect(end).toBeGreaterThan(1.35)
    expect(end).toBeLessThan(1.45 + 0.01)
    expect(tightEdges(audio, false, false)).toBe(audio)
    expect(tightEdges(take(['quiet', 1]), true, true)).toEqual(take(['quiet', 1])) // nothing to say: left as it is
  })

  test('a pause longer than its punctuation allows is shortened in its middle; words are never cut (heard as odd spacing)', () => {
    const audio = take(['voice', 1], ['quiet', 0.6], ['voice', 1])
    const tight = tightenGaps(audio, [{ from: 1, to: 1.6, max: 0.12 }])
    // the first word trails into 0.05 s of quiet, so the pause is 0.65 s: cut to 0.12 s, the take is 2.07 s
    expect(wavSeconds(tight)!).toBeGreaterThan(2.05)
    expect(wavSeconds(tight)!).toBeLessThan(2.09)
    expect(level(tight, 1.1, 1.9)).toBeGreaterThan(1000) // the second word follows soon after
    const comma = tightenGaps(audio, [{ from: 1, to: 1.6, max: 0.35 }])
    expect(wavSeconds(comma)!).toBeGreaterThan(2.28)
    expect(wavSeconds(comma)!).toBeLessThan(2.32)
    expect(tightenGaps(audio, [{ from: 1, to: 1.6, max: 0.7 }])).toBe(audio)
    // Whisper's times off: the "gap" is really voice, so nothing is taken out
    expect(tightenGaps(take(['voice', 3]), [{ from: 1, to: 1.6, max: 0.12 }])).toEqual(take(['voice', 3]))
  })

  test('a pause Whisper put inside a word is found all the same (Whisper stretches the word before over the pause)', () => {
    const audio = take(['voice', 1], ['quiet', 0.6], ['voice', 1])
    // Whisper: the first word runs to 1.65, the second starts there – no gap where the pause is
    const glued = tightenGaps(audio, [{ from: 1.65, to: 1.65, max: 0.1 }])
    // the first word trails into 0.05 s of quiet, so the pause is 0.65 s: cut to 0.1 s, the take is 2.05 s
    expect(wavSeconds(glued)!).toBeGreaterThan(2.03)
    expect(wavSeconds(glued)!).toBeLessThan(2.07)
    // the boundary next to the pause is a comma: it may stay 0.35 s
    const comma = wavSeconds(tightenGaps(audio, [{ from: 0.4, to: 0.4, max: 0.1 }, { from: 1.65, to: 1.65, max: 0.35 }]))!
    expect(comma).toBeGreaterThan(2.28)
    expect(comma).toBeLessThan(2.32)
    // no boundary near: the nearest one on each side decides
    const far = wavSeconds(tightenGaps(audio, [{ from: 0.2, to: 0.2, max: 0.1 }, { from: 2.5, to: 2.5, max: 0.7 }]))!
    expect(far).toBeCloseTo(2.6, 2) // 0.7 s is allowed: nothing cut
  })

  test('the boundary nearest a pause decides it: a break a moment later does not let a word gap stay long', () => {
    const audio = take(['voice', 1], ['quiet', 0.3], ['voice', 1])
    // the pause is 0.95–1.3 s; Whisper puts a word gap at its end and a break 0.15 s after: cut to 0.1 s, 2.05 s in all
    const near = wavSeconds(tightenGaps(audio, [{ from: 1.3, to: 1.3, max: 0.1 }, { from: 1.45, to: 1.45, max: 0.7 }]))!
    expect(near).toBeGreaterThan(2.03)
    expect(near).toBeLessThan(2.07)
  })

  test('quiet at the very start or end of a take is not a pause between words', () => {
    const audio = take(['quiet', 0.5], ['voice', 1], ['quiet', 0.5])
    expect(tightenGaps(audio, [{ from: 0.5, to: 0.5, max: 0.1 }])).toBe(audio)
  })

  test('a noise after a real pause stays outside; a voice going on and on is cut off at half a second', () => {
    const noisy = take(['voice', 2], ['quiet', 0.3], ['blip', 0.5], ['quiet', 0.5])
    expect(snapKeep(noisy, [[0, 2.15]])[0]![1]).toBeLessThan(2.25)
    const long = take(['voice', 4])
    expect(snapKeep(long, [[0, 2]])[0]![1]).toBeCloseTo(2.5, 1)
  })

  test('the gap between two sentences still goes silent', () => {
    const audio = take(['voice', 1], ['quiet', 0.6], ['voice', 1])
    const got = snapKeep(audio, [[0, 0.9], [1.75, 2.6]])
    expect(got).toHaveLength(2)
    expect(got[0]![1]).toBeLessThan(1.15)
    expect(got[1]![0]).toBeGreaterThan(1.45)
  })

  test('nothing to keep, or no WAV, leaves the take alone', () => {
    const clean = take(['voice', 2])
    expect(keepOnly(clean, [])).toBe(clean)
    expect(keepOnly(Buffer.from('ID3 mp3'), [[0, 1]]).toString()).toBe('ID3 mp3')
  })

  const SAID = 'That was enough to convince Colton. He wrapped a pillow around his head.'
  /** What Whisper would hear: the line's words over 0–2.2 s and 2.6–4.4 s of the take */
  const heardAll = SAID.replace(/[.]/g, '').split(' ').map((word, i) =>
    ({ word, start: i < 6 ? i * 0.36 : 2.6 + (i - 6) * 0.25, end: i < 6 ? i * 0.36 + 0.3 : 2.6 + (i - 6) * 0.25 + 0.2 }))

  test('with an ear, a take is cut to Lyra\'s words: no noise before, between sentences or after', async () => {
    const noisy = take(['voice', 2.2], ['blip', 0.4], ['voice', 1.8], ['blip', 0.6])
    const got = await cleanTake(async () => noisy, SAID, 3, new Pace(), async () => heardAll)
    const seconds = wavSeconds(got!)!
    expect(seconds).toBeGreaterThanOrEqual(4.4) // the voice runs to 4.4 s ("head" ends at 4.3 s for Whisper)…
    expect(seconds).toBeLessThan(4.55) // …and the faint noise straight after it is not followed
    expect(level(got!, 2.4, 2.45)).toBe(0)
  })

  test('a take with words missing is read again', async () => {
    const takes = [take(['voice', 2]), take(['voice', 4.4])]
    const heard = [heardAll.slice(0, 6), heardAll]
    const calls = { n: 0, ear: 0 }
    const got = await cleanTake(async () => takes[calls.n++] ?? null, SAID, 3, new Pace(), async () => heard[calls.ear++] ?? [])
    expect(calls.n).toBe(2)
    expect(wavSeconds(got!)).toBeCloseTo(4.4, 2) // the second take, cut no later than its own end
  })

  test('velvet keeps a sentence pause Lyra\'s limit would cut, and loses an overlong one', async () => {
    const withPause = async (seconds: number, own: boolean): Promise<number> => {
      const audio = take(['voice', 2.2], ['quiet', seconds], ['voice', 1.8])
      const heardHere = heardAll.map((w, i) => (i < 6 ? w : { ...w, start: w.start + seconds - 0.4, end: w.end + seconds - 0.4 }))
      return wavSeconds((await cleanTake(async () => audio, SAID, 3, new Pace(), async () => heardHere, own))!)! - wavSeconds(audio)!
    }
    expect(await withPause(0.85, true)).toBeCloseTo(0, 1)      // 0.85 s: hers stays…
    expect(await withPause(0.85, false)).toBeLessThan(-0.1)    // …Lyra's is cut to 0.7
    expect(await withPause(2, true)).toBeLessThan(-0.6)        // 2 s: far too long, cut to about 1.2
  })

  test('when the ear fails the take is judged by its sound alone, as before', async () => {
    const clean = take(['voice', 4.4])
    expect(await cleanTake(async () => clean, SAID, 3, new Pace(), async () => null)).toBe(clean)
  })

  test('a take that is all voice is left as it is', () => {
    const clean = take(['voice', 2])
    expect(trimEdgeHiss(clean)).toBe(clean)
  })
})

describe('Lyra\'s pace', () => {
  test('until 20 clean takes are in, a slow 10 characters a second plus 1.2 s is allowed', () => {
    expect(new Pace().limit('x'.repeat(20))).toBeCloseTo(3.2, 5)
  })

  test('then a take may be half again her usual pace plus 0.6 s', () => {
    const pace = new Pace()
    Array.from({ length: 20 }, () => pace.record('x'.repeat(60), 4)) // 15 characters a second
    // "He likes me better" (20 chars): 1.33 s usual → 2.6 s allowed; the take with the moan was 3.3 s
    expect(pace.limit('x'.repeat(20))).toBeCloseTo(20 / 15 * 1.5 + 0.6, 5)
    expect(hasTail('x'.repeat(20), 3.3, pace)).toBe(true)
    expect(hasTail('x'.repeat(20), 2.0, pace)).toBe(false)
  })
})

describe('fadeEdges (a character\'s piece)', () => {
  /** 24 kHz 16-bit mono WAV, every sample at 10000 */
  const loud = (seconds: number): Buffer => {
    const n = Math.round(seconds * 24000)
    const data = Buffer.alloc(n * 2)
    Array.from({ length: n }).forEach((_, i) => data.writeInt16LE(10000, i * 2))
    const head = Buffer.alloc(44)
    head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(36 + data.length, 4); head.write('WAVE', 8, 'latin1')
    head.write('fmt ', 12, 'latin1'); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22)
    head.writeUInt32LE(24000, 24); head.writeUInt32LE(48000, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34)
    head.write('data', 36, 'latin1'); head.writeUInt32LE(data.length, 40)
    return Buffer.concat([head, data])
  }
  const at = (wav: Buffer, seconds: number): number => wav.readInt16LE(44 + Math.round(seconds * 24000) * 2)

  test('starts and ends at silence (no click), the middle untouched', () => {
    const faded = fadeEdges(loud(1))
    expect(at(faded, 0)).toBe(0)
    expect(Math.abs(at(faded, 0.005))).toBeLessThan(6000)
    expect(at(faded, 0.5)).toBe(10000)
    expect(faded.readInt16LE(faded.length - 2)).toBe(0)
    expect(Math.abs(at(faded, 1 - 0.01))).toBeLessThan(6000)
    expect(faded.length).toBe(loud(1).length)
  })

  test('other audio is left as it is', () => {
    const mp3 = Buffer.from('ID3 mp3 bytes')
    expect(fadeEdges(mp3)).toBe(mp3)
  })
})

describe('words the Qwen reader says wrong', () => {
  test('Agatha and both meanings of close are respelled', () => {
    expect(qwenSaid("Agatha smiled at agatha's cat.")).toBe("Aggatha smiled at aggatha's cat.")
    expect(qwenSaid('Close the door, then she would close it again.')).toBe('Cloze the door, then she would cloze it again.')
    expect(qwenSaid('He tried to close the gap.')).toBe('He tried to cloze the gap.')
    expect(qwenSaid('So close to him, close enough, close by. CLOSE!')).toBe('So clohss to him, clohss enough, clohss by. CLOHSS!')
    expect(qwenSaid('He closed the closet.')).toBe('He closed the closet.')
  })
})

describe('cuts through a breath', () => {
  test('her voice trailing off into a shortened pause is kept, not cut short', () => {
    const rate = 24000
    const data = Buffer.alloc(rate * 3 * 2)
    for (let i = 0; i < rate * 3; i++) {
      const t = i / rate
      // voice to 0.75 s, then a soft tail fading out over 0.6 s (below "faint"), silence, voice again from 2.25 s
      const amp = t < 0.75 || t > 2.25 ? 8000 : t < 1.35 ? 400 * (1 - (t - 0.75) / 0.6) : 0
      data.writeInt16LE(Math.round(amp * Math.sin(2 * Math.PI * 220 * t)), i * 2)
    }
    const head = Buffer.alloc(44)
    head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVE', 8); head.write('fmt ', 12)
    head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(rate, 24)
    head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(data.length, 40)
    const out = tightenGaps(Buffer.concat([head, data]), [{ from: 0.75, to: 2.25, max: 0.6 }])
    // 0.35 s into the tail she is still heard fading (cutting halfway into the kept 0.6 s silenced her here)
    const rms = (buf: Buffer, from: number, to: number): number => {
      const values = Array.from({ length: Math.round((to - from) * rate) }, (_, i) => buf.readInt16LE(44 + (Math.round(from * rate) + i) * 2))
      return Math.sqrt(values.reduce((sum, v) => sum + v * v, 0) / values.length)
    }
    const original = Buffer.concat([head, data])
    expect(rms(out, 0.8, 0.95)).toBeCloseTo(rms(original, 0.8, 0.95), 0)
    expect(rms(out, 1.08, 1.12)).toBeGreaterThan(0.3 * rms(original, 1.08, 1.12))
  })

  test('a shortened pause dips to silence at its cut instead of jumping', () => {
    const rate = 24000
    const seconds = 3
    const data = Buffer.alloc(rate * seconds * 2)
    for (let i = 0; i < rate * seconds; i++) {
      const t = i / rate
      // voice, a 1.5 s breathy pause (faint noise-like tone), voice
      const amp = t < 0.75 || t > 2.25 ? 8000 : 60
      data.writeInt16LE(Math.round(amp * Math.sin(2 * Math.PI * (t < 0.75 || t > 2.25 ? 220 : 3000) * t)), i * 2)
    }
    const head = Buffer.alloc(44)
    head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVE', 8); head.write('fmt ', 12)
    head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(rate, 24)
    head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(data.length, 40)
    const wav = Buffer.concat([head, data])
    const out = tightenGaps(wav, [{ from: 0.75, to: 2.25, max: 0.3 }])
    expect(wavSeconds(out)!).toBeLessThan(2)
    // the largest step between two samples anywhere in the quiet stretch stays small (no jump at the cut)
    const samples = (out.length - 44) / 2
    const steps = Array.from({ length: samples - 1 }, (_, i) => Math.abs(out.readInt16LE(44 + (i + 1) * 2) - out.readInt16LE(44 + i * 2)))
    const quietSteps = steps.slice(Math.round(0.8 * rate), Math.round(1.0 * rate))
    expect(Math.max(...quietSteps)).toBeLessThan(60)
  })
})
