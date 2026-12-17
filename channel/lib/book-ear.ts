/**
 * Lyra's ear: scripts/book-words.py (faster-whisper on the server's processor) kept running beside the channel. Each
 * take goes to it as a WAV file; it answers with the words it heard. Takes are heard one at a time. Whatever goes wrong
 * – no Python, no faster-whisper, the model still downloading, a hang – the answer is null and the take is judged by
 * its sound alone, as before; after 3 failures the ear stays off until the channel restarts.
 */

import { existsSync, rmSync, writeFileSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import type { Subprocess } from 'bun'
import type { Heard } from './book-words.ts'
import * as C from './constants.ts'

export interface BookEar {
  /** The words heard in a take, or null when the ear cannot tell */
  listen(audio: Buffer): Promise<Heard[] | null>
  /** Has the ear been given up on (it failed 3 times)? */
  gaveUp(): boolean
  stop(): void
}

const SCRIPT = join(import.meta.dir, '..', 'scripts', 'book-words.py')

/** The command that starts the ear: BOOK_WHISPER_PYTHON, else ~/whisper/bin/python; null when off or not installed */
export function earCommand(env: Readonly<Record<string, string | undefined>>, home: string = homedir()): string[] | null {
  if (env.BOOK_WHISPER === 'off') return null
  const python = env.BOOK_WHISPER_PYTHON || join(home, 'whisper', 'bin', 'python')
  return existsSync(python) ? [python, SCRIPT] : null
}

interface Running { proc: Subprocess<'pipe', 'pipe', 'ignore'>, ready: Promise<boolean>, waiting: Map<number, (words: Heard[] | null) => void> }

const cleanWords = (raw: unknown): Heard[] | null =>
  Array.isArray(raw) ? raw.filter((w): w is Heard => typeof w?.word === 'string' && Number.isFinite(w?.start) && Number.isFinite(w?.end))
    .map(w => ({ word: w.word, start: w.start, end: w.end })) : null

/** Starts the ear with `command`; takes are written to `dir` while they are heard. `env` is added to the worker's environment. */
export function startEar(command: string[], dir: string, timeoutMs: number = C.WORD_LISTEN_TIMEOUT_MS, env: Record<string, string> = {}): BookEar {
  const state = { running: null as Running | null, fails: 0, next: 0, queue: Promise.resolve() as Promise<unknown> }
  const fail = (): void => { state.fails += 1 }

  const spawn = (): Running => {
    const proc = Bun.spawn(command, { stdin: 'pipe', stdout: 'pipe', stderr: 'ignore', env: { ...process.env, ...env } })
    const waiting = new Map<number, (words: Heard[] | null) => void>()
    const ready = { resolve: (_: boolean): void => {} }
    const running: Running = { proc, waiting, ready: new Promise<boolean>(resolve => { ready.resolve = resolve }) }
    const answer = (line: string): void => {
      const msg = ((): Record<string, unknown> | null => { try { return JSON.parse(line) } catch { return null } })()
      if (msg?.ready === true) return ready.resolve(true)
      const done = typeof msg?.id === 'number' ? waiting.get(msg.id) : undefined
      done?.(cleanWords(msg?.words))
    }
    const decoder = new TextDecoder()
    const reader = proc.stdout.getReader()
    const pump = async (rest: string): Promise<void> => {
      const { value, done } = await reader.read()
      if (done) return
      const lines = (rest + decoder.decode(value)).split('\n')
      lines.slice(0, -1).filter(Boolean).forEach(answer)
      return pump(lines[lines.length - 1] ?? '')
    }
    void pump('').catch(() => {})
    void proc.exited.then(() => {
      if (state.running === running) { state.running = null; fail() }
      ready.resolve(false)
      waiting.forEach(done => done(null))
    })
    return running
  }

  const hear = async (audio: Buffer): Promise<Heard[] | null> => {
    if (state.fails >= C.EAR_MAX_FAILS) return null
    const running = state.running ?? (state.running = spawn())
    const ready = await Promise.race([running.ready, Bun.sleep(C.EAR_READY_WAIT_MS).then(() => false)])
    if (!ready || state.running !== running) return null
    const id = ++state.next
    const wav = join(dir, `take-${process.pid}-${id}.wav`)
    writeFileSync(wav, audio)
    const heard = new Promise<Heard[] | null>(resolve => {
      const timer = setTimeout(() => {
        // Whisper hangs: start it afresh for the next take
        if (state.running === running) { state.running = null; fail(); running.proc.kill() }
        resolve(null)
      }, timeoutMs)
      running.waiting.set(id, words => { clearTimeout(timer); resolve(words) })
    })
    running.proc.stdin.write(JSON.stringify({ id, wav }) + '\n')
    running.proc.stdin.flush()
    return heard.finally(() => { running.waiting.delete(id); rmSync(wav, { force: true }) })
  }

  return {
    listen(audio) {
      const turn = state.queue.then(() => hear(audio)).catch(() => null)
      state.queue = turn
      return turn
    },
    gaveUp: () => state.fails >= C.EAR_MAX_FAILS,
    stop() {
      const running = state.running
      state.running = null
      running?.proc.kill()
    },
  }
}
