/**
 * Extras Claude can attach to a reply: one-tap buttons under the answer, the step-by-step guide card,
 * a caption for the photo (used by the gallery search) and a few flags. Everything is allowlisted –
 * an unknown kind or a field that does not fit is dropped, never passed on.
 */

import {
  MAX_ACTION_LABEL_CHARS, MAX_ACTION_VALUE_CHARS, MAX_CAPTION_CHARS, MAX_GUIDE_STEPS, MAX_GUIDE_TEXT_CHARS,
  MAX_GUIDE_TITLE_CHARS, MAX_REPLY_ACTIONS,
} from './constants.ts'
import { CLOCK_TIME, CONTACT_EMAIL, CONTACT_PHONE, GOOGLE_LINK, ISO_DATE } from './patterns.ts'
import { cleanText } from './validate.ts'

type Raw = Readonly<Record<string, unknown>>

export type ReplyAction =
  | { readonly type: 'copy'; readonly label: string; readonly value: string }
  | { readonly type: 'remind'; readonly label: string; readonly text: string; readonly date?: string; readonly time?: string }
  | { readonly type: 'calendar'; readonly label: string; readonly title: string; readonly date: string; readonly time?: string }
  | { readonly type: 'contact'; readonly label: string; readonly name: string; readonly phone?: string; readonly email?: string }
  | { readonly type: 'open'; readonly label: string; readonly url: string }

const value = (raw: unknown): string => cleanText(raw, MAX_ACTION_VALUE_CHARS)
const optional = (raw: unknown, pattern: RegExp): string | undefined => {
  const text = cleanText(raw, MAX_ACTION_VALUE_CHARS)
  return pattern.test(text) ? text : undefined
}
const badOptional = (raw: unknown, pattern: RegExp): boolean => raw !== undefined && optional(raw, pattern) === undefined

const ACTION_CLEANERS: Readonly<Record<string, (r: Raw, label: string) => ReplyAction | undefined>> = {
  copy: (r, label) => (value(r.value) ? { type: 'copy', label, value: value(r.value) } : undefined),
  remind: (r, label) => {
    if (!value(r.text) || badOptional(r.date, ISO_DATE) || badOptional(r.time, CLOCK_TIME)) return undefined
    return { type: 'remind', label, text: value(r.text), date: optional(r.date, ISO_DATE), time: optional(r.time, CLOCK_TIME) }
  },
  calendar: (r, label) => {
    const date = optional(r.date, ISO_DATE)
    if (!value(r.title) || !date || badOptional(r.time, CLOCK_TIME)) return undefined
    return { type: 'calendar', label, title: value(r.title), date, time: optional(r.time, CLOCK_TIME) }
  },
  contact: (r, label) => {
    const phone = optional(r.phone, CONTACT_PHONE)
    const email = optional(r.email, CONTACT_EMAIL)
    if (!value(r.name) || (!phone && !email)) return undefined
    return { type: 'contact', label, name: value(r.name), phone, email }
  },
  open: (r, label) => {
    const url = optional(r.url, GOOGLE_LINK)
    return url ? { type: 'open', label, url } : undefined
  },
}

const isRecord = (raw: unknown): raw is Raw => !!raw && typeof raw === 'object' && !Array.isArray(raw)

/** Strip undefined fields so the JSON stays small */
const compact = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T

export function cleanActions(raw: unknown): ReplyAction[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter(isRecord)
    .map(r => {
      const type = typeof r.type === 'string' ? r.type : ''
      const label = cleanText(r.label, MAX_ACTION_LABEL_CHARS)
      const clean = Object.hasOwn(ACTION_CLEANERS, type) ? ACTION_CLEANERS[type] : undefined
      return clean && label ? clean(r, label) : undefined
    })
    .filter((a): a is ReplyAction => a !== undefined)
    .map(compact)
    .slice(0, MAX_REPLY_ACTIONS)
}

export const GUIDE_KINDS = ['steps', 'shopping'] as const
export type GuideKind = (typeof GUIDE_KINDS)[number]

