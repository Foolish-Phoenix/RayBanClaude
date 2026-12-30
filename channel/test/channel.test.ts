/**
 * End-to-end test of the channel server: simulates Claude Code (MCP over stdio)
 * and the iPhone app (HTTP + WebSocket). Runs with `bun test`.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { Subprocess } from 'bun'

const TEST_PORT = 18797
const BASE = `http://127.0.0.1:${TEST_PORT}`
const WAIT_MS = 5000
const POLL_MS = 50
/** The quick session's answer window in the tests (RAYBANCLAUDE_QUICK_ANSWER_MS) */
const QUICK_ANSWER_MS = 1000
/** Polls to wait for a ping to reach the server (no answer comes back) */
const PING_SETTLE_POLLS = 4
const AUTH_ATTEMPTS = 10
const HTTP_OK = 200
const HTTP_ACCEPTED = 202
const HTTP_BAD_REQUEST = 400
const HTTP_UNAUTHORIZED = 401
const HTTP_FORBIDDEN = 403
const HTTP_NOT_FOUND = 404
const HTTP_UNSUPPORTED_MEDIA = 415
const HTTP_TOO_MANY = 429
const JSONRPC = '2.0'
const PROTOCOL = '2025-06-18'
const PERMISSION_ID = 'tbxkq'
const TEN_MINUTES_SECONDS = 600
/** A word that occurs exactly once splits the text into two parts. */
const ONE_OCCURRENCE_PARTS = 2
const NOT_A_STRING = 42
/** Smallest dummy "JPEG": magic bytes plus padding bytes (the server only checks the header). */
const FAKE_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(28).fill(0)]) // eslint-disable-line ts-patterns/no-magic-numbers

interface RpcMessage {
  readonly jsonrpc: string
  readonly id?: number
  readonly method?: string
  readonly params?: Record<string, unknown>
  readonly result?: Record<string, unknown>
}

const home = mkdtempSync(join(tmpdir(), 'raybanclaude-test-'))
const testEnv = { ...process.env, HOME: home, USERPROFILE: home, RAYBANCLAUDE_PORT: String(TEST_PORT), RAYBANCLAUDE_NO_BROWSER: '1', RAYBANCLAUDE_QUICK_ANSWER_MS: String(QUICK_ANSWER_MS),
  // No ImageMagick in the tests: a program that does not exist, so an edit fails the way a missing install would
  MAGICK_BIN: join(tmpdir(), 'no-such-magick') }
const BRIDGE_INIT_ID = 1
const BRIDGE_CALL_ID = 2
const received: RpcMessage[] = []
const state = { rpcId: 0, buffer: '', token: '' }
let proc: Subprocess<'pipe', 'pipe', 'pipe'>

async function waitFor<TValue>(probe: () => TValue | undefined, label: string): Promise<TValue> {
  const deadline = Date.now() + WAIT_MS
  while (Date.now() < deadline) { // eslint-disable-line ts-patterns/no-loop-statements
    const value = probe()
    if (value !== undefined) return value
    await Bun.sleep(POLL_MS)
  }
  throw new Error(`Timeout: ${label}`)
}

function send(message: Record<string, unknown>): void {
  proc.stdin.write(JSON.stringify({ jsonrpc: JSONRPC, ...message }) + '\n')
  proc.stdin.flush()
}

async function rpc(method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  state.rpcId++
  const id = state.rpcId
  send({ id, method, params })
  const reply = await waitFor(() => received.find(m => m.id === id), method)
  return reply.result ?? {}
}

async function readStdout(): Promise<void> {
  const decoder = new TextDecoder()
  // Collect JSON-RPC messages line by line
  await proc.stdout.pipeTo(new WritableStream({
    write(chunk) {
      state.buffer += decoder.decode(chunk)
      const lines = state.buffer.split('\n')
      state.buffer = lines.pop() ?? ''
      lines.filter(Boolean).forEach(line => received.push(JSON.parse(line)))
    },
  }))
}

function notification(method: string, match: (p: Record<string, unknown>) => boolean): Promise<Record<string, unknown>> {
  return waitFor(() => received.find(m => m.method === method && match(m.params ?? {}))?.params, method)
}

function authed(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(BASE + path, { ...init, headers: { Authorization: `Bearer ${state.token}`, ...(init.headers ?? {}) } })
}

