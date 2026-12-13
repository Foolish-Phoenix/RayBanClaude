/**
 * Code mode: projects Claude builds on the server ("Hey Balaur, new code project").
 *
 * Each project is a folder under one root (CODE_DIR, default ~/Balaur Projects) with a SUMMARY.md that Claude keeps
 * up to date and a .balaur.json the channel writes ({ phoneCopy, created, updated }). The manifest lists the files the
 * iPhone copies (path, size, sha256) – build junk, dotfiles and symlinks are left out, and file paths asked for by the
 * app are resolved so they can never leave the project.
 */

import { createHash } from 'crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync, type Dirent } from 'fs'
import { homedir } from 'os'
import { join, resolve, sep } from 'path'
import {
  MAX_CODE_FILE_BYTES, MAX_CODE_FILES, MAX_CODE_PROJECT_BYTES, MAX_SUMMARY_CHARS, PROJECT_META_FILE, PROJECT_SUMMARY_FILE,
  PROJECT_SUMMARY_LINE_CHARS,
} from './constants.ts'
import { MULTI_SPACE, PROJECT_NAME, SKIPPED_CODE_ENTRY } from './patterns.ts'

const PATH_JOIN = '/'
const JSON_INDENT = 2
const HEADING_MARK = '#'

export const DEFAULT_CODE_DIR = join(homedir(), 'Balaur Projects')

export function codeRoot(env: Readonly<Record<string, string | undefined>>): string {
  const configured = env.CODE_DIR?.trim()
  return configured ? resolve(configured) : DEFAULT_CODE_DIR
}

export interface ProjectMeta {
  readonly phoneCopy: boolean
  readonly created: string
  readonly updated: string
}

export interface ManifestFile {
  readonly path: string
  readonly size: number
  readonly sha256: string
}

export interface Manifest {
  readonly project: string
  readonly phoneCopy: boolean
  readonly tooBig: boolean
  readonly summary: string
  readonly updated: string
  readonly files: readonly ManifestFile[]
}

export interface ProjectInfo {
  readonly name: string
  readonly firstLine: string
  readonly updated: string
  readonly phoneCopy: boolean
}

/** Allowlisted project name, or null. Example: "  Tip   Calc " → "Tip Calc"; "../etc" → null. */
export function cleanProjectName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const name = raw.replace(MULTI_SPACE, ' ').trim()
  return PROJECT_NAME.test(name) ? name : null
}

const sameName = (a: string, b: string): boolean => a.toLocaleLowerCase() === b.toLocaleLowerCase()

function projectDirs(root: string): readonly string[] {
  if (!existsSync(root)) return []
  return readdirSync(root, { withFileTypes: true })
    .filter(d => d.isDirectory() && cleanProjectName(d.name) === d.name && existsSync(join(root, d.name, PROJECT_META_FILE)))
    .map(d => d.name)
}

/** The stored name of a project (matched case-insensitively), or null */
export function findProject(root: string, rawName: string): string | null {
  const name = cleanProjectName(rawName)
  if (!name) return null
  return projectDirs(root).find(d => sameName(d, name)) ?? null
}

function metaPath(root: string, name: string): string {
  return join(root, name, PROJECT_META_FILE)
}

function writeMeta(root: string, name: string, meta: ProjectMeta): void {
  writeFileSync(metaPath(root, name), `${JSON.stringify(meta, null, JSON_INDENT)}\n`)
}

function readMeta(root: string, name: string): ProjectMeta {
  const fallback: ProjectMeta = { phoneCopy: true, created: '', updated: '' }
  try {
    const raw: unknown = JSON.parse(readFileSync(metaPath(root, name), 'utf8'))
    const m = (raw && typeof raw === 'object' ? raw : {}) as Readonly<Record<string, unknown>>
    return {
      phoneCopy: m.phoneCopy !== false,
      created: typeof m.created === 'string' ? m.created : '',
      updated: typeof m.updated === 'string' ? m.updated : '',
    }
  } catch {
    return fallback
  }
}

function starterSummary(name: string): string {
  return [
    `# ${name}`, '', 'New project – nothing built yet.', '',
    '## How to run', '', '## Current state', '', '## Last change', '', '## Next steps', '',
  ].join('\n')
}

