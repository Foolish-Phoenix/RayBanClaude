/**
 * Home Assistant: smart home control and to-do lists (including the Alexa shopping and to-do lists, which
 * Home Assistant's Alexa Devices integration shows as todo entities).
 *
 * Set HA_URL (e.g. http://192.168.1.190:8123) and HA_TOKEN (a long-lived access token from your Home Assistant
 * profile) in the channel's .env. Only an allowlist of domains can be controlled – never locks or alarms.
 * Error texts sent back to Claude never contain the token or Home Assistant's internal details.
 */

import {
  HA_MAX_BRIGHTNESS, HA_MAX_TEMPERATURE, HA_MIN_BRIGHTNESS, HA_MIN_TEMPERATURE, HA_TIMEOUT_MS, MAX_HA_ENTITIES_LISTED,
  MAX_HA_LIST_ITEMS, MAX_TEXT_CHARS,
} from './constants.ts'
import { HA_BASE_URL, HA_ENTITY_ID, HA_TOKEN, TRAILING_SLASH, WHITESPACE_RUN } from './patterns.ts'
import { cleanText } from './validate.ts'

export interface HaConfig {
  readonly url: string
  readonly token: string
}

export type HaFetch = (url: string, init?: RequestInit) => Promise<Response>

const NOT_SET_UP = 'Home Assistant is not set up yet. Add HA_URL (e.g. http://192.168.1.190:8123) and HA_TOKEN '
  + '(a long-lived access token from your Home Assistant profile page) to ~/.claude/channels/raybanclaude/.env and restart Balaur.'

export function haConfig(env: Readonly<Record<string, string | undefined>>): HaConfig | undefined {
  const url = env.HA_URL?.trim() ?? ''
  const token = env.HA_TOKEN?.trim() ?? ''
  if (!HA_BASE_URL.test(url) || !HA_TOKEN.test(token)) return undefined
  return { url: url.replace(TRAILING_SLASH, ''), token }
}

/** What Balaur may switch – locks, alarms and anything else are refused */
const ACTIONS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  light: { turn_on: 'turn_on', turn_off: 'turn_off', toggle: 'toggle' },
  switch: { turn_on: 'turn_on', turn_off: 'turn_off', toggle: 'toggle' },
  fan: { turn_on: 'turn_on', turn_off: 'turn_off', toggle: 'toggle' },
  input_boolean: { turn_on: 'turn_on', turn_off: 'turn_off', toggle: 'toggle' },
  media_player: { turn_on: 'turn_on', turn_off: 'turn_off', play: 'media_play', pause: 'media_pause' },
  climate: { turn_on: 'turn_on', turn_off: 'turn_off', set_temperature: 'set_temperature' },
  cover: { open: 'open_cover', close: 'close_cover', stop: 'stop_cover' },
  scene: { turn_on: 'turn_on' },
  script: { turn_on: 'turn_on' },
  vacuum: { start: 'start', stop: 'stop', return_home: 'return_to_base' },
}

const domainOf = (entityId: string): string => entityId.split('.')[0] ?? ''

/** Service for an action on an entity, or null when it is not allowed. Example: ("cover.garage_door", "open") → cover.open_cover */
export function serviceFor(entityId: string, action: string): { readonly domain: string; readonly service: string } | null {
  if (!HA_ENTITY_ID.test(entityId)) return null
  const domain = domainOf(entityId)
  const service = Object.hasOwn(ACTIONS, domain) && Object.hasOwn(ACTIONS[domain], action) ? ACTIONS[domain][action] : undefined
  return service ? { domain, service } : null
}

interface EntityState {
  readonly entity_id: string
  readonly state: string
  readonly attributes?: { readonly friendly_name?: string }
}

interface TodoItem {
  readonly summary: string
  readonly status: string
}

const OPEN_STATUS = 'needs_action'
const TODO_DOMAIN = 'todo'
const VISIBLE_DOMAINS = new Set([...Object.keys(ACTIONS), TODO_DOMAIN, 'sensor', 'binary_sensor'])

const nameOf = (e: EntityState): string => e.attributes?.friendly_name || e.entity_id
const words = (text: string): string[] => text.toLocaleLowerCase().split(WHITESPACE_RUN).filter(Boolean)

/** All query words appear in the entity's name or ID */
function matches(e: EntityState, query: string): boolean {
  const haystack = `${nameOf(e)} ${e.entity_id}`.toLocaleLowerCase()
  return words(query).every(w => haystack.includes(w))
}

