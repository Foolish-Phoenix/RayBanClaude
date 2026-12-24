/**
 * Voice notes on the server: names, folders, list with summaries, read and append.
 */

import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { cleanNoteFolder, cleanNoteName, listNotes, readNote, saveNote } from '../lib/notes.ts'

const freshRoot = (): string => mkdtempSync(join(tmpdir(), 'notes-'))

describe('note names and folders', () => {
  test('keeps letters, digits, spaces and dashes', () => {
    expect(cleanNoteName('Oak shelf – cut list!')).toBe('Oak shelf cut list')
    expect(cleanNoteName('3/4" screws')).toBe('34 screws')
  })

  test('rejects names without usable characters', () => {
    expect(cleanNoteName('???')).toBeNull()
    expect(cleanNoteName(42)).toBeNull()
  })

  test('folders are relative and may not climb out', () => {
    expect(cleanNoteFolder('garage')).toBe('garage')
    expect(cleanNoteFolder('garage/shelf')).toBe('garage/shelf')
    expect(cleanNoteFolder(undefined)).toBe('')
    expect(cleanNoteFolder('../etc')).toBeNull()
    expect(cleanNoteFolder('/etc')).toBeNull()
    expect(cleanNoteFolder('a/b/c/d')).toBeNull()
  })
})

describe('saving, listing and reading notes', () => {
  test('saves a note as Markdown in its folder', () => {
    const root = freshRoot()
    const saved = saveNote(root, { name: 'Screws', folder: 'garage', text: 'Buy 3/4 inch screws', append: false })
    expect(saved.created).toBe(true)
    expect(readFileSync(join(root, 'garage', 'Screws.md'), 'utf8')).toContain('Buy 3/4 inch screws')
  })

  test('appending adds to the end of an existing note', () => {
    const root = freshRoot()
    saveNote(root, { name: 'Screws', folder: '', text: 'Buy 3/4 inch screws', append: false })
    const again = saveNote(root, { name: 'screws', folder: '', text: 'Also wood glue', append: true })
    expect(again.created).toBe(false)
    const note = readNote(root, 'Screws', undefined)
    expect(note?.text).toContain('Buy 3/4 inch screws')
    expect(note?.text).toContain('Also wood glue')
  })

  test('saving without append under an existing name does not overwrite it', () => {
    const root = freshRoot()
    saveNote(root, { name: 'Gift ideas', folder: '', text: 'Herb garden', append: false })
    const second = saveNote(root, { name: 'Gift ideas', folder: '', text: 'Pottery class', append: false })
    expect(second.name).toBe('Gift ideas 2')
    expect(readNote(root, 'Gift ideas', undefined)?.text).toContain('Herb garden')
  })

  test('the list shows name, folder and the first line as summary', () => {
    const root = freshRoot()
    saveNote(root, { name: 'Screws', folder: 'garage', text: 'Hardware for the oak shelf\nmore', append: false })
    saveNote(root, { name: 'Furnace', folder: '', text: 'Igniter 62 ohms', append: false })
    const list = listNotes(root)
    expect(list.map(n => n.name).sort()).toEqual(['Furnace', 'Screws'])
    const screws = list.find(n => n.name === 'Screws')
    expect(screws?.folder).toBe('garage')
    expect(screws?.summary).toBe('Hardware for the oak shelf')
  })

  test('an empty or missing notes folder lists nothing', () => {
    expect(listNotes(join(freshRoot(), 'missing'))).toEqual([])
  })

  test('reading an unknown note returns nothing', () => {
    expect(readNote(freshRoot(), 'Nope', undefined)).toBeUndefined()
  })
})
