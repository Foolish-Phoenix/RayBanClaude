/**
 * Running a photo edit: reads the photo's size, then runs ImageMagick (and Real-ESRGAN for "enhance") as plain
 * argument lists – no shell. Only photos inside Balaur's inbox or edits folder can be edited; results go into the
 * edits folder, which keeps them for the history period.
 */

import { readdirSync, realpathSync, rmSync, statSync } from 'fs'
import { extname, isAbsolute, join, sep } from 'path'
import * as C from './constants.ts'
import { IDENTIFY_SIZE } from './patterns.ts'
import { magickCommand, orientedSize, planEdit, realesrganCommand, type Step } from './photo-edit.ts'

export interface RunResult { readonly ok: boolean; readonly stdout: string; readonly detail?: string }
/** Runs one program with its arguments; never throws (a missing program is ok: false) */
/** Runs a program; `stdin` (optional) is written to its standard input, `cwd` (optional) is its working folder */
export type Runner = (cmd: readonly string[], timeoutMs: number, stdin?: string, cwd?: string) => Promise<RunResult>

/** ImageMagick 7 has one `magick` program; ImageMagick 6 (Ubuntu's apt package) has `convert` and `identify` */
export interface MagickCommands {
  /** Program for edits: input, operators, output */
  readonly magick: string
  /** Program (and first argument) that reads the size */
  readonly identify: readonly string[]
}

export interface EditDeps extends MagickCommands {
  readonly realesrgan: string
  readonly editsDir: string
  readonly hasRealesrgan: () => boolean
  /** File name for this edit's result, without extension */
  readonly name: () => string
  readonly run: Runner
}

export interface EditResult {
  readonly output: string
  /** How "enhance" was done: not asked for, by Real-ESRGAN, or by ImageMagick because Real-ESRGAN was missing or failed */
  readonly enhanced: 'none' | 'realesrgan' | 'fallback'
}

const PHOTO_EXT: readonly string[] = ['.jpg', '.jpeg', '.png', '.heic', '.webp']
const NOT_ALLOWED = 'Only photos Balaur took or edited can be edited'
const READ_FAILED = 'Could not read the photo'
const EDIT_FAILED = 'Editing the photo failed'
/** Without Real-ESRGAN: enlarge the same 4× and sharpen a little */
const FALLBACK_OPS: readonly string[] = ['-resize', `${C.ENHANCE_SCALE * C.PERCENT}%`, '-unsharp', '0x1']

export const spawnRunner: Runner = async (cmd, timeoutMs, stdin, cwd) => {
  try {
    const input = stdin === undefined ? 'ignore' : Buffer.from(stdin)
    const proc = Bun.spawn([...cmd], { stdin: input, stdout: 'pipe', stderr: 'pipe', ...(cwd ? { cwd } : {}) })
    const timer = setTimeout(() => proc.kill(), timeoutMs)
    const [code, stdout, stderr] = await Promise.all([
      proc.exited, new Response(proc.stdout).text(), new Response(proc.stderr).text(),
    ])
    clearTimeout(timer)
    return { ok: code === 0, stdout, detail: stderr.slice(0, C.MAX_PROGRAM_ERROR_CHARS) }
  } catch (e) {
    return { ok: false, stdout: '', detail: e instanceof Error ? e.message : String(e) }
  }
}

const IM7 = 'magick'
const IM6_CONVERT = 'convert'
const IM6_IDENTIFY = 'identify'

/** MAGICK_BIN (ImageMagick 7) if set, else `magick` if installed, else ImageMagick 6's `convert`/`identify` */
export function findMagick(magickBin: string | undefined, which: (cmd: string) => string | null): MagickCommands {
  const bin = magickBin?.trim()
  if (bin) return { magick: bin, identify: [bin, IM6_IDENTIFY] }
  const im6 = !which(IM7) && which(IM6_CONVERT) && which(IM6_IDENTIFY)
  return im6 ? { magick: IM6_CONVERT, identify: [IM6_IDENTIFY] } : { magick: IM7, identify: [IM7, IM6_IDENTIFY] }
}

