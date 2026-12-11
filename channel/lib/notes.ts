/**
 * Voice notes on the server: "note: buy 3/4 inch screws" is saved as a Markdown file.
 *
 * Notes live under one root folder (NOTES_DIR, default ~/notes), optionally in subfolders the user names
 * ("save it in the garage folder"). Names and folders are allowlisted so a note can never be written outside
 * the root. Claude picks a name from the content when the user gives none.
 */

import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'fs'
import { homedir } from 'os'
import { join, resolve, sep } from 'path'
import {
  FIRST_DUPLICATE_NUMBER, MAX_DUPLICATE_NUMBER, MAX_NOTE_FOLDER_DEPTH, MAX_NOTE_NAME_CHARS, MAX_NOTE_READ_CHARS,
  MAX_NOTE_TEXT_CHARS, MAX_NOTES_LISTED, NOTE_SUMMARY_CHARS,
} from './constants.ts'
import { MULTI_SPACE, NOTE_FILE, NOTE_FOLDER_SEGMENT, NOTE_NAME_DISALLOWED, PATH_SEPARATOR } from './patterns.ts'
import { cleanText } from './validate.ts'

const NOTE_EXT = '.md'
const FOLDER_SEPARATOR = '/'

export const DEFAULT_NOTES_DIR = join(homedir(), 'notes')

export function notesRoot(env: Readonly<Record<string, string | undefined>>): string {
  const configured = env.NOTES_DIR?.trim()
  return configured ? resolve(configured) : DEFAULT_NOTES_DIR
}

export interface NoteInfo {
  readonly name: string
  readonly folder: string
  readonly summary: string
  readonly updated: number
}

export interface Note extends NoteInfo {
  readonly text: string
}

export interface SaveRequest {
  readonly name: string
  readonly folder: string
  readonly text: string
  readonly append: boolean
}

/** File-safe note name, or null. Example: "Oak shelf – cut list!" → "Oak shelf cut list". */
export function cleanNoteName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const name = raw.replace(NOTE_NAME_DISALLOWED, '').replace(MULTI_SPACE, ' ').trim().slice(0, MAX_NOTE_NAME_CHARS).trim()
  return name || null
}

/** Relative folder ("" = the root), or null when it is unsafe. Example: "garage/shelf" ok; "../etc" → null. */
export function cleanNoteFolder(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === '') return ''
  if (typeof raw !== 'string') return null
  const segments = raw.trim().split(FOLDER_SEPARATOR).map(s => s.trim())
  if (segments.length > MAX_NOTE_FOLDER_DEPTH) return null
  return segments.every(s => NOTE_FOLDER_SEGMENT.test(s)) ? segments.join(FOLDER_SEPARATOR) : null
}

/** Absolute path of a note, guaranteed to stay inside the root */
function notePath(root: string, folder: string, name: string): string {
  const base = resolve(root)
  const path = resolve(base, ...folder.split(FOLDER_SEPARATOR).filter(Boolean), `${name}${NOTE_EXT}`)
  if (!path.startsWith(base + sep)) throw new Error('Invalid note location')
  return path
}

const sameName = (a: string, b: string): boolean => a.toLocaleLowerCase() === b.toLocaleLowerCase()

function firstLine(text: string): string {
  const line = text.split('\n').map(l => l.trim()).find(Boolean) ?? ''
  return line.length > NOTE_SUMMARY_CHARS ? `${line.slice(0, NOTE_SUMMARY_CHARS)}…` : line
}

/** All notes, newest first */
function allNotes(root: string): Note[] {
  if (!existsSync(root)) return []
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(f => NOTE_FILE.test(f))
  return files
    .map(file => {
      const parts = file.split(PATH_SEPARATOR)
      const fileName = parts.pop() ?? ''
      const path = join(root, file)
      const text = readFileSync(path, 'utf8')
      return {
        name: fileName.slice(0, -NOTE_EXT.length),
        folder: parts.join(FOLDER_SEPARATOR),
        summary: firstLine(text),
        updated: statSync(path).mtimeMs,
        text,
      }
    })
    .sort((a, b) => b.updated - a.updated)
}

export function listNotes(root: string): NoteInfo[] {
  return allNotes(root)
    .slice(0, MAX_NOTES_LISTED)
    .map(({ name, folder, summary, updated }) => ({ name, folder, summary, updated }))
}

