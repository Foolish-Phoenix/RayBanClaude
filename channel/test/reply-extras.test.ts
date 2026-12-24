/**
 * Extra reply fields: one-tap actions, the step-by-step guide card, photo caption and flags.
 */

import { describe, expect, test } from 'bun:test'
import { cleanActions, cleanCaption, cleanGuide, cleanReplyFlags } from '../lib/reply-extras.ts'

describe('one-tap actions', () => {
  test('keeps valid actions of the known kinds', () => {
    expect(cleanActions([
      { type: 'copy', label: 'Copy model no.', value: '24ACC636A003' },
      { type: 'remind', label: 'Remind me at 3:50 PM', text: 'Move the car', date: '2026-12-11', time: '15:50' },
      { type: 'calendar', label: 'Add to calendar', title: 'Craft fair', date: '2026-12-18', time: '19:00' },
    ])).toHaveLength(3)
    expect(cleanActions([{ type: 'contact', label: 'Save John', name: 'John Doe', phone: '+1 555 0100' }]))
      .toEqual([{ type: 'contact', label: 'Save John', name: 'John Doe', phone: '+1 555 0100' }])
  })

  test('drops unknown kinds, missing fields and bad dates', () => {
    expect(cleanActions([
      { type: 'delete_everything', label: 'x' },
      { type: 'copy', label: 'Copy' },
      { type: 'remind', label: 'R', text: 'x', date: 'tomorrow' },
      { type: 'calendar', label: 'C', title: 'x' },
      { type: 'contact', label: 'S', name: 'Jo' },
    ])).toEqual([])
  })

  test('open: only https Google Docs and Drive links', () => {
    const doc = 'https://docs.google.com/document/d/1AbC_dEf-2/edit'
    expect(cleanActions([{ type: 'open', label: 'Open the doc', url: doc }])).toEqual([{ type: 'open', label: 'Open the doc', url: doc }])
    expect(cleanActions([{ type: 'open', label: 'Open', url: 'https://drive.google.com/file/d/1AbC/view' }])).toHaveLength(1)
    expect(cleanActions([
      { type: 'open', label: 'Open', url: 'http://docs.google.com/document/d/1' },
      { type: 'open', label: 'Open', url: 'https://evil.example.com/docs.google.com/' },
      { type: 'open', label: 'Open', url: 'https://docs.google.com.evil.example/x' },
      { type: 'open', label: 'Open', url: 'javascript:alert(1)' },
      { type: 'open', label: 'Open' },
    ])).toEqual([])
  })

  test('at most three actions, and nothing for non-arrays', () => {
    const many = Array.from({ length: 6 }, (_, i) => ({ type: 'copy', label: `C${i}`, value: 'v' }))
    expect(cleanActions(many)).toHaveLength(3)
    expect(cleanActions('copy')).toEqual([])
  })
})

describe('guide card', () => {
  test('a valid step', () => {
    expect(cleanGuide({ title: 'Furnace igniter check', kind: 'steps', step: 2, total: 4, text: 'Check 24 V on R and W.' }))
      .toEqual({ title: 'Furnace igniter check', kind: 'steps', step: 2, total: 4, text: 'Check 24 V on R and W.' })
  })

  test('shopping guides and the finished state', () => {
    expect(cleanGuide({ title: 'Shopping list', kind: 'shopping', step: 1, total: 5, text: 'Eggs' })).toMatchObject({ kind: 'shopping' })
    expect(cleanGuide({ done: true })).toEqual({ done: true })
  })

  test('rejects a step past the total or missing text', () => {
    expect(cleanGuide({ title: 'x', kind: 'steps', step: 5, total: 4, text: 'y' })).toBeUndefined()
    expect(cleanGuide({ title: 'x', kind: 'steps', step: 1, total: 4 })).toBeUndefined()
    expect(cleanGuide({ title: 'x', kind: 'dance', step: 1, total: 4, text: 'y' })).toBeUndefined()
    expect(cleanGuide(undefined)).toBeUndefined()
  })
})

describe('caption and flags', () => {
  test('caption is short plain text', () => {
    expect(cleanCaption('  Oak boards stacked in the garage  ')).toBe('Oak boards stacked in the garage')
    expect(cleanCaption(7)).toBeUndefined()
  })

  test('flags are only true when set to true', () => {
    expect(cleanReplyFlags({ chime: true, silent: 'yes', watch_done: true })).toEqual({ chime: true, watch_done: true })
    expect(cleanReplyFlags({})).toEqual({})
    expect(cleanReplyFlags({ council: true, whisper: true, chime: 1 })).toEqual({ council: true, whisper: true })
  })
})