async function openSocket(): Promise<{ ws: WebSocket; inbox: Record<string, unknown>[] }> {
  const inbox: Record<string, unknown>[] = []
  const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/ws`, { headers: { Authorization: `Bearer ${state.token}` } })
  ws.onmessage = ev => inbox.push(JSON.parse(String(ev.data)))
  await waitFor(() => inbox.find(m => m.type === 'status'), 'WS-Status')
  return { ws, inbox }
}

beforeAll(async () => {
  proc = Bun.spawn([process.execPath, join(import.meta.dir, '..', 'server.ts')], {
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
    env: testEnv,
  })
  void readStdout()
  await rpc('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'test', version: '1' } })
  send({ method: 'notifications/initialized' })
  await waitForHealth()
})

async function waitForHealth(): Promise<void> {
  const deadline = Date.now() + WAIT_MS
  while (Date.now() < deadline) { // eslint-disable-line ts-patterns/no-loop-statements
    const ok = await fetch(`${BASE}/health`).then(r => r.ok, () => false)
    if (ok) return
    await Bun.sleep(POLL_MS)
  }
  throw new Error('HTTP server does not start')
}

afterAll(() => {
  proc?.kill()
  rmSync(home, { recursive: true, force: true })
})

describe('MCP side', () => {
  test('reports channel and permission capabilities as well as all tools', async () => {
    const init = received.find(m => m.id === 1)?.result ?? {}
    const caps = (init.capabilities ?? {}) as Record<string, Record<string, unknown>>
    expect(caps.experimental?.['claude/channel']).toEqual({})
    expect(caps.experimental?.['claude/channel/permission']).toEqual({})
    const tools = (await rpc('tools/list')).tools as { name: string }[]
    expect(tools.map(t => t.name).sort()).toEqual([
      'books_list', 'code_compact', 'code_post', 'code_project', 'code_thread_read', 'conversation_summary', 'edit_message', 'forget', 'home_control', 'home_find', 'list_add', 'list_check', 'list_items', 'list_remove',
      'note_read', 'note_save', 'notes_list', 'phone_action', 'photo_edit', 'remember', 'reply', 'request_photo',
    ])
  })
})

describe('HTTP security', () => {
  test('/health is public but reveals nothing', async () => {
    const res = await fetch(`${BASE}/health`)
    expect(res.status).toBe(HTTP_OK)
    expect(await res.json()).toEqual({ status: 'ok', mode: 'channel', auth: 'required' })
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('access-control-allow-origin')).toBeNull()
  })

  test('/api/local returns the token only to localhost with a matching Host header', async () => {
    const ok = await fetch(`${BASE}/api/local`)
    expect(ok.status).toBe(HTTP_OK)
    const local = (await ok.json()) as { token: string } // response shape of /api/local
    state.token = local.token
    // 48 hex characters (24 random bytes). Matches: "ab12…" (48 characters); rejects: "kurz".
    // https://regex101.com/?flavor=javascript&regex=%5E%5B0-9a-f%5D%7B48%7D%24&flags=m&testString=0123456789abcdef0123456789abcdef0123456789abcdef%0Akurz
    expect(state.token).toMatch(/^[0-9a-f]{48}$/)
    const rebinding = await fetch(`${BASE}/api/local`, { headers: { Host: 'evil.example' } })
    expect(rebinding.status).toBe(HTTP_FORBIDDEN)
    const foreignOrigin = await fetch(`${BASE}/api/local`, { headers: { Origin: 'http://evil.example' } })
    expect(foreignOrigin.status).toBe(HTTP_FORBIDDEN)
  })

  test('protected routes require the token', async () => {
    expect((await fetch(`${BASE}/api/status`)).status).toBe(HTTP_UNAUTHORIZED)
    expect((await authed('/api/status')).status).toBe(HTTP_OK)
  })

  test('token in the URL is not accepted (Authorization header only)', async () => {
    const res = await fetch(`${BASE}/ws?token=${state.token}`)
    expect(res.status).toBe(HTTP_UNAUTHORIZED)
  })

  test('path traversal on /files is rejected', async () => {
    const res = await authed('/files/..%2F.channel-token')
    expect(res.status).toBe(HTTP_BAD_REQUEST)
  })

  test('upload without a real image is rejected', async () => {
    const form = new FormData()
    form.set('text', 'Test')
    form.set('image', new Blob(['<?php echo 1; ?> no image here']), 'x.jpg')
    expect((await authed('/upload', { method: 'POST', body: form })).status).toBe(HTTP_UNSUPPORTED_MEDIA)
  })
})

describe('Message flow app ↔ Claude', () => {
  test('text + image via WebSocket arrive at Claude as a channel notification', async () => {
    const { ws, inbox } = await openSocket()
    ws.send(JSON.stringify({ id: 'ios-1', text: 'Was siehst du?', source: 'rayban', mode: 'Allgemein', mode_prompt: 'Sei hilfreich.', image: Buffer.from(FAKE_JPEG).toString('base64') }))
    const params = await notification('notifications/claude/channel', p => (p.meta as Record<string, string>)?.message_id === 'ios-1')
    const meta = params.meta as Record<string, string>
    expect(meta.device).toBe('rayban')
    expect(meta.mode).toBe('Allgemein')
    expect(meta.file_path).toContain('rayban.jpg')
    expect(String(params.content)).toContain('[Mode “Allgemein”: Sei hilfreich.]')
    await waitFor(() => inbox.find(m => m.type === 'ack' && m.id === 'ios-1'), 'ack')
    ws.close()
  })

  test('reply tool reaches the app', async () => {
    const { ws, inbox } = await openSocket()
    const result = await rpc('tools/call', { name: 'reply', arguments: { text: 'Ein roter Apfel.', reply_to: 'ios-1' } })
    expect(result.isError).toBeFalsy()
    const reply = await waitFor(() => inbox.find(m => m.type === 'reply'), 'reply')
    expect(reply.text).toBe('Ein roter Apfel.')
    expect(reply.reply_to).toBe('ios-1')
    ws.close()
  })

  test('pin & compare and the small-text crop reach Claude as extra file paths', async () => {
    const { ws } = await openSocket()
    const jpeg = Buffer.from(FAKE_JPEG).toString('base64')
    ws.send(JSON.stringify({ id: 'ios-cmp', text: '[Compare with the pinned photo]', source: 'rayban', image: jpeg, reference_image: jpeg, crop_image: jpeg }))
    const params = await notification('notifications/claude/channel', p => (p.meta as Record<string, string>)?.message_id === 'ios-cmp')
    const meta = params.meta as Record<string, string>
    expect(meta.reference_path).toContain('.jpg')
    expect(meta.crop_path).toContain('.jpg')
    ws.close()
  })

  test('a large upload carries the pinned and cropped photos too', async () => {
    const form = new FormData()
    form.set('id', 'ios-upcmp')
    form.set('text', '[Compare with the pinned photo]')
    form.set('source', 'rayban')
    form.set('image', new Blob([FAKE_JPEG], { type: 'image/jpeg' }), 'photo.jpg')
    form.set('reference_image', new Blob([FAKE_JPEG], { type: 'image/jpeg' }), 'pinned.jpg')
    form.set('crop_image', new Blob([FAKE_JPEG], { type: 'image/jpeg' }), 'crop.jpg')
    expect((await authed('/upload', { method: 'POST', body: form })).status).toBe(HTTP_ACCEPTED)
    const params = await notification('notifications/claude/channel', p => (p.meta as Record<string, string>)?.message_id === 'ios-upcmp')
    const meta = params.meta as Record<string, string>
    expect(meta.reference_path).toContain('.jpg')
    expect(meta.crop_path).toContain('.jpg')
  })

  test('"send to server" saves the photo in the photos folder; notes are listed for the app', async () => {
    const { ws, inbox } = await openSocket()
    ws.send(JSON.stringify({ type: 'save_photo', id: 'ios-save', image: Buffer.from(FAKE_JPEG).toString('base64'), caption: 'Oak boards' }))
    const saved = await waitFor(() => inbox.find(m => m.type === 'photo_saved'), 'photo_saved')
    expect(saved.ok).toBe(true)
    expect(readdirSync(join(home, 'Balaur Photos')).some(f => f.includes('Oak boards'))).toBe(true)
    const note = await rpc('tools/call', { name: 'note_save', arguments: { name: 'Screws', text: 'Buy 3/4 inch screws' } })
    expect(note.isError).toBeFalsy()
    ws.send(JSON.stringify({ type: 'notes_list' }))
    const notes = await waitFor(() => inbox.find(m => m.type === 'notes'), 'notes')
    expect(JSON.stringify(notes.notes)).toContain('Screws')
    ws.close()
  })

  test('reply extras (buttons, guide, caption, chime) reach the app; invalid ones are dropped', async () => {
    const { ws, inbox } = await openSocket()
    await rpc('tools/call', { name: 'reply', arguments: {
      text: 'Step two.', caption: 'Furnace control board', chime: true,
      actions: [{ type: 'copy', label: 'Copy', value: 'R-410A' }, { type: 'nuke', label: 'x' }],
      guide: { title: 'Igniter check', kind: 'steps', step: 2, total: 4, text: 'Check 24 V.' },
    } })
    const reply = await waitFor(() => inbox.find(m => m.type === 'reply' && m.text === 'Step two.'), 'reply')
    expect(reply.caption).toBe('Furnace control board')
    expect(reply.chime).toBe(true)
    expect(reply.actions).toEqual([{ type: 'copy', label: 'Copy', value: 'R-410A' }])
    expect(reply.guide).toEqual({ title: 'Igniter check', kind: 'steps', step: 2, total: 4, text: 'Check 24 V.' })
    ws.close()
  })

  test('Home Assistant tools explain the setup when it is not configured', async () => {
    const result = await rpc('tools/call', { name: 'home_find', arguments: {} })
    expect(JSON.stringify(result.content)).toContain('HA_URL')
  })

  test('local OpenAI-compatible TTS speaks the reply; back to the iPhone voice afterwards', async () => {
    const speechRequests: Record<string, unknown>[] = []
    const fakeMp3 = new Uint8Array([0x49, 0x44, 0x33]) // eslint-disable-line ts-patterns/no-magic-numbers -- "ID3", the server does not inspect the audio
    const kokoro = Bun.serve({
      port: 0,
      async fetch(req) {
        speechRequests.push((await req.json()) as Record<string, unknown>)
        return new Response(fakeMp3, { headers: { 'Content-Type': 'audio/mpeg' } })
      },
    })
    const save = (body: Record<string, unknown>) =>
      authed('/api/tts', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })
    try {
      expect((await save({ backend: 'openai', openai_url: 'file:///etc/passwd' })).status).toBe(HTTP_BAD_REQUEST)
      expect((await save({ backend: 'openai', openai_url: `http://127.0.0.1:${kokoro.port}/v1/audio/speech` })).status).toBe(HTTP_OK)
      const status = (await (await authed('/api/status')).json()) as Record<string, unknown> // shape of /api/status
      expect(status.tts).toBe(true)
      expect(status.backend).toBe('openai')

      const { ws, inbox } = await openSocket()
      await rpc('tools/call', { name: 'reply', arguments: { text: 'Hello from Kokoro.' } })
      const reply = await waitFor(() => inbox.find(m => m.type === 'reply' && m.text === 'Hello from Kokoro.'), 'reply with audio')
      expect(String(reply.audio_url)).toStartWith('/files/tts-')
      expect(reply.audio_b64).toBe(Buffer.from(fakeMp3).toString('base64'))
      // No head named → Sage's voice (the warm-up's filler phrases are requested too)
      expect(speechRequests.find(r => r.input === 'Hello from Kokoro.')).toEqual({ model: 'kokoro', voice: 'af_heart', input: 'Hello from Kokoro.', response_format: 'mp3', speed: 0.95 })
      // Switching to the local voice warms it up and sends every head's "One sec." clips to the app
      const fillers = await waitFor(() => inbox.find(m => m.type === 'fillers'), 'filler clips')
      expect(Object.keys(fillers.clips as Record<string, unknown>).sort()).toEqual(['atlas', 'bella', 'sage'])
      expect(speechRequests.some(r => r.input === 'One sec.')).toBe(true)
      ws.close()
    } finally {
      expect((await save({ backend: 'iphone' })).status).toBe(HTTP_OK)
      kokoro.stop(true)
    }
  })

  test('heads: requested head reaches Claude and wins; Claude\'s pick, fallback and edits use the right voice', async () => {
    const speech: Record<string, unknown>[] = []
    const kokoro = Bun.serve({
      port: 0,
      async fetch(req) {
        speech.push((await req.json()) as Record<string, unknown>)
        return new Response(new Uint8Array([0x49, 0x44, 0x33]), { headers: { 'Content-Type': 'audio/mpeg' } }) // eslint-disable-line ts-patterns/no-magic-numbers -- "ID3"
      },
    })
    const save = (body: Record<string, unknown>) =>
      authed('/api/tts', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })
    const lastSpeech = () => speech[speech.length - 1] ?? {}
    const { ws, inbox } = await openSocket()
    const replyFor = (text: string) => waitFor(() => inbox.find(m => m.type === 'reply' && m.text === text), text)
    try {
      expect((await save({ backend: 'openai', openai_url: `http://127.0.0.1:${kokoro.port}/v1/audio/speech` })).status).toBe(HTTP_OK)

      // The user said "Hey Sage": Claude is told, and Sage answers even if Claude picks Atlas
      ws.send(JSON.stringify({ id: 'ios-h1', text: 'Fix my faucet', source: 'iphone', head: 'sage' }))
      const params = await notification('notifications/claude/channel', p => (p.meta as Record<string, string>)?.message_id === 'ios-h1')
      expect(String(params.content)).toStartWith('[Head: Sage – requested by the user]')
      expect((params.meta as Record<string, string>).head).toBe('sage')
      await rpc('tools/call', { name: 'reply', arguments: { text: 'Turn the valve.', reply_to: 'ios-h1', head: 'atlas' } })
      expect((await replyFor('Turn the valve.')).head).toBe('sage')
      expect(lastSpeech()).toMatchObject({ voice: 'af_heart', speed: 0.95 })

      // Claude's own pick
      await rpc('tools/call', { name: 'reply', arguments: { text: 'Once upon a time.', head: 'bella' } })
      const bella = await replyFor('Once upon a time.')
      expect(bella.head).toBe('bella')
      expect(lastSpeech()).toMatchObject({ voice: 'af_bella', speed: 1.05 })

      // Unknown head → Sage, not an error
      const unknown = await rpc('tools/call', { name: 'reply', arguments: { text: 'Hi.', head: 'balaur' } })
      expect(unknown.isError).toBeFalsy()
      expect((await replyFor('Hi.')).head).toBe('sage')

      // A correction keeps the head of the reply it corrects
      await rpc('tools/call', { name: 'edit_message', arguments: { message_id: bella.id, text: 'Once upon a rhyme.' } })
      const edit = await waitFor(() => inbox.find(m => m.type === 'edit' && m.id === bella.id), 'edit')
      expect(edit.head).toBe('bella')
      expect(lastSpeech()).toMatchObject({ voice: 'af_bella', input: 'Once upon a rhyme.' })

      // Without a server voice the head still reaches the app (it speaks with the head's iPhone voice)
      expect((await save({ backend: 'iphone' })).status).toBe(HTTP_OK)
      await rpc('tools/call', { name: 'reply', arguments: { text: 'Check the breaker.', head: 'atlas' } })
      const plain = await replyFor('Check the breaker.')
      expect(plain.head).toBe('atlas')
      expect(plain.audio_b64).toBeUndefined()
    } finally {
      ws.close()
      expect((await save({ backend: 'iphone' })).status).toBe(HTTP_OK)
      kokoro.stop(true)
    }
  })

  test('dashboard: voice and speed per head are saved; the test button speaks a sample in that voice', async () => {
    const speech: Record<string, unknown>[] = []
    const kokoro = Bun.serve({
      port: 0,
      async fetch(req) {
        speech.push((await req.json()) as Record<string, unknown>)
        return new Response(new Uint8Array([0x49, 0x44, 0x33]), { headers: { 'Content-Type': 'audio/mpeg' } }) // eslint-disable-line ts-patterns/no-magic-numbers -- "ID3"
      },
    })
    const post = (path: string, body: Record<string, unknown>) =>
      authed(path, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })
    try {
      expect((await post('/api/tts', { heads: { atlas: { voice: 'bad voice' } } })).status).toBe(HTTP_BAD_REQUEST)
      expect((await post('/api/tts', { heads: { bella: { speed: 9 } } })).status).toBe(HTTP_BAD_REQUEST)
      // Without a server voice there is nothing to test
      expect((await post('/api/tts/test', { head: 'sage' })).status).toBe(HTTP_BAD_REQUEST)

      const saved = await post('/api/tts', {
        backend: 'openai',
        openai_url: `http://127.0.0.1:${kokoro.port}/v1/audio/speech`,
        heads: { bella: { voice: 'af_bella', speed: 1.2 } },
      })
      expect(saved.status).toBe(HTTP_OK)
      const status = (await (await authed('/api/status')).json()) as { heads: Record<string, { voice: string; speed: number }> } // shape of /api/status
      expect(status.heads.bella).toEqual({ voice: 'af_bella', speed: 1.2 })
      expect(status.heads.atlas).toEqual({ voice: 'am_michael', speed: 0.95 })
      const env = await Bun.file(join(home, '.claude', 'channels', 'raybanclaude', '.env')).text()
      expect(env).toContain('HEAD_BELLA_VOICE=af_bella')
      expect(env).toContain('HEAD_BELLA_SPEED=1.2')

      const sample = await post('/api/tts/test', { head: 'bella' })
      expect(sample.status).toBe(HTTP_OK)
      expect(sample.headers.get('Content-Type')).toBe('audio/mpeg')
      // the head's filler clips ("Let me see.") are warmed up in the background after a voice change, so they may come later
      expect(speech.find(s => s.input === "Hi, I'm Bella.")).toMatchObject({ voice: 'af_bella', speed: 1.2 })
      expect((await post('/api/tts/test', { head: 'balaur' })).status).toBe(HTTP_BAD_REQUEST)
    } finally {
      expect((await post('/api/tts', { backend: 'iphone', heads: { bella: { voice: 'am_puck', speed: 1.1 } } })).status).toBe(HTTP_OK)
      kokoro.stop(true)
    }
  })

  test('request_photo → app uploads photo → Claude receives it with request_id', async () => {
    const { ws, inbox } = await openSocket()
    await rpc('tools/call', { name: 'request_photo', arguments: { reason: 'Text lesen' } })
    const request = await waitFor(() => inbox.find(m => m.type === 'capture_request'), 'capture_request')
    const form = new FormData()
    form.set('source', 'rayban')
    form.set('in_reply_to', String(request.id))
    form.set('image', new Blob([FAKE_JPEG], { type: 'image/jpeg' }), 'foto.jpg')
    expect((await authed('/upload', { method: 'POST', body: form })).status).toBe(HTTP_ACCEPTED)
    const params = await notification('notifications/claude/channel', p => (p.meta as Record<string, string>)?.request_id === request.id)
    expect(params.content).toBe('(requested photo)')
    ws.close()
  })

  test('permission relay: approval request to the phone, answer back to Claude', async () => {
    const { ws, inbox } = await openSocket()
    send({ method: 'notifications/claude/channel/permission_request', params: { request_id: PERMISSION_ID, tool_name: 'Bash', description: 'List files', input_preview: 'ls' } })
    const ask = await waitFor(() => inbox.find(m => m.type === 'permission_request'), 'permission_request')
    expect(ask.tool_name).toBe('Bash')
    ws.send(JSON.stringify({ type: 'permission', request_id: PERMISSION_ID, behavior: 'allow' }))
    const verdict = await notification('notifications/claude/channel/permission', p => p.request_id === PERMISSION_ID)
    expect(verdict.behavior).toBe('allow')
    ws.close()
  })
})