/** A note by name (case-insensitive), optionally only in one folder; the newest match wins */
export function readNote(root: string, name: string, folder: string | undefined): Note | undefined {
  const note = allNotes(root).find(n => sameName(n.name, name) && (folder === undefined || sameName(n.folder, folder)))
  return note && { ...note, text: note.text.slice(0, MAX_NOTE_READ_CHARS) }
}

/** "Gift ideas" is taken → "Gift ideas 2" (the first free number) */
function freeName(root: string, folder: string, name: string): string {
  if (!existsSync(notePath(root, folder, name))) return name
  const numbers = Array.from({ length: MAX_DUPLICATE_NUMBER - FIRST_DUPLICATE_NUMBER + 1 }, (_, i) => i + FIRST_DUPLICATE_NUMBER)
  const free = numbers.find(n => !existsSync(notePath(root, folder, `${name} ${n}`)))
  if (free === undefined) throw new Error('Too many notes with this name')
  return `${name} ${free}`
}

/**
 * Save a note. With `append` the text goes to the end of the existing note of that name (anywhere when no folder
 * is given); otherwise a new note is created, never overwriting one.
 */
export function saveNote(root: string, req: SaveRequest): { readonly name: string; readonly folder: string; readonly created: boolean } {
  const text = cleanText(req.text, MAX_NOTE_TEXT_CHARS)
  if (!text) throw new Error('The note is empty')
  const existing = req.append ? readNote(root, req.name, req.folder || undefined) : undefined
  if (existing) {
    appendFileSync(notePath(root, existing.folder, existing.name), `\n${text}\n`)
    return { name: existing.name, folder: existing.folder, created: false }
  }
  const name = freeName(root, req.folder, req.name)
  const path = notePath(root, req.folder, name)
  mkdirSync(resolve(path, '..'), { recursive: true })
  writeFileSync(path, `${text}\n`)
  return { name, folder: req.folder, created: true }
}

export const NOTE_TOOLS = [
  {
    name: 'note_save',
    description: 'Save a voice note as a file on the server ("note: …", "write down …"). Not for things to remember about the user (use remember). '
      + 'If the user names the note, use that name; otherwise pick a short name from the content (2–4 words). '
      + 'Use folder only when the user says where to save it. Set append to add to an existing note ("add to the screws note").',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Note name, e.g. "Screws" or "Oak shelf cut list"' },
        text: { type: 'string', description: 'The note text, as the user said it (cleaned up)' },
        folder: { type: 'string', description: 'Optional subfolder the user named, e.g. "garage" or "jobs/smith"' },
        append: { type: 'boolean', description: 'Add to the end of the existing note with this name instead of creating a new one' },
      },
      required: ['name', 'text'],
    },
  },
  {
    name: 'notes_list',
    description: 'List the saved notes (name, folder, one-line summary), newest first. For "what notes do I have?" – read out names with a short summary and let the user pick one.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'note_read',
    description: 'Read one note in full, to read it aloud or before adding to it.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'The note name' },
        folder: { type: 'string', description: 'Optional folder, when several notes share the name' },
      },
      required: ['name'],
    },
  },
] as const

type Args = Readonly<Record<string, unknown>>

function requireName(raw: unknown): string {
  const name = cleanNoteName(raw)
  if (!name) throw new Error('name must contain letters or digits')
  return name
}

function requireFolder(raw: unknown): string {
  const folder = cleanNoteFolder(raw)
  if (folder === null) throw new Error('folder may only contain letters, digits, spaces, _ and - (up to three levels, separated by /)')
  return folder
}

const where = (folder: string): string => (folder ? ` in ${folder}` : '')

/** Tool handlers; each returns the text for Claude */
export function noteToolHandlers(root: string): Readonly<Record<string, (args: Args) => string>> {
  return {
    note_save(args) {
      const saved = saveNote(root, { name: requireName(args.name), folder: requireFolder(args.folder), text: String(args.text ?? ''), append: args.append === true })
      return saved.created ? `Saved as “${saved.name}”${where(saved.folder)}.` : `Added to “${saved.name}”${where(saved.folder)}.`
    },
    notes_list() {
      const notes = listNotes(root)
      if (!notes.length) return 'There are no notes yet.'
      return notes.map(n => `- ${n.name}${n.folder ? ` (${n.folder})` : ''}: ${n.summary}`).join('\n')
    },
    note_read(args) {
      const folder = args.folder === undefined ? undefined : requireFolder(args.folder)
      const note = readNote(root, requireName(args.name), folder)
      return note ? `${note.name}${where(note.folder)}:\n${note.text}` : 'No note with that name.'
    },
  }
}
