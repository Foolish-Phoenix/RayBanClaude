/**
 * books_list: Claude's read-only look at the audiobooks ("what books do I have?"). Titles, chapters ready, held back,
 * where the user is listening, and whether a book is being read aloud or stopped – nothing it can change.
 */

import type { Book } from './books.ts'

export const BOOK_TOOLS = [
  {
    name: 'books_list',
    description: 'List the audiobooks in the Books tab / Balaur Books app: title, author, chapters ready to play, '
      + 'chapters held back, where the user is listening, and whether a book is being read aloud or stopped. '
      + 'For "what books do I have?", "how far is my book?", "which chapter am I on?". Read-only.',
    inputSchema: { type: 'object', properties: {} },
  },
] as const

const NO_BOOKS = 'There are no audiobooks yet.'
const NOT_LINUX = 'Audiobooks need the Linux server.'

function stateNote(book: Book): string | null {
  if (book.status === 'failed') return `stopped: ${book.error ?? 'unknown reason'}`
  if (book.status === 'ready') return null
  return book.progress === undefined ? 'being read aloud now' : `being read aloud now (${book.progress} %)`
}

function bookLine(book: Book): string {
  const ready = book.chapters.filter(c => c.audio !== undefined).length
  const held = book.chapters.filter(c => c.held === true).length
  const parts = [
    `${ready} of ${book.chapters.length} chapters ready to play`,
    ...(held ? [`${held} held back`] : []),
  ].join(', ')
  const notes = [
    ...(book.position ? [`listening at chapter ${book.position.chapter + 1}`] : []),
    ...[stateNote(book)].filter((n): n is string => n !== null),
  ]
  const by = book.author ? ` by ${book.author}` : ''
  return `- ${book.title}${by}: ${[parts, ...notes].join('; ')}`
}

/** The text Claude gets: one line per book, newest first as the list comes */
export function booksSummary(books: readonly Book[], available: boolean): string {
  if (!available) return NOT_LINUX
  return books.length ? books.map(bookLine).join('\n') : NO_BOOKS
}
