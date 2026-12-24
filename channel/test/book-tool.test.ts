/**
 * books_list: what Claude reads out for "what books do I have?"
 */

import { describe, expect, test } from 'bun:test'
import { booksSummary } from '../lib/book-tool.ts'
import type { Book } from '../lib/books.ts'

const chapter = (audio?: string, held?: boolean) => ({ title: 'Ch', chars: 100, ...(audio ? { audio } : {}), ...(held ? { held } : {}) })
const base = { sha256: 'x', added: '2026-12-21T10:00:00.000Z' }

describe('books summary for Claude', () => {
  test('no books says so', () => {
    expect(booksSummary([], true)).toBe('There are no audiobooks yet.')
  })

  test('a server that cannot make books says why', () => {
    expect(booksSummary([], false)).toBe('Audiobooks need the Linux server.')
  })

  test('each book: title, author, chapters ready, held, where the user is', () => {
    const books: Book[] = [
      { ...base, id: 'b-000000000001', title: 'Trailer Park Elves', author: 'Charlie Pulsipher', status: 'ready',
        chapters: [chapter('000.mp3'), chapter('001.mp3'), chapter(undefined, true)],
        position: { chapter: 1, seconds: 30, updated: '2026-12-21T11:00:00.000Z' } },
      { ...base, id: 'b-000000000002', title: 'From Blood and Ash', status: 'rendering', progress: 42,
        chapters: [chapter('000.mp3'), chapter()] },
      { ...base, id: 'b-000000000003', title: 'Dune', status: 'failed', error: 'No text in this PDF', chapters: [] },
    ]
    expect(booksSummary(books, true)).toBe([
      '- Trailer Park Elves by Charlie Pulsipher: 2 of 3 chapters ready to play, 1 held back; listening at chapter 2',
      '- From Blood and Ash: 1 of 2 chapters ready to play; being read aloud now (42 %)',
      '- Dune: 0 of 0 chapters ready to play; stopped: No text in this PDF',
    ].join('\n'))
  })
})