describe('Code mode', () => {
  const projectDir = (): string => join(home, 'Balaur Projects', 'My Game')
  const HERO = new Uint8Array([1, 2, 3, 4]) // eslint-disable-line ts-patterns/no-magic-numbers

  test('create → sync → download, with safe paths and server-only projects', async () => {
    const { ws, inbox } = await openSocket()
    const made = await rpc('tools/call', { name: 'code_project', arguments: { action: 'create', name: 'My Game' } })
    expect(made.isError).toBeFalsy()
    expect(JSON.stringify(made.content)).toContain('My Game')
    const first = await waitFor(() => inbox.find(m => m.type === 'code_sync'), 'code_sync after create')
    const firstManifest = first.manifest as { project: string; files: { path: string }[] }
    expect(firstManifest.project).toBe('My Game')
    expect(firstManifest.files.map(f => f.path)).toContain('SUMMARY.md')

    mkdirSync(join(projectDir(), 'sprites'), { recursive: true })
    writeFileSync(join(projectDir(), 'sprites', 'hero 1.png'), HERO)
    symlinkSync('/etc', join(projectDir(), 'link'))
    await rpc('tools/call', { name: 'code_project', arguments: { action: 'sync' } })
    await waitFor(() => inbox.find(m => m.type === 'code_sync'
      && JSON.stringify(m.manifest).includes('sprites/hero 1.png')), 'code_sync after sync')

    const file = await authed('/code/My%20Game/sprites/hero%201.png')
    expect(file.status).toBe(HTTP_OK)
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(HERO)
    expect((await fetch(`${BASE}/code/My%20Game/sprites/hero%201.png`)).status).toBe(HTTP_UNAUTHORIZED)
    expect((await authed('/code/My%20Game/..%2F..%2Fetc%2Fpasswd')).ok).toBe(false)
    expect((await authed('/code/My%20Game/link/passwd')).status).toBe(HTTP_NOT_FOUND)
    expect((await authed('/code/My%20Game/%E0%A4%A')).status).toBe(HTTP_BAD_REQUEST)

    await rpc('tools/call', { name: 'code_project', arguments: { action: 'sync', name: 'my game', phone_copy: false } })
    await waitFor(() => inbox.find(m => m.type === 'code_sync'
      && (m.manifest as { phoneCopy: boolean }).phoneCopy === false), 'server-only manifest')
    expect((await authed('/code/My%20Game/SUMMARY.md')).status).toBe(HTTP_NOT_FOUND)

    ws.send(JSON.stringify({ type: 'code_list' }))
    const list = await waitFor(() => inbox.find(m => m.type === 'code_projects'), 'code_projects')
    expect((list.projects as { project: string }[]).map(p => p.project)).toEqual(['My Game'])
    ws.close()
  })

  test('open returns the summary; sync without a project explains itself', async () => {
    const opened = await rpc('tools/call', { name: 'code_project', arguments: { action: 'open', name: 'MY GAME' } })
    expect(JSON.stringify(opened.content)).toContain('# My Game')
    const listed = await rpc('tools/call', { name: 'code_project', arguments: { action: 'list' } })
    expect(JSON.stringify(listed.content)).toContain('My Game')
    const missing = await rpc('tools/call', { name: 'code_project', arguments: { action: 'open', name: 'Nope' } })
    expect(missing.isError).toBe(true)
  })
})