async function must(deps: EditDeps, cmd: readonly string[], timeoutMs: number, failure: string): Promise<string> {
  const result = await deps.run(cmd, timeoutMs)
  if (!result.ok) throw new Error(failure)
  return result.stdout
}

/** Edits the photo; the result is a JPEG in the edits folder */
export async function runEdit(input: string, steps: readonly Step[], deps: EditDeps): Promise<EditResult> {
  const info = await must(deps, [...deps.identify, '-format', '%w %h %[orientation]', `${input}[0]`], C.MAGICK_TIMEOUT_MS, READ_FAILED)
  const size = IDENTIFY_SIZE.exec(info.trim())
  if (!size) throw new Error(READ_FAILED)
  const plan = planEdit(steps, orientedSize(Number(size[1]), Number(size[2]), size[3] ?? ''))
  const name = deps.name()
  const output = join(deps.editsDir, `${name}.jpg`)
  if (!plan.enhance) {
    await must(deps, magickCommand(deps.magick, input, plan.finishOps, output), C.MAGICK_TIMEOUT_MS, EDIT_FAILED)
    return { output, enhanced: 'none' }
  }
  const cropped = join(deps.editsDir, `${name}-crop.png`)
  const big = join(deps.editsDir, `${name}-big.png`)
  try {
    // Upright and cropped first – Real-ESRGAN ignores the camera's orientation and has less to do on a crop
    await must(deps, magickCommand(deps.magick, input, plan.cropOps, cropped), C.MAGICK_TIMEOUT_MS, EDIT_FAILED)
    const upscaled = deps.hasRealesrgan() && (await deps.run(realesrganCommand(deps.realesrgan, cropped, big), C.ENHANCE_TIMEOUT_MS)).ok
    if (upscaled) {
      await must(deps, magickCommand(deps.magick, big, plan.finishOps, output), C.MAGICK_TIMEOUT_MS, EDIT_FAILED)
      return { output, enhanced: 'realesrgan' }
    }
    await must(deps, magickCommand(deps.magick, cropped, [...FALLBACK_OPS, ...plan.finishOps], output), C.MAGICK_TIMEOUT_MS, EDIT_FAILED)
    return { output, enhanced: 'fallback' }
  } finally {
    [cropped, big].forEach(file => rmSync(file, { force: true }))
  }
}

const realOrUndefined = (path: string): string | undefined => {
  try {
    return realpathSync(path)
  } catch {
    return undefined
  }
}

/** The photo Claude named, if it is an image inside one of the folders (after following links) – otherwise an error */
export function resolvePhoto(raw: unknown, roots: readonly string[]): string {
  const path = typeof raw === 'string' && isAbsolute(raw) ? realOrUndefined(raw) : undefined
  const inside = (root: string): boolean => {
    const real = realOrUndefined(root)
    return !!real && !!path && path.startsWith(real + sep)
  }
  if (!path || !PHOTO_EXT.includes(extname(path).toLowerCase()) || !roots.some(inside)) throw new Error(NOT_ALLOWED)
  return path
}

const photosIn = (dir: string): { path: string; mtime: number }[] => {
  try {
    return readdirSync(dir)
      .filter(name => PHOTO_EXT.includes(extname(name).toLowerCase()))
      .map(name => join(dir, name))
      .map(path => ({ path, mtime: statSync(path).mtimeMs }))
  } catch {
    return []
  }
}

/** The newest photo in the folder (the one just taken), or undefined */
export function latestPhoto(dir: string): string | undefined {
  return photosIn(dir).reduce<{ path: string; mtime: number } | undefined>(
    (best, photo) => (!best || photo.mtime > best.mtime ? photo : best), undefined)?.path
}

/** Removes edits older than the history period */
export function pruneEdits(dir: string, now: number): void {
  const cutoff = now - C.HISTORY_DAYS * C.MS_PER_DAY
  photosIn(dir).filter(photo => photo.mtime < cutoff).forEach(photo => rmSync(photo.path, { force: true }))
}
