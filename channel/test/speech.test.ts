/**
 * Unit tests of the reply splitting for faster speech (lib/speech.ts). Runs with `bun test`.
 */

import { describe, expect, test } from 'bun:test'
import { spokenForm, splitForSpeech } from '../lib/speech.ts'

describe('splitting a reply for speech', () => {
  test('a short first sentence takes the next one along', () => {
    expect(splitForSpeech('Sure. The pie bakes for 45 minutes at 200 degrees. Let it cool before slicing.')).toEqual({
      first: 'Sure. The pie bakes for 45 minutes at 200 degrees.',
      rest: 'Let it cool before slicing.',
    })
  })

  test('a long first sentence goes alone', () => {
    expect(splitForSpeech('Red oak is the safest match for your table. Ash also works!')).toEqual({
      first: 'Red oak is the safest match for your table.',
      rest: 'Ash also works!',
    })
  })

  test('a one-sentence reply has no rest', () => {
    expect(splitForSpeech('Timer for ten minutes is running.')).toEqual({ first: 'Timer for ten minutes is running.', rest: '' })
  })

  test('prices and line breaks', () => {
    expect(splitForSpeech('That costs 3.50 dollars at the bakery down the road.\nWant the address?')).toEqual({
      first: 'That costs 3.50 dollars at the bakery down the road.',
      rest: 'Want the address?',
    })
  })

  test('a very long first sentence starts at a comma once five words are there', () => {
    const text = 'The heating element in your oven is the coiled bar at the bottom, and if it no longer glows red after ten minutes it has most likely burnt out. Replace it.'
    expect(splitForSpeech(text)).toEqual({
      first: 'The heating element in your oven is the coiled bar at the bottom,',
      rest: 'and if it no longer glows red after ten minutes it has most likely burnt out. Replace it.',
    })
  })

  test('a comma after fewer than five words does not split', () => {
    const text = 'Yes, the heating element in your oven is the coiled bar at the bottom of the oven behind the panel and it is burnt out.'
    expect(splitForSpeech(text)).toEqual({ first: text, rest: '' })
  })
})

describe('how the name is said', () => {
  test('Balaur is voiced as Bay-lore, in any case, only as a whole word', () => {
    expect(spokenForm('Hi, I am Balaur.')).toBe('Hi, I am Bay-lore.')
    expect(spokenForm("BALAUR's heads: Atlas, balaur")).toBe("Bay-lore's heads: Atlas, Bay-lore")
    expect(spokenForm('Balaurs')).toBe('Balaurs')
    expect(spokenForm('Nothing to change')).toBe('Nothing to change')
  })
})
