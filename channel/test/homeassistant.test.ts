/**
 * Home Assistant: config, control allowlist, finding lists, list items – with a fake Home Assistant.
 */

import { describe, expect, test } from 'bun:test'
import { haConfig, haToolHandlers, serviceFor } from '../lib/homeassistant.ts'
import type { HaFetch } from '../lib/homeassistant.ts'

const TOKEN = 'eyJhbGciOi.eyJpc3Mi.abc-_1'
const CONFIG = { url: 'http://ha.local:8123', token: TOKEN }

const STATES = [
  { entity_id: 'light.garage', state: 'on', attributes: { friendly_name: 'Garage lights' } },
  { entity_id: 'lock.front_door', state: 'locked', attributes: { friendly_name: 'Front door' } },
  { entity_id: 'todo.alexa_shopping_list', state: '3', attributes: { friendly_name: 'Alexa Shopping List' } },
  { entity_id: 'todo.alexa_to_do_list', state: '1', attributes: { friendly_name: 'Alexa To-do List' } },
]

const ITEMS = {
  service_response: {
    'todo.alexa_shopping_list': {
      items: [
        { summary: 'Eggs', uid: '1', status: 'needs_action' },
        { summary: 'Milk', uid: '2', status: 'needs_action' },
        { summary: 'Coffee', uid: '3', status: 'completed' },
      ],
    },
  },
}

interface Call { readonly path: string; readonly body: unknown; readonly auth: string | null }

function fakeHa(): { readonly fetch: HaFetch; readonly calls: Call[] } {
  const calls: Call[] = []
  const fetch: HaFetch = async (url, init) => {
    const path = url.replace(CONFIG.url, '')
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ path, body, auth: new Headers(init?.headers).get('authorization') })
    if (path === '/api/states') return Response.json(STATES)
    if (path.startsWith('/api/services/todo/get_items')) return Response.json(ITEMS)
    return Response.json([])
  }
  return { fetch, calls }
}

describe('configuration', () => {
  test('needs a valid URL and token', () => {
    expect(haConfig({ HA_URL: 'http://ha.local:8123/', HA_TOKEN: TOKEN })).toEqual(CONFIG)
    expect(haConfig({ HA_URL: 'http://ha.local:8123' })).toBeUndefined()
    expect(haConfig({ HA_URL: 'ftp://ha', HA_TOKEN: TOKEN })).toBeUndefined()
    expect(haConfig({ HA_URL: 'http://ha.local:8123', HA_TOKEN: 'not a token' })).toBeUndefined()
  })

  test('without configuration the tools explain how to set it up', async () => {
    const tools = haToolHandlers(undefined, fakeHa().fetch)
    expect(await tools.home_find({})).toContain('HA_URL')
  })
})

describe('control allowlist', () => {
  test('maps actions to services for allowed domains', () => {
    expect(serviceFor('light.garage', 'turn_off')).toEqual({ domain: 'light', service: 'turn_off' })
    expect(serviceFor('scene.movie', 'turn_on')).toEqual({ domain: 'scene', service: 'turn_on' })
    expect(serviceFor('cover.garage_door', 'open')).toEqual({ domain: 'cover', service: 'open_cover' })
  })

  test('refuses locks, alarms and unknown actions', () => {
    expect(serviceFor('lock.front_door', 'unlock')).toBeNull()
    expect(serviceFor('alarm_control_panel.home', 'turn_off')).toBeNull()
    expect(serviceFor('light.garage', 'explode')).toBeNull()
    expect(serviceFor('not an id', 'turn_on')).toBeNull()
  })

  test('home_control calls the service with the token', async () => {
    const ha = fakeHa()
    const result = await haToolHandlers(CONFIG, ha.fetch).home_control({ entity_id: 'light.garage', action: 'turn_on', brightness_pct: 40 })
    expect(result).toContain('Garage lights')
    const call = ha.calls.find(c => c.path === '/api/services/light/turn_on')
    expect(call?.body).toEqual({ entity_id: 'light.garage', brightness_pct: 40 })
    expect(call?.auth).toBe(`Bearer ${TOKEN}`)
  })

  test('home_control refuses a lock', async () => {
    await expect(haToolHandlers(CONFIG, fakeHa().fetch).home_control({ entity_id: 'lock.front_door', action: 'turn_off' })).rejects.toThrow()
  })
})

describe('finding devices and lists', () => {
  test('home_find filters by words and hides locks', async () => {
    const text = await haToolHandlers(CONFIG, fakeHa().fetch).home_find({ query: 'garage' })
    expect(text).toContain('light.garage')
    expect(await haToolHandlers(CONFIG, fakeHa().fetch).home_find({})).not.toContain('lock.front_door')
  })

  test('list_items finds the shopping list by a loose name and reads open items in order', async () => {
    const text = await haToolHandlers(CONFIG, fakeHa().fetch).list_items({ list: 'shopping' })
    expect(text).toContain('Alexa Shopping List')
    expect(text.indexOf('Eggs')).toBeLessThan(text.indexOf('Milk'))
    expect(text).not.toContain('Coffee')
  })

  test('without a list name the lists themselves are named', async () => {
    const text = await haToolHandlers(CONFIG, fakeHa().fetch).list_items({})
    expect(text).toContain('Alexa Shopping List')
    expect(text).toContain('Alexa To-do List')
  })

  test('adding, checking off and removing call the todo services', async () => {
    const ha = fakeHa()
    const tools = haToolHandlers(CONFIG, ha.fetch)
    await tools.list_add({ list: 'shopping', item: '12-gauge wire' })
    await tools.list_check({ list: 'shopping', item: 'eggs' })
    await tools.list_remove({ list: 'shopping', item: 'Milk' })
    expect(ha.calls.find(c => c.path === '/api/services/todo/add_item')?.body).toEqual({ entity_id: 'todo.alexa_shopping_list', item: '12-gauge wire' })
    expect(ha.calls.find(c => c.path === '/api/services/todo/update_item')?.body).toEqual({ entity_id: 'todo.alexa_shopping_list', item: 'Eggs', status: 'completed' })
    expect(ha.calls.find(c => c.path === '/api/services/todo/remove_item')?.body).toEqual({ entity_id: 'todo.alexa_shopping_list', item: 'Milk' })
  })

  test('an unknown list is reported, not guessed', async () => {
    await expect(haToolHandlers(CONFIG, fakeHa().fetch).list_add({ list: 'hardware store', item: 'nails' })).rejects.toThrow('No list')
  })
})
