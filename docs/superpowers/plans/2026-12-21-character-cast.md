# Character cast Implementation Plan

> Executed inline (executing-plans). Steps are test-first.

**Goal:** Lyra narrates, each book character speaks in a fixed voice from the voice bank, each quote at the pace Claude judged.
**Spec:** docs/superpowers/specs/2026-12-21-character-cast-design.md

## Global Constraints
- channel TypeScript: no magic numbers (constants.ts), no loops/switch, regexes in lib/patterns.ts with example + regex101 link.
- Claude answers names, numbers and voice ids only; never book text. Voice ids checked against the bank.
- Cast applies to OmniVoice only; Chatterbox/Kokoro read as before.

## Review Focus
- A labels file from before (no version) → asked again, not read as "no speakers".
- Claude names the same person two ways ("Matt", "Matthew") → known names are in the prompt; else two entries (stays consistent per name).
- Bank unreachable (old server.py) → book waits like a PC that is off, not voiced without cast.
- More cast-worthy characters than bank voices of a gender → the rest stay Lyra.
- A voice the user noted "skip", or a gender mismatch, from Claude → refused.

### Task 1: labels carry speaker, pace and characters (lib/book-labels.ts)
- Produces: `Labels.speakers?: Record<number,string>`, `Labels.paces?: Record<number,Pace>` (Pace −2…2),
  `Labels.characters?: Record<string,CharacterInfo>`; `labelPrompt(text, known: string[])`;
  `parseLabels` accepts `{"Q":{"1":{"l":2,"s":"Matthew","p":-1}},"C":{"Matthew":{"g":"m","a":"elderly","m":"shy"}}}`
  and the old `{"Q":{"1":2}}`; `runLabelPass(marked, run, model, sectionChars, known)`;
  `LABELS_VERSION = 2`, `labelsUpToDate(raw)`; file written with `version`.
- Tests: book-labels.test.ts.

### Task 2: pieces carry voice and speed (lib/book-labels.ts)
- `voicePieces(marked, labels, max, cast?: CastVoices)`; `CastVoices = { voices: Record<string,string>, paces: boolean }`;
  a quote with a cast speaker → `voice`; a quote with pace ≠ 0 → `speed` (PACE_SPEEDS); runs merge only when level,
  voice and speed match.

### Task 3: the cast (lib/book-cast.ts)
- `tally(labels: Labels[])`, `castWorthy(tally)`, `parseBank(json)`, `castPrompt(...)`, `parseCastAnswer(...)`,
  `settleCast(existing, tally, bank, ask)`, `castVoices(cast)`, `readCast/writeCast`.

### Task 4: pipeline (lib/book-pipeline.ts)
- deps `cast?: { bank(): Promise<BankVoice[]|null>, ask(prompt): Promise<string|null> }`; style `cast: boolean`;
  before voicing: every chapter labelled (known names grow), cast settled and saved; bank null → VOICE_OFFLINE.
- `tts(text, level, voice?, speed?)`; a character piece: `fadeEdges` + high-pass before encoding.

### Task 5: server.ts + PC
- bookTts passes voice (`bank-<id>`) and speed (× BOOK_OMNIVOICE_SPEED) to OmniVoice; Pace per voice.
- server.py `GET /voicebank`; omnivoice-setup.ps1 copies the bank (prompts → `bank-<id>.pt`, voicebank.json).
- Docs: AUDIOBOOKS.md, STAND.md.
