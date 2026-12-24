import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hasVoice, installNarratorClip, LYRA_CLIP, LYRA_OMNI_CLIP, rowAudioUrl, voicesUrl, type NarratorClip } from '../lib/narrator-clip.ts'
import type { Runner } from '../lib/photo-edit-run.ts'

const SPEECH = 'http://192.168.1.85:4123/v1/audio/speech'
const NARRATION = Buffer.from('narration-bytes')
const LINE = Buffer.from('line-bytes')
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex')
const CLIP: NarratorClip = {
  name: 'lyra-a',
  dataset: 'ylacombe/expresso',
  config: 'read',
  split: 'train',
  gapSeconds: 0.3,
  parts: [
    { row: 5043, sha256: sha(NARRATION), from: 0.11, to: 7.09 },
    { row: 3311, sha256: sha(LINE), from: 0.1, to: 2.3 },
  ],
}
const asset = (row: number): string => `https://datasets-server.huggingface.co/cached-assets/ylacombe/expresso/--/x/--/read/train/${row}/audio/audio.wav?Expires=1&Signature=s`
const rowsJson = (row: number): unknown => ({ rows: [{ row_idx: row, row: { audio: [{ src: asset(row), type: 'audio/wav' }] } }] })

interface Seen { urls: string[]; upload?: FormData; commands: (readonly string[])[] }

function fakes(opts: { voices?: unknown; offline?: boolean; bytes?: Record<number, Buffer>; ffmpegOk?: boolean; uploadStatus?: number } = {}) {
  const seen: Seen = { urls: [], commands: [] }
  const bytes = opts.bytes ?? { 5043: NARRATION, 3311: LINE }
  const fetchFn = async (url: string, init?: RequestInit): Promise<Response> => {
    seen.urls.push(url)
    if (url.startsWith('http://192.168.1.85')) {
      if (opts.offline) throw new Error('Unable to connect. Is the computer able to access the url?')
      if (init?.method === 'POST') {
        seen.upload = init.body as FormData
        return new Response('{}', { status: opts.uploadStatus ?? 201 })
      }
      return Response.json(opts.voices ?? { voices: [{ name: 'lyra' }], count: 1 })
    }
    const row = Number(new URL(url).searchParams.get('offset') ?? url.split('/train/')[1]?.split('/')[0])
    if (url.includes('/rows?')) return Response.json(rowsJson(row))
    return new Response(bytes[row] ?? Buffer.alloc(0))
  }
  const run: Runner = async cmd => {
    seen.commands.push(cmd)
    if (opts.ffmpegOk === false) return { ok: false, stdout: '' }
    writeFileSync(cmd[cmd.length - 1]!, 'RIFF-clip')
    return { ok: true, stdout: '' }
  }
  const work = mkdtempSync(join(tmpdir(), 'clip-'))
  return { seen, deps: { fetch: fetchFn, run, work, speechUrl: SPEECH, clip: CLIP } }
}

describe('narrator clip helpers', () => {
  test('the voice library sits next to the speech endpoint', () => {
    expect(voicesUrl(SPEECH)).toBe('http://192.168.1.85:4123/voices')
  })

  test('a voice is found by its name in the library list', () => {
    expect(hasVoice({ voices: [{ name: 'lyra' }, { name: 'lyra-a' }] }, 'lyra-a')).toBe(true)
    expect(hasVoice({ voices: [{ name: 'lyra' }] }, 'lyra-a')).toBe(false)
    expect(hasVoice('junk', 'lyra-a')).toBe(false)
  })

  test("a row's audio link is taken only from Hugging Face's dataset service", () => {
    expect(rowAudioUrl(rowsJson(3311))).toBe(asset(3311))
    expect(rowAudioUrl({ rows: [{ row: { audio: [{ src: 'https://evil.example/a.wav' }] } }] })).toBeNull()
    expect(rowAudioUrl({ rows: [] })).toBeNull()
  })
})