export type Guide =
  | { readonly title: string; readonly kind: GuideKind; readonly step: number; readonly total: number; readonly text: string }
  | { readonly done: true }

const isGuideKind = (raw: unknown): raw is GuideKind => GUIDE_KINDS.some(k => k === raw)
const isCount = (raw: unknown): raw is number => Number.isInteger(raw) && (raw as number) >= 1 && (raw as number) <= MAX_GUIDE_STEPS

/** Current step of a step-by-step walkthrough or shopping trip, or `{done: true}` to close the card */
export function cleanGuide(raw: unknown): Guide | undefined {
  if (!isRecord(raw)) return undefined
  if (raw.done === true) return { done: true }
  const title = cleanText(raw.title, MAX_GUIDE_TITLE_CHARS)
  const text = cleanText(raw.text, MAX_GUIDE_TEXT_CHARS)
  if (!title || !text || !isGuideKind(raw.kind) || !isCount(raw.step) || !isCount(raw.total) || raw.step > raw.total) return undefined
  return { title, kind: raw.kind, step: raw.step, total: raw.total, text }
}

export function cleanCaption(raw: unknown): string | undefined {
  return cleanText(raw, MAX_CAPTION_CHARS) || undefined
}

export interface ReplyFlags {
  /** A background job finished – the app chimes before speaking */
  readonly chime?: true
  /** Watch mode: nothing to report yet – the app stays quiet */
  readonly silent?: true
  /** Watch mode: the thing happened – the app alerts and stops watching */
  readonly watch_done?: true
  /** Council mode: one of the three heads' parts – the app plays it after the part before instead of cutting it off */
  readonly council?: true
  /** The question was whispered – the app plays the answer quietly */
  readonly whisper?: true
}

const FLAG_NAMES = ['chime', 'silent', 'watch_done', 'council', 'whisper'] as const

export function cleanReplyFlags(raw: Raw): ReplyFlags {
  return Object.fromEntries(FLAG_NAMES.filter(f => raw[f] === true).map(f => [f, true]))
}

/** JSON schema of the extra reply fields (added to the reply tool) */
export const REPLY_EXTRA_PROPERTIES = {
  caption: { type: 'string', description: 'When a photo came with the message: a short description of what it shows (max 120 chars, e.g. "Oak boards stacked in the garage"). The app stores it so the gallery can be searched.' },
  actions: {
    type: 'array',
    description: 'Up to 3 one-tap buttons under the answer, only when useful: copy a serial/model number or code; remind (text, optional date YYYY-MM-DD, time HH:MM); '
      + 'calendar (title, date, optional time) for an event poster; contact (name, phone and/or email) for a business card; '
      + 'open (url: a https Google Docs or Drive link) for a doc you made. Each needs a short label.',
    items: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: ['copy', 'remind', 'calendar', 'contact', 'open'] },
        label: { type: 'string' }, value: { type: 'string' }, url: { type: 'string' }, text: { type: 'string' }, title: { type: 'string' },
        date: { type: 'string' }, time: { type: 'string' }, name: { type: 'string' }, phone: { type: 'string' }, email: { type: 'string' },
      },
      required: ['type', 'label'],
    },
  },
  guide: {
    type: 'object',
    description: 'Step-by-step mode: the current step, shown as a card with Check this / Next buttons. {title, kind: "steps"|"shopping", step, total, text}; {done: true} when finished or stopped.',
  },
  chime: { type: 'boolean', description: 'true when this reply delivers the result of a background job – the glasses chime first' },
  silent: { type: 'boolean', description: 'Watch mode only: true when the watched thing has not happened yet (nothing is spoken)' },
  watch_done: { type: 'boolean', description: 'Watch mode only: true when the watched thing happened – the app alerts the user and stops watching' },
  council: { type: 'boolean', description: 'Council mode only ("Council: …"): true on each of the three heads\' replies – they play one after another' },
  whisper: { type: 'boolean', description: 'true when answering a "[Whispered]" message – the app plays the answer quietly' },
} as const