/** Make a new project folder with SUMMARY.md and .balaur.json */
export function createProject(root: string, rawName: string, now: Date): { readonly name: string; readonly path: string } {
  const name = cleanProjectName(rawName)
  if (!name) throw new Error('The project name may only contain letters, digits, spaces, _ and - (up to 40 characters)')
  const existing = findProject(root, name) ?? (existsSync(join(root, name)) ? name : null)
  if (existing) throw new Error(`A project called “${existing}” already exists`)
  const path = join(resolve(root), name)
  mkdirSync(path, { recursive: true })
  writeFileSync(join(path, PROJECT_SUMMARY_FILE), starterSummary(name))
  const stamp = now.toISOString()
  writeMeta(root, name, { phoneCopy: true, created: stamp, updated: stamp })
  return { name, path }
}

/** Mark a project as changed; optionally switch the phone copy on or off */
export function touchProject(root: string, name: string, now: Date, phoneCopy?: boolean): ProjectMeta {
  const old = readMeta(root, name)
  const meta: ProjectMeta = { phoneCopy: phoneCopy ?? old.phoneCopy, created: old.created, updated: now.toISOString() }
  writeMeta(root, name, meta)
  return meta
}

function readSummary(root: string, name: string): string {
  try {
    return readFileSync(join(root, name, PROJECT_SUMMARY_FILE), 'utf8').slice(0, MAX_SUMMARY_CHARS)
  } catch {
    return ''
  }
}

function summaryLine(summary: string): string {
  const line = summary.split('\n').map(l => l.trim()).find(l => l && !l.startsWith(HEADING_MARK)) ?? ''
  return line.length > PROJECT_SUMMARY_LINE_CHARS ? `${line.slice(0, PROJECT_SUMMARY_LINE_CHARS)}…` : line
}

/** All projects, newest first */
export function listProjects(root: string): readonly ProjectInfo[] {
  return projectDirs(root)
    .map(name => {
      const meta = readMeta(root, name)
      return { name, firstLine: summaryLine(readSummary(root, name)), updated: meta.updated, phoneCopy: meta.phoneCopy }
    })
    .sort((a, b) => b.updated.localeCompare(a.updated))
}

interface Found { readonly rel: string; readonly abs: string; readonly size: number }

/** Every regular file of a project (relative paths with /), without skipped entries and symlinks */
function walk(dir: string, prefix: string): readonly Found[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((d: Dirent) => !SKIPPED_CODE_ENTRY.test(d.name) && !d.isSymbolicLink())
    .flatMap((d: Dirent): readonly Found[] => {
      const abs = join(dir, d.name)
      const rel = prefix ? `${prefix}${PATH_JOIN}${d.name}` : d.name
      if (d.isDirectory()) return walk(abs, rel)
      return d.isFile() ? [{ rel, abs, size: lstatSync(abs).size }] : []
    })
}

const hashFile = (abs: string): string => createHash('sha256').update(readFileSync(abs)).digest('hex')

/** What the iPhone should hold for one project */
export function buildManifest(root: string, name: string): Manifest {
  const meta = readMeta(root, name)
  const base = { project: name, phoneCopy: meta.phoneCopy, summary: readSummary(root, name), updated: meta.updated }
  if (!meta.phoneCopy) return { ...base, tooBig: false, files: [] }
  const found = walk(join(root, name), '').filter(f => f.size <= MAX_CODE_FILE_BYTES)
  const total = found.reduce((sum, f) => sum + f.size, 0)
  if (found.length > MAX_CODE_FILES || total > MAX_CODE_PROJECT_BYTES) return { ...base, tooBig: true, files: [] }
  return { ...base, tooBig: false, files: found.map(f => ({ path: f.rel, size: f.size, sha256: hashFile(f.abs) })) }
}

/** Absolute path of a project file the app may download, or null (outside, skipped, a symlink or not a file) */
export function resolveProjectFile(root: string, name: string, relPath: string): string | null {
  const segments = relPath.split(PATH_JOIN)
  if (!relPath || segments.some(s => !s || s === '.' || s === '..' || SKIPPED_CODE_ENTRY.test(s))) return null
  try {
    const projectDir = realpathSync(join(root, name))
    const candidate = join(projectDir, ...segments)
    const real = realpathSync(candidate)
    if (real !== candidate || !real.startsWith(projectDir + sep)) return null
    const st = lstatSync(real)
    return st.isFile() && st.size <= MAX_CODE_FILE_BYTES ? real : null
  } catch {
    return null
  }
}