async function haRequest(config: HaConfig, fetcher: HaFetch, path: string, body?: unknown): Promise<unknown> {
  let response: Response
  try {
    response = await fetcher(`${config.url}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(HA_TIMEOUT_MS),
    })
  } catch {
    throw new Error('Home Assistant did not answer – is it running and is HA_URL right?')
  }
  if (!response.ok) throw new Error(`Home Assistant refused the request (HTTP ${response.status}) – check HA_TOKEN and the device name.`)
  return response.json().catch(() => null)
}

async function states(config: HaConfig, fetcher: HaFetch): Promise<EntityState[]> {
  const raw = await haRequest(config, fetcher, '/api/states')
  return Array.isArray(raw) ? raw.filter((e): e is EntityState => typeof e?.entity_id === 'string') : []
}

async function findList(config: HaConfig, fetcher: HaFetch, query: string): Promise<EntityState> {
  const lists = (await states(config, fetcher)).filter(e => domainOf(e.entity_id) === TODO_DOMAIN)
  const list = lists.find(e => matches(e, query))
  if (!list) throw new Error(`No list called “${query}”. Lists: ${lists.map(nameOf).join(', ') || 'none'}.`)
  return list
}

async function listItems(config: HaConfig, fetcher: HaFetch, list: EntityState): Promise<TodoItem[]> {
  const raw = await haRequest(config, fetcher, '/api/services/todo/get_items?return_response', { entity_id: list.entity_id })
  const response = (raw as { service_response?: Record<string, { items?: unknown }> } | null)?.service_response ?? {}
  const items = response[list.entity_id]?.items
  return Array.isArray(items)
    ? items.filter((i): i is TodoItem => typeof i?.summary === 'string').slice(0, MAX_HA_LIST_ITEMS)
    : []
}

/** The open item the user means: exact name first, then one containing the words */
function findItem(items: readonly TodoItem[], query: string): TodoItem {
  const open = items.filter(i => i.status === OPEN_STATUS)
  const q = query.toLocaleLowerCase()
  const item = open.find(i => i.summary.toLocaleLowerCase() === q) ?? open.find(i => i.summary.toLocaleLowerCase().includes(q))
  if (!item) throw new Error(`“${query}” is not on the list.`)
  return item
}

function requireText(raw: unknown, field: string): string {
  const text = cleanText(raw, MAX_TEXT_CHARS)
  if (!text) throw new Error(`${field} is required`)
  return text
}

function inRange(raw: unknown, min: number, max: number): number | undefined {
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= min && raw <= max ? raw : undefined
}

type Args = Readonly<Record<string, unknown>>
type Handler = (args: Args) => Promise<string>

export function haToolHandlers(config: HaConfig | undefined, fetcher: HaFetch): Readonly<Record<string, Handler>> {
  const ready = (handler: (c: HaConfig, args: Args) => Promise<string>): Handler =>
    async args => (config ? handler(config, args) : NOT_SET_UP)

  return {
    home_find: ready(async (c, args) => {
      const query = cleanText(args.query, MAX_TEXT_CHARS)
      const found = (await states(c, fetcher))
        .filter(e => VISIBLE_DOMAINS.has(domainOf(e.entity_id)) && (!query || matches(e, query)))
        .slice(0, MAX_HA_ENTITIES_LISTED)
      return found.length ? found.map(e => `${e.entity_id} – ${nameOf(e)}: ${e.state}`).join('\n') : 'Nothing found.'
    }),

    home_control: ready(async (c, args) => {
      const entityId = requireText(args.entity_id, 'entity_id')
      const action = requireText(args.action, 'action')
      const target = serviceFor(entityId, action)
      if (!target) throw new Error(`“${action}” on ${entityId} is not allowed (locks and alarms are never controlled).`)
      const brightness = inRange(args.brightness_pct, HA_MIN_BRIGHTNESS, HA_MAX_BRIGHTNESS)
      const temperature = inRange(args.temperature, HA_MIN_TEMPERATURE, HA_MAX_TEMPERATURE)
      await haRequest(c, fetcher, `/api/services/${target.domain}/${target.service}`, {
        entity_id: entityId,
        ...(brightness !== undefined && target.service === 'turn_on' ? { brightness_pct: brightness } : {}),
        ...(temperature !== undefined && target.service === 'set_temperature' ? { temperature } : {}),
      })
      const entity = (await states(c, fetcher)).find(e => e.entity_id === entityId)
      return `Done: ${action} ${entity ? nameOf(entity) : entityId}${entity ? ` (now ${entity.state})` : ''}.`
    }),

    list_items: ready(async (c, args) => {
      const query = cleanText(args.list, MAX_TEXT_CHARS)
      if (!query) {
        const lists = (await states(c, fetcher)).filter(e => domainOf(e.entity_id) === TODO_DOMAIN)
        return lists.length ? `Lists: ${lists.map(e => `${nameOf(e)} (${e.state} open)`).join(', ')}` : 'There are no lists in Home Assistant.'
      }
      const list = await findList(c, fetcher, query)
      const open = (await listItems(c, fetcher, list)).filter(i => i.status === OPEN_STATUS)
      return open.length
        ? `${nameOf(list)} – ${open.length} open, in order:\n${open.map((i, n) => `${n + 1}. ${i.summary}`).join('\n')}`
        : `${nameOf(list)} is empty.`
    }),

    list_add: ready(async (c, args) => {
      const list = await findList(c, fetcher, requireText(args.list, 'list'))
      const item = requireText(args.item, 'item')
      await haRequest(c, fetcher, '/api/services/todo/add_item', { entity_id: list.entity_id, item })
      return `Added “${item}” to ${nameOf(list)}.`
    }),

    list_check: ready(async (c, args) => {
      const list = await findList(c, fetcher, requireText(args.list, 'list'))
      const item = findItem(await listItems(c, fetcher, list), requireText(args.item, 'item'))
      await haRequest(c, fetcher, '/api/services/todo/update_item', { entity_id: list.entity_id, item: item.summary, status: 'completed' })
      return `Checked off “${item.summary}”.`
    }),

    list_remove: ready(async (c, args) => {
      const list = await findList(c, fetcher, requireText(args.list, 'list'))
      const item = findItem(await listItems(c, fetcher, list), requireText(args.item, 'item'))
      await haRequest(c, fetcher, '/api/services/todo/remove_item', { entity_id: list.entity_id, item: item.summary })
      return `Removed “${item.summary}” from ${nameOf(list)}.`
    }),
  }
}

const LIST_FIELD = { type: 'string', description: 'Which list, loosely named, e.g. "shopping" or "to-do"' } as const
const ITEM_FIELD = { type: 'string', description: 'The item, e.g. "eggs"' } as const

export const HA_TOOLS = [
  {
    name: 'home_find',
    description: 'Find smart home devices in Home Assistant (lights, switches, fans, covers, climate, scenes, sensors, lists) and their current state. Use before home_control to get the entity_id.',
    inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Words of the device name, e.g. "garage light"; empty lists everything' } } },
  },
  {
    name: 'home_control',
    description: 'Switch a smart home device. Actions: turn_on, turn_off, toggle (lights, switches, fans), open/close/stop (covers – ask the user first for garage doors and gates), '
      + 'set_temperature (climate), play/pause (media players), start/stop/return_home (vacuums), turn_on (scenes, scripts). Locks and alarms are never allowed.',
    inputSchema: {
      type: 'object',
      properties: {
        entity_id: { type: 'string', description: 'From home_find, e.g. "light.garage"' },
        action: { type: 'string' },
        brightness_pct: { type: 'number', description: 'Optional, 0–100, with turn_on for lights' },
        temperature: { type: 'number', description: 'Optional, with set_temperature' },
      },
      required: ['entity_id', 'action'],
    },
  },
  {
    name: 'list_items',
    description: 'Read a to-do or shopping list (e.g. the Alexa shopping list) – the open items in order. Without list it names the available lists. '
      + 'For shopping mode read one item at a time and wait for "got it" (list_check), "skip" or "what\'s left?".',
    inputSchema: { type: 'object', properties: { list: LIST_FIELD } },
  },
  {
    name: 'list_add',
    description: 'Add an item to a to-do or shopping list (the Alexa lists too).',
    inputSchema: { type: 'object', properties: { list: LIST_FIELD, item: ITEM_FIELD }, required: ['list', 'item'] },
  },
  {
    name: 'list_check',
    description: 'Check an item off a list (mark it done) – e.g. "got it" while shopping.',
    inputSchema: { type: 'object', properties: { list: LIST_FIELD, item: ITEM_FIELD }, required: ['list', 'item'] },
  },
  {
    name: 'list_remove',
    description: 'Delete an item from a list.',
    inputSchema: { type: 'object', properties: { list: LIST_FIELD, item: ITEM_FIELD }, required: ['list', 'item'] },
  },
] as const
