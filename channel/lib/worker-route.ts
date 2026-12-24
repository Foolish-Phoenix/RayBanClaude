/**
 * Two Claude Code sessions can answer: the main one (Sonnet, every tool) and an optional quick one (Haiku) for
 * Sage and Bella small talk – a quick model answers simple questions in about half the time. Anything with a
 * photo, Atlas, an expert mode or a specialist topic stays with the main session. Without a quick session
 * running, everything goes to the main one, as before.
 */

import * as C from './constants.ts'
import { MAIN_SESSION_MESSAGE, MAIN_SESSION_TOPIC } from './patterns.ts'

export type Target = 'main' | 'quick'

export interface RouteInput {
  readonly text: string
  readonly hasImage: boolean
  readonly mode?: string
  readonly head?: string
  readonly inReplyTo?: string
}

const QUICK_HEADS: readonly string[] = ['sage', 'bella']

/** Example: "Tell me a joke" → quick (if running); "Why does my bread not rise?", a photo, "Hey Atlas …" → main */
export function chooseTarget(msg: RouteInput, quickAlive: boolean): Target {
  const quick = quickAlive
    && !msg.hasImage
    && !msg.inReplyTo
    && (!msg.mode || msg.mode === C.QUICK_MODE)
    && (!msg.head || QUICK_HEADS.includes(msg.head))
    && msg.text.length <= C.MAX_QUICK_TEXT_CHARS
    && !MAIN_SESSION_MESSAGE.test(msg.text)
    && !MAIN_SESSION_TOPIC.test(msg.text)
  return quick ? 'quick' : 'main'
}

/** Add a line ("User: …" / "Balaur: …"), keep the last few, each shortened */
export function pushRecent(lines: readonly string[], line: string): string[] {
  const short = line.length > C.MAX_RECENT_LINE_CHARS ? `${line.slice(0, C.MAX_RECENT_LINE_CHARS)}…` : line
  return [...lines, short].slice(-C.MAX_RECENT_LINES)
}

/** What the other session said lately, so a switch of session does not lose the thread */
export function recentBlock(lines: readonly string[]): string {
  return lines.length ? `[Recent conversation, for context: ${lines.join(' / ')}]\n` : ''
}
