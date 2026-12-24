/**
 * Code conversations, the channel side: the tools Claude uses to talk in a project's conversation
 * (code_post, code_compact, code_thread_read), what the app sends from the Code tab, and which kinds are read aloud.
 * The thread files themselves are handled by code-threads.ts.
 */

import { join } from 'path'
import {
  COMPACT_AFTER_ENTRIES, COMPACT_KEEP_LAST, MAX_CODE_OPTION_CHARS, MAX_CODE_OPTIONS, MAX_CODE_POST_CHARS,
  MAX_INBOUND_REMEMBERED, MAX_PROGRESS_CHARS, MAX_THREAD_SENT,
} from './constants.ts'
import { CODE_TAB_PREFIX } from './patterns.ts'
import { findProject } from './code-projects.ts'
import {
  appendChangelog, appendEntry, CLAUDE_KINDS, cleanKinds, compactThread, DEFAULT_SPOKEN, readArchive, readThread, threadDir,
  type ClaudeKind, type ThreadEntry,
} from './code-threads.ts'

const PROJECT_PROPERTY = { type: 'string', description: 'Project name; leave out for the open project' } as const

export const CODE_CONVERSATION_TOOLS = [
  {
    name: 'code_post',
    description: 'Code mode: talk in the open project\'s conversation in the Code tab (instead of reply). '
      + 'kind: plan (what you will do, before you start – pass reply_to), progress (only meaningful steps), done (at the end; also goes into CHANGELOG.md), '
      + 'needs_you (you are blocked – ask, then wait for the answer), problem (something failed). '
      + 'The user chooses which kinds are read aloud; all of them are shown.',
    inputSchema: {
      type: 'object',
      properties: {
        project: PROJECT_PROPERTY,
        kind: { type: 'string', enum: CLAUDE_KINDS },
        text: { type: 'string', description: `Plain words, no Markdown (max ${MAX_CODE_POST_CHARS} chars, progress max ${MAX_PROGRESS_CHARS})` },
        options: { type: 'array', items: { type: 'string' }, description: `needs_you only: up to ${MAX_CODE_OPTIONS} short answer buttons` },
        reply_to: { type: 'string', description: 'message_id of the user\'s request this answers' },
        head: { type: 'string', enum: ['atlas', 'sage', 'bella'] },
      },
      required: ['kind', 'text'],
    },
  },
  {
    name: 'code_compact',
    description: 'Condense a project\'s conversation: the older part goes into a zipped archive (still viewable in the app), '
      + 'your summary takes its place. First read it with code_thread_read; the summary covers what was built, decisions, open issues and key files.',
    inputSchema: {
      type: 'object',
      properties: {
        project: PROJECT_PROPERTY,
        summary: { type: 'string' },
        keep_last: { type: 'number', description: `Latest messages kept as they are (default ${COMPACT_KEEP_LAST})` },
      },
      required: ['summary'],
    },
  },
  {
    name: 'code_thread_read',
    description: 'Read a project\'s conversation as plain lines (optionally entries from..to).',
    inputSchema: {
      type: 'object',
      properties: { project: PROJECT_PROPERTY, from: { type: 'number' }, to: { type: 'number' } },
    },
  },
] as const

type Args = Readonly<Record<string, unknown>>

export type CodeWireOut =
  | { readonly type: 'code_post'; readonly project: string; readonly entry: ThreadEntry; readonly audio_b64?: string; readonly reply_to?: string }
  | { readonly type: 'code_thread'; readonly project: string; readonly entries: readonly ThreadEntry[] }
  | { readonly type: 'code_archive'; readonly project: string; readonly archive: string; readonly entries: readonly ThreadEntry[] }

export interface CodeConversationDeps {
  readonly codeRoot: string
  readonly stateDir: string
  /** The project code_project opened last */
  readonly current: () => string | null
  readonly now: () => Date
  readonly broadcast: (message: CodeWireOut) => void
  /** Voice for a post, as Base64 audio – undefined when there is no server voice */
  readonly speak: (text: string, head: unknown) => Promise<string | undefined>
}

/** A message from the app, as far as the conversation needs it */
export interface CodeInbound { readonly id: string; readonly text: string; readonly codeReplyTo?: unknown }

const trimTo = (raw: unknown, max: number): string => (typeof raw === 'string' ? raw.trim().slice(0, max) : '')

function cleanOptions(raw: unknown): readonly string[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const options = raw.map(o => trimTo(o, MAX_CODE_OPTION_CHARS)).filter(Boolean).slice(0, MAX_CODE_OPTIONS)
  return options.length ? options : undefined
}

/** What the phone gets: the latest `max` entries plus every summary and open question before them (they stay reachable) */
export function threadForPhone(entries: readonly ThreadEntry[], max: number): readonly ThreadEntry[] {
  const cut = entries.length - max
  return entries.filter((e, index) => index >= cut || e.kind === 'summary' || (e.kind === 'needs_you' && !e.answered))
}

