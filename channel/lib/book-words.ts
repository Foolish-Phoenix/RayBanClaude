/**
 * Lyra's takes checked by ear: Whisper (on the server's processor, scripts/book-words.py) says which words it hears and
 * when; they are matched against the piece's text. A take whose words are missing or cut off is read again; in a good
 * take only the words are kept – Chatterbox's noises come before the first, between sentences and after the last.
 */

import * as C from './constants.ts'
import { ELLIPSIS_GAP, PHRASE_BREAK, SENTENCE_END, WORD_TOKEN } from './patterns.ts'

/** A word Whisper heard, with its start and end in seconds */
export interface Heard { readonly word: string; readonly start: number; readonly end: number }

/** A word of the text, and whether a sentence ends after it */
export interface TextWord { readonly word: string; readonly end: boolean }

/** Is the take right (read again if not), and the stretches of it to keep (null: keep it all) */
export interface WordCheck { readonly ok: boolean; readonly keep: Array<[number, number]> | null }

const normal = (word: string): string => word.toLowerCase().replaceAll('’', "'")

/** The text's words in lower case, each marked when a sentence ends after it */
export function textWords(text: string): TextWord[] {
  const found = [...text.matchAll(WORD_TOKEN)]
  return found.map((m, i) => {
    const next = found[i + 1]
    const gap = text.slice(m.index! + m[0].length, next ? next.index : text.length)
    return { word: normal(m[0]), end: SENTENCE_END.test(gap) }
  })
}

/** A pause between two words heard in a row (seconds in the take) and the longest it may be by its punctuation */
export interface WordGap { readonly from: number; readonly to: number; readonly max: number }

/**
 * Every boundary between two words Whisper heard, with the longest pause it may have by the text's punctuation. Where
 * Whisper misheard or missed a word, the boundary may be as long as any punctuation in the stretch of text it stands for.
 */
export function wordGaps(text: string, heard: readonly Heard[]): WordGap[] {
  const found = [...text.matchAll(WORD_TOKEN)]
  const gapsAfter = found.map((m, i) => text.slice(m.index! + m[0].length, found[i + 1] ? found[i + 1]!.index : text.length))
  const lists = listCommas(gapsAfter)
  const limits = gapsAfter.map((gap, i) =>
    ELLIPSIS_GAP.test(gap) ? C.GAP_MAX_PHRASE_S : SENTENCE_END.test(gap) ? C.GAP_MAX_SENTENCE_S
      : gap.includes(C.BREAK_MARK_CHAR) ? C.GAP_MAX_BREAK_S : lists.has(i) ? C.GAP_MAX_LIST_S
        : PHRASE_BREAK.test(gap) ? C.GAP_MAX_PHRASE_S : C.GAP_MAX_WORD_S)
  const said = heard.map(h => [...h.word.matchAll(WORD_TOKEN)].map(m => normal(m[0])).join(' '))
  const pairs = matchInOrder(textWords(text).map(w => w.word), said)
  return heard.slice(0, -1).map((h, k): WordGap => {
    const before = pairs.filter(([, j]) => j <= k).at(-1)
    const after = pairs.find(([, j]) => j > k)
    const max = before && after && before[1] === k && after[1] === k + 1 && after[0] === before[0] + 1
      ? limits[before[0]]!
      : Math.max(C.GAP_MAX_WORD_S, ...limits.slice(before ? before[0] : 0, after ? after[0] : limits.length))
    return { from: h.end, to: heard[k + 1]!.start, max }
  })
}

/**
 * The word gaps that are commas in a list: a comma with a short item (LIST_ITEM_WORDS at most) on each side, next to
 * another such comma ("oranges, pears, and plums" - both commas; "She stopped, and he left" - no list)
 */
function listCommas(gaps: readonly string[]): Set<number> {
  const breaks = gaps.flatMap((g, i) => (PHRASE_BREAK.test(g) || SENTENCE_END.test(g) ? [i] : []))
  const short = breaks.flatMap((b, k) => {
    const before = b - (k > 0 ? breaks[k - 1]! : -1)
    const after = (k + 1 < breaks.length ? breaks[k + 1]! : gaps.length - 1) - b
    return gaps[b]!.trim().startsWith(',') && before <= C.LIST_ITEM_WORDS && after <= C.LIST_ITEM_WORDS ? [k] : []
  })
  const inRun = short.filter(k => short.includes(k - 1) || short.includes(k + 1))
  return new Set(inRun.map(k => breaks[k]!))
}

/** The words of `a` and `b` that match in order (longest common run): pairs of indexes */
function matchInOrder(a: readonly string[], b: readonly string[]): Array<[number, number]> {
  const rows = a.reduceRight<number[][]>((table, wa, i) => {
    const below = table[0]!
    const row = b.reduceRight<number[]>((r, wb, j) =>
      [wa === wb ? below[j + 1]! + 1 : Math.max(below[j]!, r[0]!), ...r], [0])
    return [row, ...table]
  }, [new Array<number>(b.length + 1).fill(0)])
  const walk = (i: number, j: number): Array<[number, number]> => {
    if (i >= a.length || j >= b.length) return []
    if (a[i] === b[j]) return [[i, j], ...walk(i + 1, j + 1)]
    return rows[i + 1]![j]! >= rows[i]![j + 1]! ? walk(i + 1, j) : walk(i, j + 1)
  }
  return walk(0, 0)
}

/**
 * Checks a take by the words heard in it. Right: at least 80 % of the text's words heard in order, and its end there –
 * the last word heard, or up to 2 last words heard as other words (a piece under 4 words always passes). Kept: from
 * just before the first word to just after the last, with the gap after a sentence's last word silenced – only where
 * the words on both sides were heard, so a word Whisper missed is never cut.
 */
export function wordCheck(text: string, heard: readonly Heard[]): WordCheck {
  const words = textWords(text)
  const said = heard.map(h => [...h.word.matchAll(WORD_TOKEN)].map(m => normal(m[0])).join(' '))
  const pairs = matchInOrder(words.map(w => w.word), said)
  const last = pairs[pairs.length - 1]
  // the text's last words not matched, and the heard word in the place of its last one (a mishearing such as "hiss")
  const missing = last ? words.length - 1 - last[0] : words.length
  const spoken = said.map((w, i) => (w ? i : -1)).filter(i => last !== undefined && i > last[1])
  const end = last === undefined ? undefined : missing === 0 ? last[1] : missing <= C.WORD_END_MISHEARD ? spoken[missing - 1] : undefined
  const short = words.length < C.WORD_CHECK_MIN_WORDS
  const ok = short || (end !== undefined && (pairs.length + missing) / words.length >= C.WORD_MATCH_SHARE)
  if (!ok || end === undefined) return { ok, keep: null }
  const first = pairs[0]!
  const start = first[0] === 0 ? Math.max(0, heard[first[1]]!.start - C.WORD_KEEP_BEFORE_S) : 0
  const keep = pairs.slice(0, -1).reduce<Array<[number, number]>>((spans, [t, h], k) => {
    const [nt, nh] = pairs[k + 1]!
    const after = heard[h]!.end + C.WORD_KEEP_AFTER_S
    const before = heard[nh]!.start - C.WORD_KEEP_BEFORE_S
    if (!words[t]!.end || nt !== t + 1 || before <= after) return spans
    const open = spans[spans.length - 1]!
    return [...spans.slice(0, -1), [open[0], after], [before, before]]
  }, [[start, start]])
  const open = keep[keep.length - 1]!
  return { ok, keep: [...keep.slice(0, -1), [open[0], heard[end]!.end + C.WORD_KEEP_AFTER_S]] }
}