describe('Photo editing', () => {
  const call = (name: string, args: Record<string, unknown>) => rpc('tools/call', { name, arguments: args })
  const text = (result: Record<string, unknown>): string => (result.content as { text: string }[])[0]?.text ?? ''

  test('the main session has photo_edit; bad steps, other files and a missing ImageMagick get plain errors', async () => {
    const tools = ((await rpc('tools/list')).tools as { name: string }[]).map(t => t.name)
    expect(tools).toContain('photo_edit')
    const unknown = await call('photo_edit', { steps: [{ op: 'delete_everything' }] })
    expect(unknown.isError).toBe(true)
    expect(text(unknown)).toContain('Unknown step')
    const outside = await call('photo_edit', { photo: '/etc/passwd', steps: [{ op: 'grayscale' }] })
    expect(text(outside)).toContain('Only photos Balaur took or edited')
    // The earlier tests left photos in the inbox; the latest one is used, and the missing program is reported plainly
    const missing = await call('photo_edit', { steps: [{ op: 'grayscale' }] })
    expect(missing.isError).toBe(true)
    expect(text(missing)).toContain('Could not read the photo')
    expect(text(missing)).not.toContain('no-such-magick')
  })
})

describe('Audiobooks', () => {
  test('book files need the token and a real book id; the list answers; a bad retry is refused', async () => {
    expect((await fetch(`${BASE}/books/b-000000000000/cover.jpg`)).status).toBe(401)
    expect((await authed('/books/b-000000000000/cover.jpg')).status).toBe(404)
    expect((await authed('/books/b-000000000000/source.pdf')).status).toBe(404)
    const bad = await authed('/books/upload?upload=../x&part=0', { method: 'POST', body: '%PDF' })
    expect([400, 501]).toContain(bad.status)
    const { ws, inbox } = await openSocket()
    ws.send(JSON.stringify({ type: 'books_list' }))
    const books = await waitFor(() => inbox.find(m => m.type === 'books'), 'books')
    expect(Array.isArray(books.books)).toBe(true)
    ws.send(JSON.stringify({ type: 'book_retry', id: '../x' }))
    const error = await waitFor(() => inbox.find(m => m.type === 'error'), 'error')
    expect(String(error.message)).toMatch(/Unknown book|Linux server/)
    ws.close()
  })
})

