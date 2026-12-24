/**
 * Code mode: project folders, names, metadata, the manifest sent to the phone and safe file lookups.
 */

import { describe, expect, test } from 'bun:test'
import { createHash } from 'crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, resolve } from 'path'
import {
  allManifests, buildManifest, cleanProjectName, codeRoot, createProject, findProject, listProjects, resolveProjectFile, touchProject,
} from '../lib/code-projects.ts'

const freshRoot = (): string => mkdtempSync(join(tmpdir(), 'code-'))
const NOW = new Date('2026-12-13T10:00:00.000Z')
const LATER = new Date('2026-12-13T11:00:00.000Z')
const sha = (text: string | Buffer): string => createHash('sha256').update(text).digest('hex')

function put(root: string, rel: string, content: string | Buffer): void {
  const path = join(root, rel)
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content)
}

describe('project names', () => {
  test('cleans spaces and keeps the allowlist', () => {
    expect(cleanProjectName('  Tip   Calc ')).toBe('Tip Calc')
    expect(cleanProjectName('Spiel_2-b')).toBe('Spiel_2-b')
  })

  test('rejects unsafe or too long names', () => {
    expect(cleanProjectName('../etc')).toBeNull()
    expect(cleanProjectName('.hidden')).toBeNull()
    expect(cleanProjectName('a'.repeat(41))).toBeNull()
    expect(cleanProjectName(42)).toBeNull()
    expect(cleanProjectName('')).toBeNull()
  })

  test('the root defaults to ~/Balaur Projects and follows CODE_DIR', () => {
    expect(codeRoot({})).toEndWith('Balaur Projects')
    expect(codeRoot({ CODE_DIR: '/srv/code' })).toBe(resolve('/srv/code')) // Windows: D:\srv\code
  })
})

describe('creating, finding and listing projects', () => {
  test('creates the folder with a starter summary and metadata', () => {
    const root = freshRoot()
    const made = createProject(root, 'Tip Calc', NOW)
    expect(made.name).toBe('Tip Calc')
    expect(made.path).toBe(join(root, 'Tip Calc'))
    expect(readFileSync(join(made.path, 'SUMMARY.md'), 'utf8')).toContain('# Tip Calc')
    const meta = JSON.parse(readFileSync(join(made.path, '.balaur.json'), 'utf8'))
    expect(meta).toEqual({ phoneCopy: true, created: NOW.toISOString(), updated: NOW.toISOString() })
  })

  test('refuses a duplicate that differs only by case or spaces', () => {
    const root = freshRoot()
    createProject(root, 'Tip Calc', NOW)
    expect(() => createProject(root, 'tip  calc', NOW)).toThrow(/already exists/)
  })

  test('refuses an invalid name', () => {
    expect(() => createProject(freshRoot(), '../x', NOW)).toThrow()
  })

  test('finds a project case-insensitively', () => {
    const root = freshRoot()
    createProject(root, 'Tip Calc', NOW)
    expect(findProject(root, 'TIP CALC')).toBe('Tip Calc')
    expect(findProject(root, 'Other')).toBeNull()
    expect(findProject(join(root, 'missing'), 'Tip Calc')).toBeNull()
  })

  test('lists newest first with the first summary line', () => {
    const root = freshRoot()
    createProject(root, 'Old', NOW)
    createProject(root, 'New', NOW)
    writeFileSync(join(root, 'New', 'SUMMARY.md'), '# New\n\nA dice roller for game night.\n')
    touchProject(root, 'New', LATER)
    const list = listProjects(root)
    expect(list.map(p => p.name)).toEqual(['New', 'Old'])
    expect(list[0]?.firstLine).toBe('A dice roller for game night.')
    expect(list[0]?.updated).toBe(LATER.toISOString())
    expect(list[0]?.phoneCopy).toBe(true)
  })

  test('touch updates the time and the phone copy flag', () => {
    const root = freshRoot()
    createProject(root, 'Tip Calc', NOW)
    const meta = touchProject(root, 'Tip Calc', LATER, false)
    expect(meta).toEqual({ phoneCopy: false, created: NOW.toISOString(), updated: LATER.toISOString() })
    expect(touchProject(root, 'Tip Calc', LATER).phoneCopy).toBe(false)
  })
})

