/**
 * Audiobooks: Claude's one structure pass – line numbers only, checked and retried in code.
 */

import { describe, expect, test } from 'bun:test'
import { claudeCommand, parseStructure, runStructurePass, sections, structurePrompt } from '../lib/book-claude.ts'
import type { Runner } from '../lib/photo-edit-run.ts'

const SECTION = 1500

describe('sections', () => {
  test('sections cover every line once', () => {
    expect(sections(3200, SECTION)).toEqual([{ from: 0, to: 1499 }, { from: 1500, to: 2999 }, { from: 3000, to: 3199 }])
  })
})

describe('parsing', () => {
  test('parseStructure keeps only lines in the section', () => {
    const raw = 'Here you go:\n{"chapters":[{"line":40,"title":"Two"},{"line":9999,"title":"Far"},{"line":3,"title":"One"}],'
      + '"skip":[{"from":0,"to":2}],"footnoteMarkers":true}\nDone.'
    const s = parseStructure(raw, 0, 100)
    expect(s?.chapters).toEqual([{ line: 3, title: 'One' }, { line: 40, title: 'Two' }])
    expect(s?.skip).toEqual([{ from: 0, to: 2 }])
    expect(s?.footnoteMarkers).toBe(true)
  })

  test('not JSON is no structure', () => {
    expect(parseStructure('sorry', 0, 10)).toBeNull()
    expect(parseStructure('{"chapters": 3}', 0, 10)).toBeNull()
  })

  test('long titles are cut', () => {
    const s = parseStructure(`{"chapters":[{"line":1,"title":"${'x'.repeat(200)}"}],"skip":[],"footnoteMarkers":false}`, 0, 10)
    expect(s?.chapters[0]?.title.length).toBe(80)
  })

  test('the prompt says what to read and skip and asks for JSON only', () => {
    const p = structurePrompt('L0: Hello', true, true)
    expect(p).toContain('L0: Hello')
    expect(p).toContain('table of contents')
    expect(p).toContain('JSON')
  })

  test('the first section also asks for the title and author from the title page', () => {
    expect(structurePrompt('L0: Hello', true, false)).toContain('"book":{"title"')
    expect(structurePrompt('L0: Hello', false, true)).not.toContain('"book":{"title"')
  })

  test('parseStructure keeps the book title and author, cut and trimmed', () => {
    const raw = `{"chapters":[],"skip":[],"footnoteMarkers":false,"book":{"title":" Dune ","author":"${'y'.repeat(200)}"}}`
    expect(parseStructure(raw, 0, 10)?.book).toEqual({ title: 'Dune', author: 'y'.repeat(120) })
    expect(parseStructure('{"chapters":[],"skip":[],"book":{"title":3}}', 0, 10)?.book).toEqual({})
    expect(parseStructure('{"chapters":[],"skip":[]}', 0, 10)?.book).toBeUndefined()
  })

  test('the command starts Claude without tools or MCP servers', () => {
    expect(claudeCommand('sonnet')).toEqual(['claude', '-p', '--model', 'sonnet', '--output-format', 'text', '--allowedTools', '', '--strict-mcp-config'])
  })
})

describe('the pass', () => {
  test('bad Claude output is retried once, then fails', async () => {
    let calls = 0
    const run: Runner = async () => { calls += 1; return { ok: true, stdout: 'sorry' } }
    await expect(runStructurePass(['a', 'b'], run, 'sonnet')).rejects.toThrow("Claude's chapter pass failed")
    expect(calls).toBe(2)
  })

  test('a retry that works is used', async () => {
    let calls = 0
    const run: Runner = async () => {
      calls += 1
      return { ok: true, stdout: calls === 1 ? 'sorry' : '{"chapters":[{"line":0,"title":"One"}],"skip":[],"footnoteMarkers":false}' }
    }
    const s = await runStructurePass(['a', 'b'], run, 'sonnet')
    expect(s.chapters).toEqual([{ line: 0, title: 'One' }])
  })

  test('sections are merged', async () => {
    const lines = Array.from({ length: 2000 }, (_, i) => `line ${i}`)
    const run: Runner = async (_cmd, _ms, stdin) => {
      const first = Number((stdin ?? '').match(/L(\d+):/)?.[1])
      return { ok: true, stdout: JSON.stringify({ chapters: [{ line: first + 1, title: `At ${first}` }], skip: [], footnoteMarkers: first > 0 }) }
    }
    const s = await runStructurePass(lines, run, 'sonnet')
    expect(s.chapters).toEqual([{ line: 1, title: 'At 0' }, { line: 1501, title: 'At 1500' }])
    expect(s.footnoteMarkers).toBe(true)
  })

  test('no chapter anywhere fails', async () => {
    const run: Runner = async () => ({ ok: true, stdout: '{"chapters":[],"skip":[],"footnoteMarkers":false}' })
    await expect(runStructurePass(['a'], run, 'sonnet')).rejects.toThrow("Claude's chapter pass failed")
  })
})