describe('Balaur Books door', () => {
  /** The Books app's own token, from the dashboard data (this PC only) */
  async function booksToken(): Promise<string> {
    const local = (await (await fetch(`${BASE}/api/local`)).json()) as { books_token: string } // response shape of /api/local
    return local.books_token
  }

  test('the books token is its own and opens only the book routes', async () => {
    const token = await booksToken()
    // https://regex101.com/?flavor=javascript&regex=%5E%5B0-9a-f%5D%7B48%7D%24&flags=m&testString=0123456789abcdef0123456789abcdef0123456789abcdef%0Akurz
    expect(token).toMatch(/^[0-9a-f]{48}$/)
    expect(token).not.toBe(state.token)
    const as = (path: string, init: RequestInit = {}): Promise<Response> =>
      fetch(BASE + path, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) } })
    expect((await as('/books/b-000000000000/cover.jpg')).status).toBe(HTTP_NOT_FOUND)
    const bad = await as('/books/upload?upload=../x&part=0', { method: 'POST', body: '%PDF' })
    expect([HTTP_BAD_REQUEST, 501]).toContain(bad.status) // eslint-disable-line ts-patterns/no-magic-numbers
    // A real books token on a glasses route is refused, but not counted as a guess (no lock-out)
    expect((await as('/api/status')).status).toBe(HTTP_FORBIDDEN)
    expect((await as('/message', { method: 'POST', body: JSON.stringify({ text: 'hi' }) })).status).toBe(HTTP_FORBIDDEN)
    expect((await as('/ws')).status).toBe(HTTP_FORBIDDEN)
  })

  test('/books/ws sends the list, takes book messages only and does not count as the glasses app', async () => {
    const token = await booksToken()
    const before = ((await (await authed('/api/status')).json()) as { clients: number }).clients // shape of /api/status
    const inbox: Record<string, unknown>[] = []
    const ws = new WebSocket(`ws://127.0.0.1:${TEST_PORT}/books/ws`, { headers: { Authorization: `Bearer ${token}` } })
    ws.onmessage = ev => inbox.push(JSON.parse(String(ev.data)))
    const status = await waitFor(() => inbox.find(m => m.type === 'status'), 'books status')
    expect(status.app).toBe('books')
    await waitFor(() => inbox.find(m => m.type === 'books'), 'books list')
    const after = ((await (await authed('/api/status')).json()) as { clients: number }).clients // shape of /api/status
    expect(after).toBe(before)
    ws.send(JSON.stringify({ type: 'message', text: 'Was siehst du?' }))
    const error = await waitFor(() => inbox.find(m => m.type === 'error'), 'error')
    expect(String(error.message)).toContain('Unknown message type')
    ws.close()
  })

  test('Claude can list the books (books_list)', async () => {
    const result = await rpc('tools/call', { name: 'books_list', arguments: {} })
    expect(result.isError).toBeFalsy()
    expect((result.content as { text: string }[])[0]?.text ?? '').toMatch(/no audiobooks yet|Linux server/)
  })

  test('the pairing link for Balaur Books carries the books token, never the channel token', async () => {
    const token = await booksToken()
    const { link } = (await (await fetch(`${BASE}/api/books-pair-link?host=192.168.1.190`)).json()) as { link: string } // shape
    expect(link.startsWith('balaurbooks://pair?')).toBe(true)
    const q = new URL(link).searchParams
    expect(q.get('token')).toBe(token)
    expect(q.get('host')).toBe('192.168.1.190')
    expect(link).not.toContain(state.token)
    const svg = await fetch(`${BASE}/api/books-pair.svg?host=192.168.1.190`)
    expect(svg.headers.get('content-type')).toContain('svg')
  })
})

describe('Conversations', () => {
  const call = (name: string, args: Record<string, unknown>) => rpc('tools/call', { name, arguments: args })
  const A = 'c-20261215-0a1b2c3d'
  const B = 'c-20261215-0b0b0b0b'
  const content = async (messageId: string): Promise<string> =>
    String((await notification('notifications/claude/channel', p => (p.meta as Record<string, string>).message_id === messageId)).content)
  const ask = (ws: WebSocket, id: string, conversation: string, text: string, turn: string): void =>
    ws.send(JSON.stringify({ type: 'message', id, text, conversation, turn_id: turn }))

  test('a message is saved in its conversation; the first one asks for a title', async () => {
    const { ws, inbox } = await openSocket()
    ask(ws, 'ios-cv1', A, 'How long do I bake sourdough?', 'p-cv0001')
    expect(await content('ios-cv1')).toContain('[New conversation')
    ws.send(JSON.stringify({ type: 'conversation_list' }))
    const list = await waitFor(() => inbox.find(m => m.type === 'conversations'), 'conversations')
    const metas = list.conversations as { id: string; turns: number }[]
    expect(metas.find(m => m.id === A)?.turns).toBe(1)
    ws.close()
  })

  test('the reply lands in the conversation of the message it answers, with its title', async () => {
    const { ws, inbox } = await openSocket()
    await call('reply', { reply_to: 'ios-cv1', text: 'About 45 minutes at 230 degrees.', title: 'Sourdough Bake Time', head: 'bella' })
    const reply = await waitFor(() => inbox.find(m => m.type === 'reply' && m.reply_to === 'ios-cv1'), 'reply')
    expect(reply.conversation).toBe(A)
    const update = await waitFor(() => inbox.find(m => m.type === 'conversation_update'), 'conversation_update')
    expect((update.meta as { title: string }).title).toBe('Sourdough Bake Time')
    ws.send(JSON.stringify({ type: 'conversation_thread', id: A }))
    const thread = await waitFor(() => inbox.find(m => m.type === 'conversation_thread'), 'conversation_thread')
    expect((thread.entries as { author: string; head?: string }[]).map(e => e.author)).toEqual(['you', 'claude'])
    ws.close()
  })

  test('the same conversation carries no block; switching back hydrates it', async () => {
    const { ws } = await openSocket()
    ask(ws, 'ios-cv2', A, 'And at what temperature?', 'p-cv0002')
    expect(await content('ios-cv2')).toBe('And at what temperature?')
    ask(ws, 'ios-cv3', B, 'Check my truck fuse box', 'p-cv0003')
    expect(await content('ios-cv3')).toContain('[New conversation')
    ask(ws, 'ios-cv4', A, 'Double the flour on that', 'p-cv0004')
    const hydrated = await content('ios-cv4')
    expect(hydrated).toContain('Conversation "Sourdough Bake Time" so far')
    expect(hydrated).toContain('About 45 minutes')
    expect(hydrated).not.toContain('truck')
    ws.close()
  })

  test('bad conversation ids are refused; phone turns are imported once; delete removes it', async () => {
    const { ws, inbox } = await openSocket()
    ws.send(JSON.stringify({ type: 'conversation_thread', id: '../x' }))
    const error = await waitFor(() => inbox.find(m => m.type === 'error'), 'error')
    expect(error.message).toBe('Unknown conversation')
    const turns = [{ id: 'p-cv0100', at: '2026-12-15T09:00:00.000Z', author: 'you', text: 'What time is it?' },
      { id: 'p-cv0101', at: '2026-12-15T09:00:01.000Z', author: 'claude', text: 'It is 9 o\'clock.', head: 'sage' }]
    const conv = 'c-20261215-0c0c0c0c'
    ws.send(JSON.stringify({ type: 'conversation_append', id: conv, turns }))
    ws.send(JSON.stringify({ type: 'conversation_append', id: conv, turns }))
    ws.send(JSON.stringify({ type: 'conversation_thread', id: conv }))
    const thread = await waitFor(() => inbox.find(m => m.type === 'conversation_thread' && m.id === conv), 'thread')
    expect(thread.entries as unknown[]).toHaveLength(2)
    expect((await authed(`/conversation-photo/${conv}/p-cv0100`)).status).toBe(HTTP_NOT_FOUND)
    expect((await authed(`/conversation-photo/../etc/passwd`)).status).toBe(HTTP_NOT_FOUND)
    ws.send(JSON.stringify({ type: 'conversation_delete', id: conv }))
    ws.send(JSON.stringify({ type: 'conversation_list' }))
    const list = await waitFor(() => inbox.find(m => m.type === 'conversations'), 'conversations')
    expect((list.conversations as { id: string }[]).map(m => m.id)).not.toContain(conv)
    ws.close()
  })

  test('a photo Claude asked for lands in the conversation Claude was in, even after the user switched', async () => {
    const { ws, inbox } = await openSocket()
    await call('request_photo', { reason: 'See the dough' })
    const request = await waitFor(() => inbox.find(m => m.type === 'capture_request'), 'capture_request')
    const form = new FormData()
    form.set('source', 'rayban')
    form.set('in_reply_to', String(request.id))
    form.set('conversation', B)
    form.set('turn_id', 'p-cv0200')
    form.set('image', new Blob([FAKE_JPEG], { type: 'image/jpeg' }), 'foto.jpg')
    expect((await authed('/upload', { method: 'POST', body: form })).status).toBe(HTTP_ACCEPTED)
    await notification('notifications/claude/channel', p => (p.meta as Record<string, string>)?.request_id === request.id)
    ws.send(JSON.stringify({ type: 'conversation_thread', id: A }))
    const thread = await waitFor(() => inbox.find(m => m.type === 'conversation_thread' && m.id === A), 'thread')
    expect((thread.entries as { id: string }[]).map(e => e.id)).toContain('p-cv0200')
    ws.close()
  })

  test('conversation_summary is stored; an unknown conversation is refused', async () => {
    const ok = await call('conversation_summary', { conversation_id: A, summary: 'Baking a sourdough loaf.' })
    expect(ok.isError).toBeFalsy()
    const bad = await call('conversation_summary', { conversation_id: '../x', summary: 'x' })
    expect(bad.isError).toBe(true)
  })
})