export function codeConversation(deps: CodeConversationDeps) {
  const state = { speak: DEFAULT_SPOKEN as readonly ClaudeKind[] }
  /** Recent inbound texts by message id, so a Plan with reply_to can record the request it answers */
  const inbound = new Map<string, string>()
  const recorded = new Set<string>()

  const project = (raw: unknown): string => {
    const name = typeof raw === 'string' && raw.trim() ? findProject(deps.codeRoot, raw) : deps.current()
    if (!name) throw new Error(raw === undefined ? 'No project is open – pass project' : `There is no project called “${String(raw)}”`)
    return name
  }
  const dir = (name: string): string => threadDir(deps.stateDir, name)

  const recordRequest = (name: string, id: string, text: string, replyTo?: string): ThreadEntry => {
    recorded.add(id)
    const entry = appendEntry(dir(name), { author: 'you', kind: replyTo ? 'answer' : 'request', text, replyTo }, deps.now())
    deps.broadcast({ type: 'code_post', project: name, entry })
    return entry
  }

  async function post(args: Args): Promise<string> {
    const kind = CLAUDE_KINDS.find(k => k === args.kind)
    if (!kind) throw new Error(`kind must be one of ${CLAUDE_KINDS.join(', ')}`)
    const text = trimTo(args.text, kind === 'progress' ? MAX_PROGRESS_CHARS : MAX_CODE_POST_CHARS)
    if (!text) throw new Error('text must not be empty')
    const name = project(args.project)
    const replyTo = typeof args.reply_to === 'string' ? args.reply_to : undefined
    const asked = replyTo ? inbound.get(replyTo) : undefined
    if (replyTo && asked !== undefined && !recorded.has(replyTo)) recordRequest(name, replyTo, asked)
    const head = typeof args.head === 'string' ? args.head : undefined
    const options = kind === 'needs_you' ? cleanOptions(args.options) : undefined
    const entry = appendEntry(dir(name), { author: 'claude', kind, text, head, options }, deps.now())
    if (kind === 'done') appendChangelog(join(deps.codeRoot, name), text, deps.now())
    const audio = state.speak.includes(kind) ? await deps.speak(text, args.head) : undefined
    deps.broadcast({ type: 'code_post', project: name, entry, audio_b64: audio, reply_to: replyTo })
    const long = readThread(dir(name)).length > COMPACT_AFTER_ENTRIES
    return `Posted to “${name}”.${long ? ' The conversation is long – read the older part with code_thread_read, write a summary and call code_compact.' : ''}`
  }

  function compact(args: Args): string {
    const name = project(args.project)
    const summary = trimTo(args.summary, MAX_CODE_POST_CHARS)
    if (!summary) throw new Error('summary must not be empty')
    const keep = typeof args.keep_last === 'number' && args.keep_last >= 0 ? Math.floor(args.keep_last) : COMPACT_KEEP_LAST
    const done = compactThread(dir(name), summary, keep, deps.now())
    deps.broadcast({ type: 'code_thread', project: name, entries: threadForPhone(readThread(dir(name)), MAX_THREAD_SENT) })
    return `Condensed ${done.count} messages into a summary (archive ${done.archive}).`
  }

  function read(args: Args): string {
    const name = project(args.project)
    const index = (raw: unknown): number | undefined => (typeof raw === 'number' ? Math.floor(raw) : undefined)
    const entries = readThread(dir(name), index(args.from), index(args.to))
    if (!entries.length) return `The conversation of “${name}” is empty.`
    return entries.map(e => `${e.at} ${e.author}/${e.kind}: ${e.text}`).join('\n')
  }

  return {
    handlers: {
      code_post: post,
      code_compact: async (args: Args) => compact(args),
      code_thread_read: async (args: Args) => read(args),
    } as Readonly<Record<string, (args: Args) => Promise<string>>>,

    spoken: (): readonly ClaudeKind[] => state.speak,
    setSpoken(raw: unknown): void {
      const kinds = cleanKinds(raw)
      if (kinds) state.speak = kinds
    },

    /** Every message from the app: remembered for reply_to; one from the Code tab is recorded in its project */
    noteInbound(msg: CodeInbound): void {
      if (!msg.text) return
      inbound.set(msg.id, msg.text)
      if (inbound.size > MAX_INBOUND_REMEMBERED) inbound.delete(inbound.keys().next().value ?? '')
      const match = CODE_TAB_PREFIX.exec(msg.text)
      const name = match ? findProject(deps.codeRoot, match[1] ?? '') : null
      if (!match || !name) return
      const replyTo = typeof msg.codeReplyTo === 'string' ? msg.codeReplyTo : undefined
      recordRequest(name, msg.id, msg.text.slice(match[0].length).trim(), replyTo)
    },

    thread: (raw: unknown): CodeWireOut => {
      const name = project(raw)
      return { type: 'code_thread', project: name, entries: threadForPhone(readThread(dir(name)), MAX_THREAD_SENT) }
    },
    archive: (rawProject: unknown, rawName: unknown): CodeWireOut => {
      const name = project(rawProject)
      const archive = String(rawName ?? '')
      return { type: 'code_archive', project: name, archive, entries: readArchive(dir(name), archive) }
    },
  }
}
