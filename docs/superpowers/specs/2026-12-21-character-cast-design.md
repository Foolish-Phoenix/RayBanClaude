# Character cast for audiobooks – design (2026-12-21)

## Why
The user wants Lyra's books read like a real audiobook: Lyra narrates, and each character speaks in a voice of their own,
the same voice every time. The voice test (omni-voice-natural `-Stage voices`) showed real readers' voices work
("the new clip works"); pitch-shifting Lyra or describing a voice to OmniVoice did not. The user also asked that
Claude's chapter pass judge how fast each quote should be said, and that the quote be read at that speed.
Both books are then re-voiced in one go (Trailer Park Elves from tab 14 with the held chapters, From Blood and Ash
from the start).

## Goals
- Every quote of a cast character is read in that character's voice from the voice bank; narration and speech tags
  ("he said shyly") stay Lyra.
- A character's voice never changes within a book once chosen.
- Claude chooses the voices from the bank's descriptions and the user's notes.
- Each quote is read at the pace its moment needs (a frightened rush, a slow tired line).
- The user can see and change a book's cast.

## Non-goals
- No new voices beyond the bank (30 readers); no voice design from descriptions (it sounded robotic).
- No change to how narration is read, nor to Chatterbox/Kokoro reading (cast is OmniVoice only).
- No app change (the app plays the MP3s as before).

## Anti-goals
- A character switching voice mid-book, or a she read by a man.
- Pops, clicks or a stray word before a line (fixed in the test: 80 Hz high-pass, fades, Whisper-checked clips).
- Lyra reading over-fast or over-slow: pace applies to quotes only.

## Approaches considered
1. **Cast from the voice bank, chosen by Claude (picked).** Real voices, consistent per book, Claude matches
   character to description.
2. Pitch-shift Lyra per character – tested, sounds processed; rejected by the user.
3. OmniVoice voice descriptions – tested (also stronger), the cast sounded more real; designed voices robotic.

## How it works
**1. Chapter pass (Haiku, one call per section as now).** The prompt also gives each quote's speaker and pace, and
lists the book's known characters so names stay the same. Answer, per quote: level (0–3, as now), speaker (a name, or
"?" when unsure / narrator-like), pace (−2 slow … +2 quick, 0 normal). New characters come with gender (m/f/?),
age (child/teen/adult/elderly) and a few words of manner. Labels files gain a version; older ones are asked again.

**2. Whole book labelled before voicing.** Before the first chapter is voiced, every chapter's pass runs (cheap, cached
per chapter). Then the cast is settled: a character with **3 or more quotes in the book** gets a voice
(*my call* – the user did not answer; fewer lines stay with Lyra so walk-ons don't use up the bank).

**3. Choosing voices (one Claude call per book, more only for characters met later).** Claude gets the characters
(most lines first) and the bank (id, describe, notes) and answers `{"Matthew": "m07", …}`. Code checks: the voice
exists, its gender matches (an unknown gender gets nothing), no voice twice in one book, never a voice whose notes
say "skip". If the bank runs out, the remaining characters stay with Lyra. Saved in `books/<id>/cast.json`
(`{characters: {name: {gender, age, manner, lines, voice}}}`), never changed once set; the user can edit it.

**4. Bank on the PC.** `omnivoice-setup.ps1` copies the bank's prompts into OmniVoice's voices as `bank-m07` etc. and
`voicebank.json` beside them; `server.py` answers `GET /voicebank` (id, gender, describe, notes only). The channel
reads it when casting.

**5. Voicing.** A quote of a cast character is its own piece in that voice; every quote's pace becomes OmniVoice's
`speed` (−2 0.85, −1 0.93, 0 1.0, +1 1.07, +2 1.15 – *my call*). Character pieces get the 80 Hz high-pass and 10/20 ms
fades before encoding. The length check of a take allows for its speed.

**6. Names** (asked earlier: "Agatha"): not in this step – the cast file has room for a pronunciation; the bracket
pronunciations are tested on the PC next, before the re-voice.

## Constraints
- channel TypeScript rules (no magic numbers, no loops/switch, regexes in `lib/patterns.ts`); MCP SDK stays ~1.32.
- Claude only answers with names, numbers and voice ids – it never rewrites book text.
- Book text, clips and audio never committed.

## Left to the builder
Prompt wording, file layout inside `cast.json`, how the bank list is trimmed for the prompt.