describe('Code conversations', () => {
  const threadFile = (): string => join(home, '.claude', 'channels', 'raybanclaude', 'code-threads', 'Talk', 'thread.jsonl')
  const call = (name: string, args: Record<string, unknown>) => rpc('tools/call', { name, arguments: args })

  test('posting to an unknown project is refused and writes nothing', async () => {
    const result = await call('code_post', { project: 'Nope', kind: 'plan', text: 'x' })
    expect(result.isError).toBe(true)
    expect(existsSync(join(home, '.claude', 'channels', 'raybanclaude', 'code-threads', 'Nope'))).toBe(false)
  })

  test('posts reach the app; only switched-on kinds are voiced; Done goes into the changelog', async () => {
    const { ws, inbox } = await openSocket()
    await call('code_project', { action: 'create', name: 'Talk' })
    const status = async () => ((await (await authed('/api/status')).json()) as { code_speak: string[] }).code_speak
    expect(await status()).toEqual(['done', 'needs_you'])
    await call('code_post', { kind: 'plan', text: 'Making the buttons bigger.' })
    const plan = await waitFor(() => inbox.find(m => m.type === 'code_post'), 'code_post')
    expect((plan.entry as { kind: string }).kind).toBe('plan')
    expect(plan.project).toBe('Talk')
    expect(plan.audio_b64).toBeUndefined()
    ws.send(JSON.stringify({ type: 'ping', code_speak: ['plan', 'bogus'] }))
    await Bun.sleep(POLL_MS * PING_SETTLE_POLLS)
    expect(await status()).toEqual(['plan'])
    ws.send(JSON.stringify({ type: 'ping', code_speak: ['done', 'needs_you'] }))
    await call('code_post', { kind: 'done', text: 'Buttons are 30% bigger.' })
    const changelog = readFileSync(join(home, 'Balaur Projects', 'Talk', 'CHANGELOG.md'), 'utf8')
    expect(changelog).toContain('Buttons are 30% bigger.')
    ws.close()
  })

  test('Code tab messages and answers are recorded; the thread and archives can be loaded', async () => {
    const { ws, inbox } = await openSocket()
    await call('code_post', { project: 'Talk', kind: 'needs_you', text: 'Keep the old colours?' })
    const question = await waitFor(() => inbox.find(m => m.type === 'code_post'
      && (m.entry as { kind: string }).kind === 'needs_you'), 'needs_you')
    const questionId = (question.entry as { id: string }).id
    ws.send(JSON.stringify({ type: 'message', text: '[Code: Talk] yes', source: 'iphone', code_reply_to: questionId }))
    await waitFor(() => (readFileSync(threadFile(), 'utf8').includes('"answered":true') ? true : undefined), 'answered')
    ws.send(JSON.stringify({ type: 'code_thread', project: 'talk' }))
    const thread = await waitFor(() => inbox.find(m => m.type === 'code_thread'), 'code_thread')
    const kinds = (thread.entries as { kind: string }[]).map(e => e.kind)
    expect(kinds).toEqual(['plan', 'done', 'needs_you', 'answer'])

    const compacted = await call('code_compact', { project: 'Talk', summary: 'Bigger buttons, colours kept.', keep_last: 1 })
    expect(JSON.stringify(compacted.content)).toContain('Condensed 3 messages')
    const after = await waitFor(() => inbox.find(m => m.type === 'code_thread'
      && (m.entries as { kind: string }[])[0]?.kind === 'summary'), 'condensed thread')
    const archive = (after.entries as { archive: string }[])[0]?.archive ?? ''
    ws.send(JSON.stringify({ type: 'code_archive', project: 'Talk', archive }))
    const archived = await waitFor(() => inbox.find(m => m.type === 'code_archive'), 'code_archive')
    expect((archived.entries as unknown[]).length).toBe(3)
    ws.send(JSON.stringify({ type: 'code_archive', project: 'Talk', archive: '../thread.jsonl' }))
    const refused = await waitFor(() => inbox.find(m => m.type === 'error'), 'archive refused')
    expect(refused.message).toBe('Archive not found')
    const read = await call('code_thread_read', { project: 'Talk' })
    expect(JSON.stringify(read.content)).toContain('claude/summary')
    ws.close()
  })
})

