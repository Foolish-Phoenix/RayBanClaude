import { describe, expect, test } from 'bun:test'
import { FEATURE_INSTRUCTIONS, HANDBOOK_FILE, handbookMarkdown } from '../lib/instructions.ts'

/** Everything Claude can know: the inline instructions plus the handbook it reads on demand */
const allText = () => `${FEATURE_INSTRUCTIONS.join('\n')}\n${handbookMarkdown()}`

describe('feature instructions', () => {
  test('code mode: handbook section with sync, summary and the Bella/Atlas split', () => {
    const book = handbookMarkdown()
    expect(book).toContain('CODE MODE')
    expect(book).toContain('code_project sync')
    expect(book).toContain('SUMMARY.md')
    expect(book).toContain('Bella')
    expect(book).toContain('Atlas')
    expect(book).toContain('code_post')
    expect(book).toContain('Needs you')
    expect(book).toContain('code_compact')
    expect(FEATURE_INSTRUCTIONS.join('\n')).toContain('code projects')
  })

  test('google docs: handbook section makes the doc in one call and sends an open button', () => {
    const book = handbookMarkdown()
    expect(book).toContain('GOOGLE DOCS')
    expect(book).toContain('create_file')
    expect(book).toContain('text/html')
    expect(book).toContain('type: "open"')
    expect(book).toContain('never pretend')
    expect(FEATURE_INSTRUCTIONS.join('\n')).toContain('Google Docs')
  })

  test('photo editing: quick edits attach the file, enhance replies at once and never waits', () => {
    const book = handbookMarkdown()
    expect(book).toContain('PHOTO EDITING')
    expect(book).toContain('photo_edit')
    expect(book).toContain('crop before enhance')
    expect(book).toContain('do not reply again')
    expect(FEATURE_INSTRUCTIONS.join('\n')).toContain('photo editing')
  })

  test('conversations: titles on new ones, earlier turns are facts, summaries on request', () => {
    const text = FEATURE_INSTRUCTIONS.join('\n')
    expect(text).toContain('[New conversation')
    expect(text).toContain('title')
    expect(text).toContain('conversation_summary')
  })

  test('"what can you do?" is answered with an overview, app-only features included', () => {
    const text = allText()
    expect(text).toContain('WHAT BALAUR CAN DO')
    expect(text).toContain('Without the PC the app itself answers')
    expect(text).toContain('AirPods')
    expect(text).toContain('five tabs')
  })

  test('council mode only on request, and in a fixed order of heads', () => {
    const text = allText()
    expect(text).toContain('only when the user says "council"')
    expect(text.indexOf('Atlas – the strict')).toBeLessThan(text.indexOf('Bella – a creative'))
    expect(text.indexOf('Bella – a creative')).toBeLessThan(text.indexOf('Sage – a one-sentence'))
  })

  test('server changes need a yes; sizes are estimates; whispers get whisper: true', () => {
    const text = allText()
    expect(text).toContain('ONLY after the user says yes')
    expect(text).toContain('credit card (85.6 × 54 mm)')
    expect(text).toContain('whisper: true')
  })

  test('made files are attached with reply files; meeting transcripts become a note with a summary', () => {
    const text = allText()
    expect(text).toContain('MAKING FILES')
    expect(text).toContain('attach it with reply files')
    expect(text).toContain('[Meeting recording transcript')
    expect(text).toContain('note_save')
  })

  test('colour readings: resistor bands, no doneness temperature from colour; heads can hand over', () => {
    const text = allText()
    expect(text).toContain('COLOURS')
    expect(text).toContain('yellow, violet, red = 4.7 kΩ')
    expect(text).toContain('Never give a doneness temperature from colour')
    expect(text).toContain('HANDING OVER BETWEEN HEADS')
  })

  test('rare topics live in the handbook; the inline part points to it and keeps the safety rules', () => {
    const inline = FEATURE_INSTRUCTIONS.join('\n')
    expect(inline).toContain(`Read ${HANDBOOK_FILE} first`)
    expect(inline).toContain('server changes only after the user says yes')
    expect(inline).toContain('never a meat temperature from')
    expect(inline).not.toContain('WHAT BALAUR CAN DO')
    expect(handbookMarkdown()).toContain('WHAT BALAUR CAN DO')
    expect(inline).toContain('LIVE TRANSLATOR') // needed on every translated sentence – stays inline
  })
})