describe('manifest', () => {
  function sample(): { root: string; dir: string } {
    const root = freshRoot()
    const { path: dir } = createProject(root, 'Game', NOW)
    put(dir, 'index.html', '<h1>hi</h1>')
    put(dir, 'js/app.js', 'console.log(1)')
    put(dir, 'node_modules/x.js', 'x')
    put(dir, '.git/HEAD', 'ref')
    put(dir, '.env', 'SECRET=1')
    put(dir, '__pycache__/a.pyc', 'pyc')
    symlinkSync('/etc', join(dir, 'secrets'))
    return { root, dir }
  }

  test('lists real project files with size and sha256, skipping junk and symlinks', () => {
    const { root } = sample()
    const m = buildManifest(root, 'Game')
    const paths = m.files.map(f => f.path).sort()
    expect(paths).toEqual(['.balaur.json', 'SUMMARY.md', 'index.html', 'js/app.js'])
    const app = m.files.find(f => f.path === 'js/app.js')
    expect(app).toEqual({ path: 'js/app.js', size: 14, sha256: sha('console.log(1)') })
    expect(m.project).toBe('Game')
    expect(m.phoneCopy).toBe(true)
    expect(m.tooBig).toBe(false)
    expect(m.summary).toContain('# Game')
    expect(m.updated).toBe(NOW.toISOString())
  })

  test('leaves out a file over 2 MB but keeps the rest', () => {
    const { root, dir } = sample()
    put(dir, 'big.bin', Buffer.alloc(3 * 1_048_576))
    const m = buildManifest(root, 'Game')
    expect(m.files.map(f => f.path)).not.toContain('big.bin')
    expect(m.files.map(f => f.path)).toContain('index.html')
  })

  test('a Python virtual environment and Rust target folder are skipped, and cannot be downloaded', () => {
    const { root, dir } = sample()
    put(dir, 'venv/pyvenv.cfg', 'home = /usr/bin')
    Array.from({ length: 600 }, (_, i) => put(dir, `venv/lib/f${i}.py`, 'x'))
    put(dir, 'target/debug/app', 'bin')
    put(dir, 'env/settings.txt', 'kept: no pyvenv.cfg here')
    const m = buildManifest(root, 'Game')
    expect(m.tooBig).toBe(false)
    const paths = m.files.map(f => f.path)
    expect(paths.some(p => p.startsWith('venv/'))).toBe(false)
    expect(paths.some(p => p.startsWith('target/'))).toBe(false)
    expect(paths).toContain('env/settings.txt')
    expect(resolveProjectFile(root, 'Game', 'venv/lib/f1.py')).toBeNull()
    expect(resolveProjectFile(root, 'Game', 'target/debug/app')).toBeNull()
  })

  test('listing every manifest skips a project that fails instead of failing them all', () => {
    const root = freshRoot()
    createProject(root, 'Good', NOW)
    createProject(root, 'Bad', NOW)
    const build = (r: string, name: string) => {
      if (name === 'Bad') throw new Error('EACCES')
      return buildManifest(r, name)
    }
    expect(allManifests(root, build).map(m => m.project)).toEqual(['Good'])
  })

  test('more than 500 files marks the project too big', () => {
    const root = freshRoot()
    const { path: dir } = createProject(root, 'Many', NOW)
    Array.from({ length: 501 }, (_, i) => put(dir, `f/${i}.txt`, 'x'))
    const m = buildManifest(root, 'Many')
    expect(m.tooBig).toBe(true)
    expect(m.files).toEqual([])
  })

  test('server-only projects send no files', () => {
    const { root } = sample()
    touchProject(root, 'Game', LATER, false)
    const m = buildManifest(root, 'Game')
    expect(m.phoneCopy).toBe(false)
    expect(m.tooBig).toBe(false)
    expect(m.files).toEqual([])
  })
})

describe('resolving a file for download', () => {
  test('returns files inside the project only', () => {
    const root = freshRoot()
    const { path: dir } = createProject(root, 'Game', NOW)
    createProject(root, 'Other', NOW)
    put(dir, 'js/app.js', 'x')
    put(dir, 'node_modules/x.js', 'x')
    put(dir, '.env', 'x')
    put(join(root, 'Other'), 'x', 'x')
    symlinkSync('/etc', join(dir, 'secrets'))
    expect(resolveProjectFile(root, 'Game', 'js/app.js')).toBe(realpathSync(join(dir, 'js', 'app.js'))) // macOS: /var → /private/var
    expect(resolveProjectFile(root, 'Game', '../Other/x')).toBeNull()
    expect(resolveProjectFile(root, 'Game', 'secrets/passwd')).toBeNull()
    expect(resolveProjectFile(root, 'Game', 'node_modules/x.js')).toBeNull()
    expect(resolveProjectFile(root, 'Game', '.env')).toBeNull()
    expect(resolveProjectFile(root, 'Game', '')).toBeNull()
    expect(resolveProjectFile(root, 'Game', 'js')).toBeNull()
    expect(resolveProjectFile(root, 'Game', 'missing.txt')).toBeNull()
  })
})