describe('Phone actions (phone_action)', () => {
  test('timer goes to the app, its result back to Claude', async () => {
    const { ws, inbox } = await openSocket()
    const pending = rpc('tools/call', { name: 'phone_action', arguments: { action: 'timer', duration_seconds: TEN_MINUTES_SECONDS, label: 'Nudeln' } })
    const action = await waitFor(() => inbox.find(m => m.type === 'phone_action'), 'phone_action')
    expect(action.action).toBe('timer')
    expect(action.duration_seconds).toBe(TEN_MINUTES_SECONDS)
    expect(action.label).toBe('Nudeln')
    ws.send(JSON.stringify({ type: 'action_result', id: action.id, ok: true, message: 'Timer “Nudeln” running (10 min)' }))
    const result = await pending
    expect(JSON.stringify(result.content)).toContain('done')
    expect(result.isError).toBeFalsy()
    ws.close()
  })

  test('reminder, save photo and location go to the app', async () => {
    const { ws, inbox } = await openSocket()
    const answer = (action: Record<string, unknown>): void =>
      ws.send(JSON.stringify({ type: 'action_result', id: action.id, ok: true, message: `${String(action.action)} done` }))

    const reminder = rpc('tools/call', { name: 'phone_action', arguments: { action: 'reminder', text: 'Zahnarzt', date: '2026-10-20', time: '09:00' } })
    const sentReminder = await waitFor(() => inbox.find(m => m.action === 'reminder'), 'reminder')
    expect(sentReminder.text).toBe('Zahnarzt')
    expect(sentReminder.date).toBe('2026-10-20')
    answer(sentReminder)
    expect((await reminder).isError).toBeFalsy()

    const photo = rpc('tools/call', { name: 'phone_action', arguments: { action: 'save_photo' } })
    answer(await waitFor(() => inbox.find(m => m.action === 'save_photo'), 'save_photo'))
    expect((await photo).isError).toBeFalsy()

    const place = rpc('tools/call', { name: 'phone_action', arguments: { action: 'location', label: 'Auto geparkt' } })
    const sentPlace = await waitFor(() => inbox.find(m => m.action === 'location'), 'location')
    expect(sentPlace.label).toBe('Auto geparkt')
    answer(sentPlace)
    expect(JSON.stringify((await place).content)).toContain('done')
    ws.close()
  })

  test('invalid input is rejected before anything goes to the phone', async () => {
    const { ws, inbox } = await openSocket()
    const zero = await rpc('tools/call', { name: 'phone_action', arguments: { action: 'timer', duration_seconds: 0 } })
    expect(zero.isError).toBe(true)
    const badTime = await rpc('tools/call', { name: 'phone_action', arguments: { action: 'alarm', time: '25:00' } })
    expect(badTime.isError).toBe(true)
    const noTarget = await rpc('tools/call', { name: 'phone_action', arguments: { action: 'call' } })
    expect(noTarget.isError).toBe(true)
    const unknown = await rpc('tools/call', { name: 'phone_action', arguments: { action: 'format_disk' } })
    expect(unknown.isError).toBe(true)
    const badDate = await rpc('tools/call', { name: 'phone_action', arguments: { action: 'reminder', text: 'Zahnarzt', date: '20.10.2026' } })
    expect(badDate.isError).toBe(true)
    const noText = await rpc('tools/call', { name: 'phone_action', arguments: { action: 'reminder', time: '09:00' } })
    expect(noText.isError).toBe(true)
    expect(inbox.some(m => m.type === 'phone_action')).toBe(false)
    ws.close()
  })
})

describe('Memory', () => {
  const channelMessage = (id: string): Promise<Record<string, unknown>> =>
    notification('notifications/claude/channel', p => (p.meta as Record<string, string>)?.message_id === id)

  test('the app memory list reaches Claude with the first message – not again afterwards', async () => {
    const { ws } = await openSocket()
    ws.send(JSON.stringify({ type: 'memory_sync', items: ['Daughter is called Mia', 'daughter is called mia', NOT_A_STRING, 'Drinks espresso'] }))
    ws.send(JSON.stringify({ id: 'mem-1', text: 'Hallo' }))
    const first = String((await channelMessage('mem-1')).content)
    expect(first).toContain('- Daughter is called Mia')
    expect(first).toContain('- Drinks espresso')
    expect(first.split('Mia').length).toBe(ONE_OCCURRENCE_PARTS) // duplicate entry was removed
    expect(first.endsWith('Hallo')).toBe(true)
    ws.send(JSON.stringify({ id: 'mem-2', text: 'Und jetzt?' }))
    expect((await channelMessage('mem-2')).content).toBe('Und jetzt?')
    ws.close()
  })

  test('remember and forget change the list in the app', async () => {
    const { ws, inbox } = await openSocket()
    const saved = await rpc('tools/call', { name: 'remember', arguments: { fact: 'Drives a blue Golf' } })
    expect(saved.isError).toBeFalsy()
    const add = await waitFor(() => inbox.find(m => m.type === 'memory' && m.op === 'add'), 'memory add')
    expect(add.items).toEqual(['Drives a blue Golf'])
    const removed = await rpc('tools/call', { name: 'forget', arguments: { fact: 'espresso' } })
    expect(JSON.stringify(removed.content)).toContain('Drinks espresso')
    const remove = await waitFor(() => inbox.find(m => m.type === 'memory' && m.op === 'remove'), 'memory remove')
    expect(remove.items).toEqual(['Drinks espresso'])
    const nothing = await rpc('tools/call', { name: 'forget', arguments: { fact: 'Parachute' } })
    expect(JSON.stringify(nothing.content)).toContain('Nothing is stored')
    ws.close()
  })

  test('an emptied list is communicated to Claude', async () => {
    const { ws } = await openSocket()
    ws.send(JSON.stringify({ type: 'memory_sync', items: [] }))
    ws.send(JSON.stringify({ id: 'mem-3', text: 'What do you know about me?' }))
    expect(String((await channelMessage('mem-3')).content)).toContain('cleared their memory list')
    ws.close()
  })

  test('memory switched off: nothing is sent or remembered', async () => {
    const { ws, inbox } = await openSocket()
    ws.send(JSON.stringify({ type: 'memory_sync', items: ['Secret fact'], enabled: false }))
    ws.send(JSON.stringify({ id: 'mem-4', text: 'Hallo' }))
    expect((await channelMessage('mem-4')).content).toBe('Hallo')
    const refused = await rpc('tools/call', { name: 'remember', arguments: { fact: 'Likes tea' } })
    expect(refused.isError).toBe(true)
    expect(inbox.some(m => m.type === 'memory')).toBe(false)
    ws.close()
  })
})

/** Calls a tool of the Claude app bridge (bridge.ts) – the way the Claude desktop app does. */
async function bridgeCall(name: string, args: Record<string, unknown>): Promise<string> {
  const child = Bun.spawn([process.execPath, join(import.meta.dir, '..', 'bridge.ts')], { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe', env: testEnv })
  const messages: RpcMessage[] = []
  const decoder = new TextDecoder()
  const pending = { buffer: '' }
  void child.stdout.pipeTo(new WritableStream({
    write(chunk) {
      pending.buffer += decoder.decode(chunk)
      const lines = pending.buffer.split('\n')
      pending.buffer = lines.pop() ?? ''
      lines.filter(Boolean).forEach(line => messages.push(JSON.parse(line)))
    },
  }))
  const write = (message: Record<string, unknown>): void => {
    child.stdin.write(JSON.stringify({ jsonrpc: JSONRPC, ...message }) + '\n')
    child.stdin.flush()
  }
  write({ id: BRIDGE_INIT_ID, method: 'initialize', params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'claude-app', version: '1' } } })
  await waitFor(() => messages.find(m => m.id === BRIDGE_INIT_ID), 'bridge starts')
  write({ method: 'notifications/initialized' })
  write({ id: BRIDGE_CALL_ID, method: 'tools/call', params: { name, arguments: args } })
  const reply = await waitFor(() => messages.find(m => m.id === BRIDGE_CALL_ID), name)
  child.kill()
  return JSON.stringify(reply.result ?? {})
}