describe('installNarratorClip', () => {
  test('a voice already in the library is left alone', async () => {
    const f = fakes({ voices: { voices: [{ name: 'lyra-a' }] } })
    expect(await installNarratorClip(f.deps)).toBe('present')
    expect(f.seen.urls).toEqual(['http://192.168.1.85:4123/voices'])
  })

  test('a missing voice is fetched, checked, cut and uploaded under its name', async () => {
    const f = fakes()
    expect(await installNarratorClip(f.deps)).toBe('installed')
    expect(f.seen.urls.filter(u => u.includes('/rows?'))).toHaveLength(2)
    expect(f.seen.urls.some(u => u.includes('offset=5043'))).toBe(true)
    const cmd = f.seen.commands[0]!.join(' ')
    expect(cmd).toContain('atrim=0.11:7.09')
    expect(cmd).toContain('atrim=0.1:2.3')
    expect(cmd).toContain('anullsrc')
    expect(cmd).toContain('atrim=0:0.3')
    expect(f.seen.upload?.get('voice_name')).toBe('lyra-a')
    expect(f.seen.upload?.get('language')).toBe('en')
    const file = f.seen.upload?.get('voice_file') as File
    expect(Buffer.from(await file.arrayBuffer()).toString()).toBe('RIFF-clip')
    expect(f.seen.upload?.get('ref_text')).toBeNull()
  })

  test('a clip that says what it says sends its words along (OmniVoice needs them)', async () => {
    const f = fakes()
    const said = { ...f.deps, clip: { ...CLIP, refText: 'Hello there. How are you?' } }
    expect(await installNarratorClip(said)).toBe('installed')
    expect(f.seen.upload?.get('ref_text')).toBe('Hello there. How are you?')
  })

  test("OmniVoice's clip is the narrator clip the user heard: its first two recordings, with their words", () => {
    expect(LYRA_OMNI_CLIP.parts).toEqual(LYRA_CLIP.parts.slice(0, 2))
    expect(LYRA_OMNI_CLIP.gapSeconds).toBe(LYRA_CLIP.gapSeconds)
    expect(LYRA_OMNI_CLIP.refText).toContain('welcome in Japanese?')
    expect(LYRA_OMNI_CLIP.name).not.toBe(LYRA_CLIP.name)
  })

  test('audio that is not the expected recording is never uploaded', async () => {
    const f = fakes({ bytes: { 5043: Buffer.from('something else'), 3311: LINE } })
    expect(await installNarratorClip(f.deps)).toBe('failed')
    expect(f.seen.upload).toBeUndefined()
    expect(f.seen.commands).toHaveLength(0)
  })

  test('the PC being off is told apart from a failure', async () => {
    const f = fakes({ offline: true })
    expect(await installNarratorClip(f.deps)).toBe('offline')
  })

  test('a voice server that is still loading (503) counts as offline and nothing is downloaded', async () => {
    const f = fakes()
    const loading = { ...f.deps, fetch: async (url: string, init?: RequestInit): Promise<Response> => {
      f.seen.urls.push(url)
      return url.endsWith('/voices') ? new Response('{}', { status: 503 }) : f.deps.fetch(url, init)
    } }
    expect(await installNarratorClip(loading)).toBe('offline')
    expect(f.seen.urls).toEqual(['http://192.168.1.85:4123/voices'])
  })

  test('a failed cut or a refused upload fails', async () => {
    expect(await installNarratorClip(fakes({ ffmpegOk: false }).deps)).toBe('failed')
    expect(await installNarratorClip(fakes({ uploadStatus: 500 }).deps)).toBe('failed')
  })

  test('the downloaded recordings are removed afterwards', async () => {
    const f = fakes()
    await installNarratorClip(f.deps)
    expect(() => readFileSync(join(f.deps.work, 'part-0.wav'))).toThrow()
  })
})
