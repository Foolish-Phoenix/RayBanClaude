/**
 * Unit tests of the quiet-hour state (lib/idle.ts). Runs with `bun test`.
 */

import { describe, expect, test } from 'bun:test'
import { idleFileText, isAfterQuietHour } from '../lib/idle.ts'

const T0 = 1_700_000_000_000 // a fixed moment, ms since epoch
const MINUTE = 60_000
const HOUR = 60 * MINUTE

describe('quiet hour', () => {
  test('the file holds seconds and the recording flag', () => {
    expect(idleFileText({ last: T0, recordingSince: null }, T0)).toBe('last=1700000000\nrecording=0\n')
    expect(idleFileText({ last: T0, recordingSince: T0 }, T0 + HOUR)).toBe('last=1700000000\nrecording=1\n')
  })

  test('a recording flag left on for more than four hours is stale', () => {
    expect(idleFileText({ last: T0, recordingSince: T0 }, T0 + 5 * HOUR)).toBe('last=1700000000\nrecording=0\n')
  })

  test('memory is sent again only after an hour without messages', () => {
    expect(isAfterQuietHour({ last: T0, recordingSince: null }, T0 + 59 * MINUTE)).toBe(false)
    expect(isAfterQuietHour({ last: T0, recordingSince: null }, T0 + HOUR)).toBe(true)
  })
})