describe('Claude app bridge (history and memory)', () => {
  test('brille_verlauf returns what was discussed through the glasses', async () => {
    const history = await bridgeCall('brille_verlauf', { tage: 1 })
    expect(history).toContain('Was siehst du?')
    expect(history).toContain('Ein roter Apfel.')
    const search = await bridgeCall('brille_verlauf', { suche: 'apfel' })
    expect(search).toContain('Ein roter Apfel.')
    expect(search).not.toContain('Was siehst du?')
  })

  test('brille_merken from the Claude app ends up on the iPhone the next time it connects', async () => {
    expect(await bridgeCall('brille_merken', { fakt: 'Likes green tea' })).toContain('Queued')
    expect(await bridgeCall('brille_gedaechtnis', {})).toContain('Likes green tea')
    const { ws, inbox } = await openSocket()
    ws.send(JSON.stringify({ type: 'memory_sync', items: ['Daughter is called Mia'] }))
    const added = await waitFor(() => inbox.find(m => m.type === 'memory' && m.op === 'add'), 'memory add from the Claude app')
    expect(added.items).toEqual(['Likes green tea'])
    const memoryNow = await bridgeCall('brille_gedaechtnis', {})
    expect(memoryNow).toContain('Daughter is called Mia')
    expect(memoryNow).not.toContain('Queued')
    ws.close()
  })

  test('empty fact is rejected', async () => {
    expect(await bridgeCall('brille_merken', { fakt: '   ' })).toContain('isError')
  })
})

describe('Quick session (worker)', () => {
  const secret = (): string => readFileSync(join(home, '.claude', 'channels', 'raybanclaude', 'worker-secret'), 'utf8').trim()
  const worker = (path: string, init: RequestInit = {}): Promise<Response> =>
    fetch(`${BASE}/internal/worker${path}`, { ...init, headers: { 'x-worker-secret': secret(), 'content-type': 'application/json' } })
  const workerTool = async (name: string, args: Record<string, unknown>): Promise<string> => {
    const res = await worker('/tool', { method: 'POST', body: JSON.stringify({ name, arguments: args }) })
    const result = (await res.json()) as { content: { text: string }[] } // CallToolResult
    return result.content[0]?.text ?? ''
  }

  test('only this PC with the secret gets in; it gets the quick tools and instructions', async () => {
    expect((await fetch(`${BASE}/internal/worker/setup`)).status).toBe(HTTP_UNAUTHORIZED)
    expect((await fetch(`${BASE}/internal/worker/setup`, { headers: { 'x-worker-secret': 'wrong' } })).status).toBe(HTTP_UNAUTHORIZED)
    const setup = (await (await worker('/setup')).json()) as { instructions: string; tools: { name: string }[] } // setup shape
    expect(setup.instructions).toContain('QUICK SESSION')
    const names = setup.tools.map(t => t.name)
    expect(names).toContain('escalate')
    expect(names).toContain('reply')
    expect(names).not.toContain('request_photo')
    expect(names).not.toContain('code_post')
    expect(names).not.toContain('photo_edit')
    expect(names).not.toContain('home_control')
  })

  test('small talk goes to the quick session, its Atlas pick becomes Sage; a hand-over reaches the main session', async () => {
    const { ws, inbox } = await openSocket()
    const firstPoll = worker('/next')
    await Bun.sleep(POLL_MS)
    ws.send(JSON.stringify({ id: 'quick-1', text: 'Tell me a joke about cats', source: 'iphone', mode: 'General' }))
    const routed = (await (await firstPoll).json()) as { content: string; meta: Record<string, string> } // ChannelNote
    expect(routed.meta.message_id).toBe('quick-1')
    expect(received.some(m => (m.params?.meta as Record<string, string> | undefined)?.message_id === 'quick-1')).toBe(false)
    expect(await workerTool('reply', { text: 'Why did the cat sit on the computer?', reply_to: 'quick-1', head: 'atlas' })).toContain('sent')
    const reply = await waitFor(() => inbox.find(m => m.type === 'reply' && m.reply_to === 'quick-1'), 'quick reply')
    expect(reply.head).toBe('sage')

    const secondPoll = worker('/next')
    await Bun.sleep(POLL_MS)
    ws.send(JSON.stringify({ id: 'quick-2', text: 'What rhymes with orange?', source: 'iphone', mode: 'General' }))
    expect(((await (await secondPoll).json()) as { meta: Record<string, string> }).meta.message_id).toBe('quick-2')
    expect(await workerTool('escalate', { message_id: 'quick-2', reason: 'needs research' })).toContain('Handed over')
    const main = await notification('notifications/claude/channel', p => (p.meta as Record<string, string>)?.message_id === 'quick-2')
    expect(String(main.content)).toContain('[Handed over by the quick session: needs research]')
    expect(String(main.content)).toContain('Why did the cat sit on the computer?') // recent lines from the quick session

    // A specialist question skips the quick session even while it runs
    const thirdPoll = worker('/next')
    ws.send(JSON.stringify({ id: 'quick-3', text: 'Is this breaker safe to reset?', source: 'iphone', mode: 'General' }))
    await notification('notifications/claude/channel', p => (p.meta as Record<string, string>)?.message_id === 'quick-3')
    ws.close()
    void thirdPoll.catch(() => undefined) // still waiting when the server stops
  })

  test('a message the quick session leaves without a tool call goes to the main session', async () => {
    const { ws } = await openSocket()
    const poll = worker('/next')
    await Bun.sleep(POLL_MS)
    ws.send(JSON.stringify({ id: 'quick-4', text: 'How are you today?', source: 'iphone', mode: 'General' }))
    expect(((await (await poll).json()) as { meta: Record<string, string> }).meta.message_id).toBe('quick-4')
    // The quick session writes its answer into its transcript instead of calling reply – nothing reaches the phone
    const main = await notification('notifications/claude/channel', p => (p.meta as Record<string, string>)?.message_id === 'quick-4')
    expect(String(main.content)).toContain('[The quick session did not answer]')
    // A late hand-over does not send it a second time
    expect(await workerTool('escalate', { message_id: 'quick-4' })).toContain('Unknown message_id')
    ws.close()
  })

  test('the main session later gets what the quick session said in the same conversation', async () => {
    const { ws } = await openSocket()
    const conv = 'c-20261215-0d0d0d0d'
    const send = (id: string, text: string, turn: string): void =>
      ws.send(JSON.stringify({ id, text, source: 'iphone', mode: 'General', conversation: conv, turn_id: turn }))
    const poll = worker('/next')
    await Bun.sleep(POLL_MS)
    send('qc-1', 'Is this breaker safe to reset?', 'p-qc0001')
    await notification('notifications/claude/channel', p => (p.meta as Record<string, string>)?.message_id === 'qc-1')
    send('qc-2', 'Tell me a joke about cats', 'p-qc0002')
    expect(((await (await poll).json()) as { meta: Record<string, string> }).meta.message_id).toBe('qc-2')
    expect(await workerTool('reply', { text: 'A cat walks into a fuse box.', reply_to: 'qc-2' })).toContain('sent')
    send('qc-3', 'Is this outlet safe to touch?', 'p-qc0003')
    const main = await notification('notifications/claude/channel', p => (p.meta as Record<string, string>)?.message_id === 'qc-3')
    expect(String(main.content)).toContain('A cat walks into a fuse box.')
    ws.close()
  })
})

describe('Brute-force protection', () => {
  test(`locked after ${AUTH_ATTEMPTS} wrong tokens`, async () => {
    const attempts = Array.from({ length: AUTH_ATTEMPTS }, () =>
      fetch(`${BASE}/api/status`, { headers: { Authorization: 'Bearer wrong' } }))
    await Promise.all(attempts)
    const locked = await fetch(`${BASE}/api/status`, { headers: { Authorization: `Bearer ${state.token}` } })
    expect(locked.status).toBe(HTTP_TOO_MANY)
  })
})

describe('Lifecycle', () => {
  test('process ends when Claude Code closes the connection (no orphaned port)', async () => {
    proc.stdin.end()
    const code = await Promise.race([proc.exited, Bun.sleep(WAIT_MS).then(() => 'timeout')])
    expect(code).toBe(0)
  })
})
