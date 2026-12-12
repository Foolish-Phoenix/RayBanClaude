#!/usr/bin/env bun
/**
 * Balaur quick session: the channel for a second Claude Code session on a fast model (Haiku).
 *
 * The main channel (server.ts) sends it Sage/Bella small talk; this process only passes things along:
 * it asks the main channel for the next message (long poll) and runs every tool call there, so the app,
 * the voices and the memory stay in one place. Start it with `./start.sh --worker` once the main session runs.
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js'
import { readFileSync } from 'fs'
import { join } from 'path'
import * as C from './lib/constants.ts'
import { STATE_DIR } from './lib/paths.ts'
import { parsePort } from './lib/validate.ts'

const PORT = parsePort(process.env.RAYBANCLAUDE_PORT, C.DEFAULT_PORT)
const BASE = `http://127.0.0.1:${PORT}/internal/worker`
const SECRET_FILE = join(STATE_DIR, C.WORKER_SECRET_FILE_NAME)
/** Read per request: the main channel makes a new secret whenever it restarts */
const headers = (): Record<string, string> => ({
  [C.WORKER_SECRET_HEADER]: readFileSync(SECRET_FILE, 'utf8').trim(), 'content-type': 'application/json',
})

const log = (text: string): void => {
  process.stderr.write(`[raybanclaude worker] ${text}\n`)
}
const pause = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

interface Setup { readonly instructions: string; readonly tools: Tool[] }
interface ChannelNote { readonly content: string; readonly meta: Record<string, string> }

async function fetchSetup(): Promise<Setup> {
  const resp = await fetch(`${BASE}/setup`, { headers: headers() })
  if (!resp.ok) throw new Error(`The main channel answered ${resp.status} – is the main session running?`)
  return await resp.json() as Setup // our own server's answer
}

const setup = await fetchSetup()
const mcp = new Server(
  { name: C.SERVER_NAME, version: C.VERSION },
  { capabilities: { tools: {}, experimental: { 'claude/channel': {} } }, instructions: setup.instructions },
)

mcp.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: setup.tools }))

mcp.setRequestHandler(CallToolRequestSchema, async (req): Promise<CallToolResult> => {
  try {
    const resp = await fetch(`${BASE}/tool`, {
      method: 'POST', headers: headers(), body: JSON.stringify({ name: req.params.name, arguments: req.params.arguments ?? {} }),
    })
    if (!resp.ok) throw new Error(`main channel answered ${resp.status}`)
    return await resp.json() as CallToolResult // our own server's answer
  } catch (err) {
    return { content: [{ type: 'text', text: `${req.params.name}: ${err instanceof Error ? err.message : String(err)}` }], isError: true }
  }
})

/** Ask for the next routed message, hand it to Claude, ask again (the main channel restarting → wait, retry) */
async function poll(): Promise<void> {
  try {
    const resp = await fetch(`${BASE}/next`, { headers: headers() })
    if (resp.status === C.HTTP_OK) {
      const note = await resp.json() as ChannelNote // our own server's answer
      await mcp.notification({ method: 'notifications/claude/channel', params: { content: note.content, meta: note.meta } })
    } else if (resp.status !== C.HTTP_NO_CONTENT) {
      log(`main channel answered ${resp.status}`)
      await pause(C.WORKER_RETRY_MS)
    }
  } catch (err) {
    log(`main channel not reachable: ${err instanceof Error ? err.message : String(err)}`)
    await pause(C.WORKER_RETRY_MS)
  }
  setImmediate(() => void poll()) // a fresh call each time – no promise chain that grows for days
}

await mcp.connect(new StdioServerTransport())
log('connected – waiting for messages')
void poll()
