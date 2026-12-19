/**
 * Photo editing on the server: Claude asks for a list of steps, this module checks each one against an allowlist
 * and turns them into argument lists for ImageMagick (`magick`) and Real-ESRGAN (`realesrgan-ncnn-vulkan`).
 * Positions are fractions of the image (0–1) and become pixels here, tracking the image size step by step –
 * so nothing depends on ImageMagick's own expression language, and no step can name a file.
 *
 * Order: without "enhance" the steps run in one ImageMagick pass, as given. With "enhance" the crops run first
 * (less to enhance, detail where it is wanted), then Real-ESRGAN (4×), then every other step on the bigger image.
 */

import { dirname, join } from 'path'
import * as C from './constants.ts'
import { LABEL_TEXT } from './patterns.ts'

export interface Size { readonly width: number; readonly height: number }
interface Area { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

export type Step =
  | { readonly op: 'enhance' }
  | ({ readonly op: 'crop' } & Area)
  | { readonly op: 'rotate'; readonly degrees: number }
  | { readonly op: 'brightness'; readonly amount: number }
  | { readonly op: 'contrast'; readonly amount: number }
  | { readonly op: 'sharpen'; readonly amount: number }
  | { readonly op: 'grayscale' }
  | ({ readonly op: 'blur_area' } & Area)
  | ({ readonly op: 'box'; readonly color: string } & Area)
  | { readonly op: 'label'; readonly text: string; readonly position: 'top' | 'bottom' }
  | { readonly op: 'resize'; readonly max_px: number }

type Raw = Readonly<Record<string, unknown>>

const HALF_TURN = 180
const ROTATIONS: readonly number[] = [90, HALF_TURN, 270]
const LABEL_POSITIONS = { top: 'North', bottom: 'South' } as const
const BOX_COLORS: Readonly<Record<string, string>> = {
  red: '#EF4444', yellow: '#F59E0B', green: '#10B981', blue: '#3B82F6', white: '#FFFFFF', black: '#000000',
}
/** Camera orientations that turn the photo on its side (width and height swap once it is upright) */
const SIDEWAYS: readonly string[] = ['LeftTop', 'RightTop', 'RightBottom', 'LeftBottom']

const num = (raw: unknown, min: number, max: number): number | undefined =>
  typeof raw === 'number' && Number.isFinite(raw) && raw >= min && raw <= max ? raw : undefined

function area(r: Raw): Area | undefined {
  const x = num(r.x, 0, 1)
  const y = num(r.y, 0, 1)
  const w = num(r.w, 0, 1)
  const h = num(r.h, 0, 1)
  if (x === undefined || y === undefined || !w || !h) return undefined
  return x + w <= 1 + C.AREA_EPSILON && y + h <= 1 + C.AREA_EPSILON ? { x, y, w, h } : undefined
}

function adjust(op: 'brightness' | 'contrast'): (r: Raw) => Step | undefined {
  return r => {
    const amount = num(r.amount, -C.ADJUST_LIMIT, C.ADJUST_LIMIT)
    return amount === undefined ? undefined : { op, amount: Math.round(amount) }
  }
}

const PARSERS: Readonly<Record<string, (r: Raw) => Step | undefined>> = {
  enhance: () => ({ op: 'enhance' }),
  grayscale: () => ({ op: 'grayscale' }),
  crop: r => { const a = area(r); return a && { op: 'crop', ...a } },
  blur_area: r => { const a = area(r); return a && { op: 'blur_area', ...a } },
  box: r => {
    const a = area(r)
    const color = typeof r.color === 'string' && Object.hasOwn(BOX_COLORS, r.color) ? r.color : undefined
    return a && color ? { op: 'box', color, ...a } : undefined
  },
  rotate: r => (typeof r.degrees === 'number' && ROTATIONS.includes(r.degrees) ? { op: 'rotate', degrees: r.degrees } : undefined),
  brightness: adjust('brightness'),
  contrast: adjust('contrast'),
  sharpen: r => { const amount = num(r.amount, 0, C.SHARPEN_MAX); return amount ? { op: 'sharpen', amount } : undefined },
  label: r => {
    const text = typeof r.text === 'string' ? r.text.trim() : ''
    const position = r.position === 'top' || r.position === 'bottom' ? r.position : undefined
    return position && LABEL_TEXT.test(text) ? { op: 'label', text, position } : undefined
  },
  resize: r => {
    const max = num(r.max_px, C.RESIZE_MIN_PX, C.RESIZE_MAX_PX)
    return max ? { op: 'resize', max_px: Math.round(max) } : undefined
  },
}

/** The steps Claude asked for, checked. Throws an Error naming the first bad step. */
export function parseSteps(raw: unknown): Step[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error('At least one step is needed')
  if (raw.length > C.PHOTO_EDIT_MAX_STEPS) throw new Error(`At most ${C.PHOTO_EDIT_MAX_STEPS} steps`)
  return raw.map((item: unknown) => {
    const r: Raw = item && typeof item === 'object' ? item as Raw : {}
    const op = typeof r.op === 'string' ? r.op : ''
    if (!Object.hasOwn(PARSERS, op)) throw new Error(`Unknown step: ${op.slice(0, C.LABEL_MAX_CHARS) || '(none)'}`)
    const step = PARSERS[op](r)
    if (!step) throw new Error(`Invalid ${op} step – check its values`)
    return step
  })
}

/** Size of the photo once it is upright (`magick identify -format "%w %h %[orientation]"`) */
export function orientedSize(width: number, height: number, orientation: string): Size {
  return SIDEWAYS.includes(orientation) ? { width: height, height: width } : { width, height }
}

interface Pixels { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

function pixels(a: Area, size: Size): Pixels {
  const x = Math.round(a.x * size.width)
  const y = Math.round(a.y * size.height)
  return {
    x, y,
    w: Math.max(1, Math.min(size.width - x, Math.round(a.w * size.width))),
    h: Math.max(1, Math.min(size.height - y, Math.round(a.h * size.height))),
  }
}

const geometry = (p: Pixels): string => `${p.w}x${p.h}+${p.x}+${p.y}`

interface Applied { readonly ops: readonly string[]; readonly size: Size }

const BUILDERS: Readonly<Record<Step['op'], (step: never, size: Size) => Applied>> = {
  enhance: (_step: Step, size: Size) => ({ ops: [], size }),
  crop: (step: Area, size: Size) => {
    const p = pixels(step, size)
    return { ops: ['-crop', geometry(p), '+repage'], size: { width: p.w, height: p.h } }
  },
  rotate: (step: { degrees: number }, size: Size) => ({
    ops: ['-rotate', String(step.degrees)],
    size: step.degrees === HALF_TURN ? size : { width: size.height, height: size.width },
  }),
  brightness: (step: { amount: number }, size: Size) => ({ ops: ['-brightness-contrast', `${step.amount}x0`], size }),
  contrast: (step: { amount: number }, size: Size) => ({ ops: ['-brightness-contrast', `0x${step.amount}`], size }),
  sharpen: (step: { amount: number }, size: Size) => ({ ops: ['-sharpen', `0x${step.amount}`], size }),
  grayscale: (_step: Step, size: Size) => ({ ops: ['-colorspace', 'Gray'], size }),
  blur_area: (step: Area, size: Size) => {
    const p = pixels(step, size)
    const sigma = Math.max(C.MIN_BLUR_SIGMA, Math.round(Math.min(p.w, p.h) / C.BLUR_DIVISOR))
    return { ops: ['-region', geometry(p), '-blur', `0x${sigma}`, '+region'], size }
  },
  box: (step: Area & { color: string }, size: Size) => {
    const p = pixels(step, size)
    const stroke = Math.max(C.MIN_BOX_STROKE, Math.round(Math.min(size.width, size.height) / C.BOX_STROKE_DIVISOR))
    return {
      ops: ['-fill', 'none', '-stroke', BOX_COLORS[step.color], '-strokewidth', String(stroke),
        '-draw', `rectangle ${p.x},${p.y} ${p.x + p.w},${p.y + p.h}`, '-stroke', 'none'],
      size,
    }
  },
  label: (step: { text: string; position: 'top' | 'bottom' }, size: Size) => ({
    ops: ['-gravity', LABEL_POSITIONS[step.position], '-fill', 'white', '-undercolor', C.LABEL_UNDERCOLOR,
      '-pointsize', String(Math.max(C.MIN_LABEL_POINTS, Math.round(size.width / C.LABEL_SIZE_DIVISOR))),
      '-annotate', `+0+${Math.round(size.height / C.LABEL_MARGIN_DIVISOR)}`, step.text, '-gravity', 'NorthWest'],
    size,
  }),
  resize: (step: { max_px: number }, size: Size) => {
    const factor = Math.min(1, step.max_px / Math.max(size.width, size.height))
    return {
      ops: ['-resize', `${step.max_px}x${step.max_px}>`],
      size: { width: Math.round(size.width * factor), height: Math.round(size.height * factor) },
    }
  },
}

function apply(steps: readonly Step[], size: Size): Applied {
  return steps.reduce<Applied>((acc, step) => {
    const next = (BUILDERS[step.op] as (s: Step, z: Size) => Applied)(step, acc.size)
    return { ops: [...acc.ops, ...next.ops], size: next.size }
  }, { ops: [], size })
}

export interface EditPlan {
  /** Real-ESRGAN runs between the two ImageMagick passes */
  readonly enhance: boolean
  /** With enhance: the crops, done before Real-ESRGAN (empty without enhance) */
  readonly cropOps: readonly string[]
  /** Everything else – or, without enhance, every step in order */
  readonly finishOps: readonly string[]
  readonly outputSize: Size
}

/** The ImageMagick operations for the checked steps on an upright photo of this size */
export function planEdit(steps: readonly Step[], size: Size): EditPlan {
  if (!steps.some(s => s.op === 'enhance')) {
    const all = apply(steps, size)
    return { enhance: false, cropOps: [], finishOps: all.ops, outputSize: all.size }
  }
  const crops = apply(steps.filter(s => s.op === 'crop'), size)
  const enhanced = { width: crops.size.width * C.ENHANCE_SCALE, height: crops.size.height * C.ENHANCE_SCALE }
  const rest = apply(steps.filter(s => s.op !== 'crop' && s.op !== 'enhance'), enhanced)
  return { enhance: true, cropOps: crops.ops, finishOps: rest.ops, outputSize: rest.size }
}

/** One ImageMagick run: upright first, then the operations, saved as JPEG (or PNG between passes) */
export function magickCommand(bin: string, input: string, ops: readonly string[], output: string): string[] {
  return [bin, input, '-auto-orient', ...ops, '-quality', String(C.EDIT_JPEG_QUALITY), output]
}

/** Real-ESRGAN on the graphics chip, with the models that ship next to the program */
export function realesrganCommand(bin: string, input: string, output: string): string[] {
  return [bin, '-i', input, '-o', output, '-n', C.REALESRGAN_MODEL, '-s', String(C.ENHANCE_SCALE),
    '-g', C.REALESRGAN_GPU, '-m', join(dirname(bin), C.REALESRGAN_MODELS_DIR)]
}

const AREA_PROPS = {
  x: { type: 'number', description: 'Left edge, 0–1 of the width' },
  y: { type: 'number', description: 'Top edge, 0–1 of the height' },
  w: { type: 'number', description: 'Width, 0–1' },
  h: { type: 'number', description: 'Height, 0–1' },
} as const

export const PHOTO_EDIT_TOOL = {
  name: 'photo_edit',
  description: 'Edit a photo on the server (ImageMagick; "enhance" = Real-ESRGAN 4× sharpen/upscale). Steps run in order; with '
    + 'enhance, crops run first, then enhance, then the rest. Without enhance: returns the edited file – attach it to your reply '
    + '(files). With enhance: runs in the background (can take minutes) and is sent to the phone with a chime by itself.',
  inputSchema: {
    type: 'object',
    properties: {
      photo: { type: 'string', description: 'file_path of the photo to edit (a photo from a message, or an earlier edit). Default: the latest photo.' },
      reply_to: { type: 'string', description: 'message_id of the request (for the background result)' },
      steps: {
        type: 'array',
        description: `Up to ${C.PHOTO_EDIT_MAX_STEPS} steps. Positions are fractions (0–1) of the image as it is at that step.`,
        items: {
          type: 'object',
          properties: {
            op: { type: 'string', enum: ['enhance', 'crop', 'rotate', 'brightness', 'contrast', 'sharpen', 'grayscale', 'blur_area', 'box', 'label', 'resize'] },
            ...AREA_PROPS,
            degrees: { type: 'number', enum: [...ROTATIONS], description: 'rotate: clockwise' },
            amount: { type: 'number', description: `brightness/contrast: −${C.ADJUST_LIMIT}…${C.ADJUST_LIMIT}; sharpen: 0–${C.SHARPEN_MAX}` },
            color: { type: 'string', enum: Object.keys(BOX_COLORS), description: 'box colour' },
            text: { type: 'string', description: `label: up to ${C.LABEL_MAX_CHARS} characters, letters, digits and plain punctuation` },
            position: { type: 'string', enum: ['top', 'bottom'], description: 'label position' },
            max_px: { type: 'number', description: `resize: longest side in pixels, ${C.RESIZE_MIN_PX}–${C.RESIZE_MAX_PX}` },
          },
          required: ['op'],
        },
      },
    },
    required: ['steps'],
  },
} as const
