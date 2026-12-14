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
  MAX_CODE_FILE_BYTES, MAX_CODE_FILES, MAX_CODE_PROJECT_BYTES, MAX_CODE_PROJECT_MB, MAX_SUMMARY_CHARS, PROJECT_META_FILE, PROJECT_SUMMARY_FILE,
  PROJECT_SUMMARY_LINE_CHARS,
} from './constants.ts'
import { MULTI_SPACE, PROJECT_NAME, SKIPPED_CODE_ENTRY } from './patterns.ts'

const PATH_JOIN = '/'
const JSON_INDENT = 2
const HEADING_MARK = '#'
const VENV_MARKER = 'pyvenv.cfg'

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

/** A Python virtual environment (any folder name): it holds a pyvenv.cfg */
const isVirtualEnv = (dir: string): boolean => existsSync(join(dir, VENV_MARKER))

/**
 * Every regular file of a project (relative paths with /), without skipped entries, virtual environments and symlinks.
 * Stops early once more than MAX_CODE_FILES files were seen (budget.seen) – the project is too big for the phone anyway.
 */
function walk(dir: string, prefix: string, budget: { seen: number }): readonly Found[] {
  if (budget.seen > MAX_CODE_FILES || isVirtualEnv(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter((d: Dirent) => !SKIPPED_CODE_ENTRY.test(d.name) && !d.isSymbolicLink())
    .flatMap((d: Dirent): readonly Found[] => {
      if (budget.seen > MAX_CODE_FILES) return []
      const abs = join(dir, d.name)
      const rel = prefix ? `${prefix}${PATH_JOIN}${d.name}` : d.name
      if (d.isDirectory()) return walk(abs, rel, budget)
      if (!d.isFile()) return []
      budget.seen += 1
      return [{ rel, abs, size: lstatSync(abs).size }]
    })
}

const hashFile = (abs: string): string => createHash('sha256').update(readFileSync(abs)).digest('hex')

/** What the iPhone should hold for one project */
export function buildManifest(root: string, name: string): Manifest {
  const meta = readMeta(root, name)
  const base = { project: name, phoneCopy: meta.phoneCopy, summary: readSummary(root, name), updated: meta.updated }
  if (!meta.phoneCopy) return { ...base, tooBig: false, files: [] }
  const budget = { seen: 0 }
  const found = walk(join(root, name), '', budget).filter(f => f.size <= MAX_CODE_FILE_BYTES)
  const total = found.reduce((sum, f) => sum + f.size, 0)
  if (budget.seen > MAX_CODE_FILES || total > MAX_CODE_PROJECT_BYTES) return { ...base, tooBig: true, files: [] }
  return { ...base, tooBig: false, files: found.map(f => ({ path: f.rel, size: f.size, sha256: hashFile(f.abs) })) }
}

/** Absolute path of a project file the app may download, or null (outside, skipped, a symlink or not a file) */
export function resolveProjectFile(root: string, name: string, relPath: string): string | null {
  const segments = relPath.split(PATH_JOIN)
  if (!relPath || segments.some(s => !s || s === '.' || s === '..' || SKIPPED_CODE_ENTRY.test(s))) return null
  try {
    const projectDir = realpathSync(join(root, name))
    const candidate = join(projectDir, ...segments)
    const folders = segments.slice(0, -1).map((_, i) => join(projectDir, ...segments.slice(0, i + 1)))
    if (folders.some(isVirtualEnv)) return null
    const real = realpathSync(candidate)
    if (real !== candidate || !real.startsWith(projectDir + sep)) return null
    const st = lstatSync(real)
    return st.isFile() && st.size <= MAX_CODE_FILE_BYTES ? real : null
  } catch {
    return null
  }
}

/** Every project's manifest for the app; a project that cannot be read is logged by the caller's builder and left out */
export function allManifests(root: string, build: (root: string, name: string) => Manifest = buildManifest): readonly Manifest[] {
  return listProjects(root).flatMap(p => {
    try {
      return [build(root, p.name)]
    } catch {
      return []
    }
  })
}

// ── The code_project tool ───────────────────────────────────────────────────────
export const CODE_PROJECT_TOOL = {
  name: 'code_project',
  description: 'Code mode projects on this server (see the handbook\'s CODE MODE section). create: a new project folder (ask the user for the name first); '
    + 'open: continue a project from its SUMMARY.md; list: all projects; sync: after every change – sends the new files to the phone '
    + '(phone_copy: false keeps the project on the server only). Without name, sync uses the open project.',
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['create', 'open', 'list', 'sync'] },
      name: { type: 'string', description: 'Project name, e.g. "Tip Calc" (letters, digits, spaces, _ and -)' },
      phone_copy: { type: 'boolean', description: 'sync only: false = keep it on the server only, true = copy it to the phone again' },
    },
    required: ['action'],
  },
} as const

type CodeArgs = Readonly<Record<string, unknown>>

/** The code_project tool; current() is the project opened last */
export type CodeToolHandler = ((args: CodeArgs) => string) & { readonly current: () => string | null }

/** The code_project tool with its "current project" (kept in memory only); onSync sends a manifest to the app */
export function codeToolHandler(root: string, onSync: (manifest: Manifest) => void, now: () => Date): CodeToolHandler {
  const state: { current: string | null } = { current: null }

  const existing = (raw: unknown): string => {
    const name = typeof raw === 'string' ? findProject(root, raw) : null
    if (!name) throw new Error(`There is no project called “${String(raw ?? '')}” – code_project list shows them`)
    return name
  }

  const sync = (name: string, phoneCopy?: boolean): Manifest => {
    touchProject(root, name, now(), phoneCopy)
    const manifest = buildManifest(root, name)
    onSync(manifest)
    return manifest
  }

  const actions: Readonly<Record<string, (args: CodeArgs) => string>> = {
    create(args) {
      const made = createProject(root, String(args.name ?? ''), now())
      state.current = made.name
      onSync(buildManifest(root, made.name))
      return `Created “${made.name}” at ${made.path}. Work only inside this folder, keep SUMMARY.md up to date and call code_project sync after each change.`
    },
    open(args) {
      const name = existing(args.name)
      state.current = name
      return `Opened “${name}” at ${join(root, name)}.\n\n${readSummary(root, name)}`
    },
    list() {
      const projects = listProjects(root)
      if (!projects.length) return 'There are no code projects yet.'
      return projects.map(p => `${p.name}${p.phoneCopy ? '' : ' (server only)'}: ${p.firstLine || 'no summary yet'}`).join('\n')
    },
    sync(args) {
      const name = args.name === undefined ? state.current : existing(args.name)
      if (!name) throw new Error('No project is open – pass name')
      state.current = name
      const manifest = sync(name, typeof args.phone_copy === 'boolean' ? args.phone_copy : undefined)
      if (!manifest.phoneCopy) return `Synced “${name}” (kept on the server only).`
      if (manifest.tooBig) return `Synced “${name}”, but it is too big for the phone (over ${MAX_CODE_FILES} files or ${MAX_CODE_PROJECT_MB} MB) – it stays on the server.`
      return `Synced “${name}” (${manifest.files.length} files to the phone).`
    },
  }

  const handle = (args: CodeArgs): string => {
    const action = typeof args.action === 'string' ? actions[args.action] : undefined
    if (!action) throw new Error('action must be create, open, list or sync')
    return action(args)
  }
  return Object.assign(handle, { current: () => state.current })
}
