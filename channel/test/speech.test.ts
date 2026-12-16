/**
 * Unit tests of the reply splitting for faster speech (lib/speech.ts). Runs with `bun test`.
 */

import { describe, expect, test } from 'bun:test'
import { spokenAbbreviations, spokenForm, splitForSpeech } from '../lib/speech.ts'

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

describe('titles are said in full, so the voice does not stop after them', () => {
  test('Mr., Mrs., Ms., Dr. and other titles before a name lose the period', () => {
    expect(spokenAbbreviations('Mr. Winchester met Mrs. Hale and Ms. Lee.')).toBe('Mister Winchester met Missus Hale and Miz Lee.')
    expect(spokenAbbreviations('Dr. Jones, Prof. Ash, Capt. Reed, Lt. Dan, Sgt. Pepper, Rev. Green, Mt. Hood'))
      .toBe('Doctor Jones, Professor Ash, Captain Reed, Lieutenant Dan, Sergeant Pepper, Reverend Green, Mount Hood')
  })

  test('Jr., Sr. and vs. keep a full stop only where a new sentence starts', () => {
    expect(spokenAbbreviations('John Smith Jr. said hi. Then Sam Sr. He left.')).toBe('John Smith Junior said hi. Then Sam Senior. He left.')
    expect(spokenAbbreviations('Elves vs. goblins')).toBe('Elves versus goblins')
  })

  test('words that only end like a title are left alone', () => {
    expect(spokenAbbreviations('He said Hmmr. Then dry. And Mr.')).toBe('He said Hmmr. Then dry. And Mister')
    expect(spokenAbbreviations('MR. SMITH')).toBe('MR. SMITH')
  })

  test('a reply is not split after a title', () => {
    expect(splitForSpeech('Mr. Winchester fixed the sewer line for the whole park today. Then he slept.').first)
      .toBe('Mister Winchester fixed the sewer line for the whole park today.')
  })
})
