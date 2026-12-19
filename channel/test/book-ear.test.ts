import { describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { earCommand, startEar } from '../lib/book-ear.ts'

const FAKE = [process.execPath, join(import.meta.dir, 'fixtures', 'fake-ear.ts')]
const fresh = (): string => mkdtempSync(join(tmpdir(), 'ear-'))

describe('Lyra\'s ear (Whisper on the server)', () => {
  test('hears the words of each take, one after another', async () => {
    const ear = startEar(FAKE, fresh(), 5000, {})
    const [a, b] = await Promise.all([ear.listen(Buffer.alloc(10)), ear.listen(Buffer.alloc(20))])
    expect(a).toEqual([{ word: 'bytes10', start: 0.5, end: 1 }])
    expect(b).toEqual([{ word: 'bytes20', start: 0.5, end: 1 }])
    ear.stop()
  })

  test('takes handed to it are not left on disk', async () => {
    const dir = fresh()
    const ear = startEar(FAKE, dir, 5000, {})
    await ear.listen(Buffer.alloc(10))
    expect(readdirSync(dir)).toEqual([])
    ear.stop()
  })

  test('a take it cannot hear, a silent worker or a dead one gives null', async () => {
    const error = startEar(FAKE, fresh(), 5000, { FAKE_EAR: 'error' })
    expect(await error.listen(Buffer.alloc(10))).toBeNull()
    error.stop()
    const slow = startEar(FAKE, fresh(), 300, { FAKE_EAR: 'slow' })
    expect(await slow.listen(Buffer.alloc(10))).toBeNull()
    slow.stop()
    const dead = startEar(FAKE, fresh(), 5000, { FAKE_EAR: 'dead' })
    expect(await dead.listen(Buffer.alloc(10))).toBeNull()
    dead.stop()
  })

  test('a worker that keeps dying is given up on, so a book never waits for it', async () => {
    const dead = startEar(FAKE, fresh(), 5000, { FAKE_EAR: 'dead' })
    await [1, 2, 3, 4].reduce<Promise<unknown>>(wait => wait.then(() => dead.listen(Buffer.alloc(10))), Promise.resolve())
    expect(dead.gaveUp()).toBe(true)
    dead.stop()
  })
})

describe('earCommand', () => {
  test('BOOK_WHISPER_PYTHON wins; else ~/whisper/bin/python if it is there; else no ear', () => {
    const script = join(import.meta.dir, '..', 'scripts', 'book-words.py')
    expect(earCommand({ BOOK_WHISPER_PYTHON: process.execPath }, '/nowhere')).toEqual([process.execPath, script])
    expect(earCommand({ BOOK_WHISPER_PYTHON: '/no/such/python' }, '/nowhere')).toBeNull()
    expect(earCommand({}, '/nowhere')).toBeNull()
    expect(existsSync(script)).toBe(true)
  })

  test('BOOK_WHISPER=off turns the ear off', () => {
    expect(earCommand({ BOOK_WHISPER_PYTHON: process.execPath, BOOK_WHISPER: 'off' }, '/nowhere')).toBeNull()
  })
})
