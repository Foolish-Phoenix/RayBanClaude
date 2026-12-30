# Hydra Heads Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rename the app to Hydra and give it three heads (Atlas, Sage, Ziggy) that Claude picks per question, each with its own personality, Kokoro voice and look.

**Architecture:** Claude decides the head and tags it on the `reply` tool (`head` field). The app sends a head only when the user named one ("Hey Sage"); the server forces that head for the reply to that message. The server voices each reply with the head's Kokoro voice/speed; the app shows the head and, without server audio, varies the iPhone voice per head. Direct mode uses a `[atlas]` tag at the start of Claude's answer.

**Tech Stack:** Bun + TypeScript (channel), SwiftUI iOS 17.2 (app), Kokoro via the OpenAI-compatible TTS backend.

**Spec:** `docs/superpowers/specs/2026-12-10-hydra-heads-design.md`

## Global Constraints

- Head ids: `atlas`, `sage`, `ziggy`. Unknown or missing → `sage`.
- Defaults: Atlas `bm_george` speed 1.0 gold · Sage `af_heart` speed 0.95 cyan · Ziggy `am_puck` speed 1.1 magenta.
- Wake words: "Hey Hydra" (any head) and "Hey Atlas" / "Hey Sage" / "Hey Ziggy" (forced). "Hey Claude"/"Claudi" removed.
- Bundle ID, `raybanclaude://` scheme, keychain items, MCP server name `raybanclaude`, PC data folder: unchanged.
- Channel MCP SDK stays `~1.32`; `reply`/`edit_message` changes are additive (optional `head`).
- TS rules: no magic numbers, no loops/`switch`, every regex in `channel/lib/patterns.ts` with examples + regex101 link.
- Safety statements are said plainly by every head; answers stay 1–3 spoken sentences.
- Gateway mode (`server/`) and ElevenLabs: unchanged, single voice.

## Review Focus

1. Claude answers a forced head with a different `head` (or none) → the requested head still speaks (server override). Test in Task 2.
2. `edit_message` on a reply → keeps that reply's head voice, not Sage. Test in Task 2.
3. Kokoro unreachable or a head voice the server does not know → reply still arrives with `head`; app speaks with the head's iPhone voice. Test in Task 2 (no audio, head present).
4. Direct mode answer without a tag, or `[ ATLAS ]`/`[Ziggy]` with odd spacing/case → parsed, tag stripped, unknown → Sage with text unchanged. Covered in Task 5 by the `HeadTag.parse` debug self-check.
5. "Hey Sage" said mid-sentence ("I said hey sage earlier") → still a forced Sage wake word (same rule as today's earliest match); a normal sentence without "hey" + name does not wake. Checked in Task 4's matcher table.

---

### Task 1: Heads table on the server

**Files:**
- Create: `channel/lib/heads.ts`
- Modify: `channel/lib/constants.ts` (head defaults), `channel/lib/patterns.ts` (none needed unless a new regex), `channel/lib/tts.ts` (`speed` in the speech body)
- Test: `channel/test/heads.test.ts`, `channel/test/tts.test.ts`

**Interfaces:**
- Produces:
  - `HEAD_IDS = ['atlas', 'sage', 'ziggy'] as const`, `type HeadId`
  - `DEFAULT_HEAD: HeadId = 'sage'`
  - `cleanHead(raw: unknown): HeadId | undefined` (case-insensitive, trimmed)
  - `HEADS: Readonly<Record<HeadId, { name: string; role: string; personality: string }>>`
  - `headVoices(env: Record<string, string | undefined>): Record<HeadId, { voice: string; speed: number }>` reading `HEAD_ATLAS_VOICE`/`HEAD_ATLAS_SPEED` etc., invalid → default
  - `headsInstructions(): string` – the INSTRUCTIONS block describing the heads
  - `openAiSpeechBody(text, config: OpenAiTtsConfig & { speed?: number })` now adds `speed` when given

- [ ] **Step 1: Write the failing tests** in `channel/test/heads.test.ts`:
  - `cleanHead(' Atlas ')` → `'atlas'`; `cleanHead('hydra')`, `cleanHead(3)` → `undefined`
  - `headVoices({})` → `{ atlas: { voice: 'bm_george', speed: 1 }, sage: { voice: 'af_heart', speed: 0.95 }, ziggy: { voice: 'am_puck', speed: 1.1 } }`
  - `headVoices({ HEAD_ZIGGY_VOICE: 'af_bella+af_sky', HEAD_ZIGGY_SPEED: '1.3', HEAD_SAGE_SPEED: 'fast', HEAD_ATLAS_VOICE: 'bad voice' })` → Ziggy `af_bella+af_sky`/1.3, Sage speed 0.95, Atlas voice `bm_george`
  - speed outside 0.5–2.0 → default
  - `headsInstructions()` contains `'Atlas'`, `'Sage'`, `'Ziggy'`, `'head'` and `'requested'`
  - in `tts.test.ts`: `openAiSpeechBody('hi', { url, voice: 'am_puck', model: 'kokoro', speed: 1.1 })` → JSON with `speed: 1.1`; without `speed` → no `speed` key

- [ ] **Step 2: Run** `cd channel && bun test test/heads.test.ts test/tts.test.ts` → FAIL (module not found / missing speed)

- [ ] **Step 3: Implement** `channel/lib/heads.ts` and the `speed` option. Constants: `HEAD_MIN_SPEED = 0.5`, `HEAD_MAX_SPEED = 2.0`, default voices/speeds in `constants.ts`. Voice validation reuses `cleanTtsVoice`. Personality copy (spoken, short):
  - Atlas – "Atlas, the know-it-all: confident, precise, loves the details and explains the why; for specialty work – baking, electrical, plumbing, HVAC, cars, safety, documents."
  - Sage – "Sage, calm and collected: short, steady, reassuring answers; for general questions, search, surroundings, translation and phone tasks."
  - Ziggy – "Ziggy, whimsical: playful, curious, full of ideas but still useful; for creating – stories, recipes, names, gifts, plans, brainstorming."
  - Rules in the block: pick the head that fits; a message starting with `[Head: X – requested by the user]` must be answered as X, also for follow-ups until another head is requested; always pass `head` to reply; safety warnings plainly in every head; specialist modes lean Atlas; never say "as Atlas" – just be them.

- [ ] **Step 4: Run** the same tests → PASS; `bunx tsc --noEmit -p .` → exit 0

- [ ] **Step 5: Commit** `feat(channel): heads table with per-head Kokoro voices`

### Task 2: Heads through the channel (request → Claude → reply → voice)

**Files:**
- Modify: `channel/server.ts` (INSTRUCTIONS, `Inbound`, `buildInbound`, `deliver`, `reply`/`edit_message` tools + handlers, `generateTTS`, `WireOut` reply/edit, `tts` state)
- Test: `channel/test/channel.test.ts`

**Interfaces:**
- Consumes: Task 1 exports.
- Produces (wire): app → server message field `head?: HeadId`; server → app `reply`/`edit` field `head: HeadId` (always set). `generateTTS(text: string, head: HeadId)`.

- [ ] **Step 1: Write failing e2e tests** (extend the existing fake-Kokoro test style, before the lockout test):
  - `requested head reaches Claude`: WS message `{type:'message', id:'ios-h1', text:'Fix my faucet', head:'sage'}` → channel notification content starts with `[Head: Sage – requested by the user]` and meta has `head: 'sage'`.
  - `forced head wins over Claude's pick`: `reply {text:'Turn the valve.', reply_to:'ios-h1', head:'atlas'}` → app gets `head: 'sage'`; fake Kokoro got `voice: 'af_heart', speed: 0.95`.
  - `Claude's pick without a request`: reply `{text:'Once upon a time.', head:'ziggy'}` → `head: 'ziggy'`, Kokoro `am_puck`/1.1.
  - `missing/unknown head → sage`: reply `{text:'Hi.', head:'hydra'}` → `head: 'sage'`, tool result not an error.
  - `edit keeps the head`: `edit_message` on the Ziggy reply's id → `{type:'edit', head:'ziggy'}`, Kokoro `am_puck`.
  - `no Kokoro → head still sent`: backend `iphone`, reply with `head:'atlas'` → `head:'atlas'`, no `audio_b64`.

- [ ] **Step 2: Run** `cd channel && bun test test/channel.test.ts` → the new tests FAIL

- [ ] **Step 3: Implement**
  - INSTRUCTIONS: product name "Hydra", plus `headsInstructions()`. `reply` and `edit_message` schemas get `head: { type: 'string', enum: HEAD_IDS, description: … }`.
  - `Inbound.head` from `cleanHead(get('head'))`; `deliver` prefixes `[Head: ${HEADS[h].name} – requested by the user]\n` and adds `meta.head`; remember `session.requestedHeads.set(msg.id, head)` (cap with existing `C.MAX_ACTIVITY_ENTRIES`-style constant, drop oldest).
  - Reply head = requested head for `reply_to` ?? `cleanHead(args.head)` ?? `DEFAULT_HEAD`; store `session.replyHeads.set(id, head)` for edits.
  - `generateTTS(text, head)`: the `openai` backend uses `headVoices` state (loaded at start from env, updated by Task 3); ElevenLabs ignores the head.

- [ ] **Step 4: Run** `bun test` (all) → PASS; `bunx tsc --noEmit -p .` → 0

- [ ] **Step 5: Commit** `feat(channel): Claude picks a head, the requested head wins, each head has its own voice`

### Task 3: Dashboard – Hydra name, voice per head, test button

**Files:**
- Modify: `channel/server.ts` (`handleTtsConfig`, `ttsStatus`, new route `POST /api/tts/test` access `admin`), `channel/dashboard.html`, `channel/dashboard.js`, `channel/skills/configure/SKILL.md`
- Test: `channel/test/channel.test.ts`

**Interfaces:**
- Consumes: `headVoices`, `cleanTtsVoice`, Task 2's `generateTTS(text, head)`.
- Produces: `/api/tts` accepts `heads: { atlas?: { voice?: string; speed?: number }, … }` and returns `heads` in the status; `/api/tts/test` body `{ head }` → `audio/mpeg` bytes of the line `"Hi, I'm <Name>."` or HTTP 400 when the server voice is off.

- [ ] **Step 1: Failing tests:** saving `{ heads: { ziggy: { voice: 'af_bella', speed: 1.2 } } }` → `.env` gets `HEAD_ZIGGY_VOICE=af_bella`, `HEAD_ZIGGY_SPEED=1.2`, status shows it; `{ heads: { atlas: { voice: 'bad voice' } } }` → 400; `/api/tts/test {head:'sage'}` with fake Kokoro → 200 `audio/mpeg`, Kokoro got `Hi, I'm Sage.`; with backend `iphone` → 400.
- [ ] **Step 2: Run** → FAIL
- [ ] **Step 3: Implement.** Dashboard: page title and headings "Hydra"; in *Local TTS* one row per head (name, voice input, speed input, **Test** button that POSTs `/api/tts/test` and plays the returned blob with `new Audio(URL.createObjectURL(blob))`), saved by the existing **Save & use**. Badge text "Voice: Local TTS (3 heads)". SKILL.md lists the `HEAD_*` keys.
- [ ] **Step 4: Run** `bun test` → PASS; open `http://localhost:18790` locally with `bun server.ts` and check the three rows render (CSP: no inline script).
- [ ] **Step 5: Commit** `feat(dashboard): Hydra, voice and speed per head with a test button`

### Task 4: App – heads model and wake words

**Files:**
- Create: `ios/RayBanClaude/Models/Head.swift`
- Modify: `ios/RayBanClaude/Services/WakeWord.swift`

**Interfaces:**
- Produces:
  - `enum Head: String, CaseIterable, Identifiable, Codable { case atlas, sage, ziggy }` with `name`, `role` (one line for Settings), `color: Color` (gold/cyan/magenta from `HUDStyle`), `speechPitch: Float` (Atlas 0.85, Sage 1.0, Ziggy 1.2), `speechRate: Float` (multiplier of default: 1.0, 0.95, 1.08), `preferredGender: AVSpeechSynthesisVoiceGender` (male, female, male), `static let fallback: Head = .sage`, `init(wire: String?)` → fallback when unknown.
  - `WakeWord.Match` gains `let head: Head?` (nil = "Hey Hydra"). `WakeWord.command(in:)` returns `(head: Head?, command: String)?`.
  - `WakeWord.contextualStrings = ["Hey Hydra", "Hydra", "Hey Atlas", "Hey Sage", "Hey Ziggy"]`, `displayName = "“Hey Hydra” – or a head: “Hey Atlas”, “Hey Sage”, “Hey Ziggy”"`.

- [ ] **Step 1: Phrase table** (normalized words; greeting ∈ hey, hi, ok, okay, hello, oye, hallo): Hydra ← `hydra`, `hydro`, `haidra`, `hi dra` (as `["hi","dra"]` after greeting), `heidra`; Atlas ← `atlas`, `atlus`, `outlas`; Sage ← `sage`, `saige`, `sage's`; Ziggy ← `ziggy`, `ziggie`, `siggy`, `zigi`. Every phrase requires the greeting word first (no bare names – "sage" is a common word).
- [ ] **Step 2: Implement** `Head.swift` and the matcher change (earliest match wins, as today; the match records the head).
- [ ] **Step 3: Verify** with the "Build iOS app" workflow (no Swift toolchain locally): compile succeeds; `grep -rn "Hey Claude\|Claudi" ios/RayBanClaude` → only in comments about the old behavior, if any.
- [ ] **Step 4: Commit** `feat(ios): heads and Hydra wake words`

### Task 5: App – heads end to end (channel and direct)

**Files:**
- Modify: `Services/SpeechManager.swift` (`onWakeWord: ((Head?) -> Void)?`, `speak(_:head:)`, `speakWithApple` uses head voice), `Services/ClaudeBridge.swift` (`Outgoing.head: Head?` → `"head"`; `Reply.head: Head`; `onEdit` passes head), `Models/ChatModels.swift` (`TranscriptMessage.head: Head?`), `Services/DirectClaudeClient.swift` (system prompt with heads + tag rule; `Answer.head`), `ViewModels/SessionViewModel.swift`
- Create: `ios/RayBanClaude/Services/HeadTag.swift`

**Interfaces:**
- Consumes: Task 4 `Head`, `WakeWord` match head; Task 2 wire fields.
- Produces: `HeadTag.parse(_ text: String) -> (head: Head, text: String)` – leading `[atlas]` (any case, inner spaces) stripped; no/unknown tag → `(.sage, text)` unchanged. `SessionViewModel.@Published private(set) var activeHead: Head?` (head currently speaking or forced). `SessionViewModel.forcedHead: Head?` set by a named wake word, kept through `followUpTimeout` listening, cleared on "Hey Hydra", mic button, gesture, or when the exchange ends (`goIdle` after the follow-up window).

- [ ] **Step 1: HeadTag cases** (put them as a `#if DEBUG` static self-check called once at launch in debug builds, asserting): `"[atlas] Knead it."` → (.atlas, "Knead it.") · `"[ Ziggy ]Once"` → (.ziggy, "Once") · `"Hello"` → (.sage, "Hello") · `"[hydra] Hi"` → (.sage, "[hydra] Hi").
- [ ] **Step 2: Implement** the wiring: wake word → `forcedHead`; `bridge.send(... head: forcedHead)`; direct mode adds `[Head: Sage – requested by the user]` like the server and parses the tag; `handleReply`/`sendDirect` store the head on the transcript message, set `activeHead`, and pass it to `speak`; iPhone voice: best installed voice of the language with `preferredGender`, `pitchMultiplier`, `rate * speechRate`. Gateway replies: head `.sage`.
- [ ] **Step 3: Verify** iOS build green; debug self-check present.
- [ ] **Step 4: Commit** `feat(ios): Claude's head reaches the app, named heads are forced, per-head iPhone voice`

### Task 6: App – look, Baking mode, rename

**Files:**
- Modify: `Views/TranscriptView.swift` (assistant bubble: head name label + accent color), `Views/ContentView.swift` (status chip shows `activeHead` name/color while speaking), `Views/SettingsView.swift` ("Heads" section: name, role, wake word, color dot; footer about voices in the dashboard), `Models/VisionMode.swift` (new `baking` mode, Atlas-leaning prompt, icon `birthday.cake`), `Info.plist` (`CFBundleDisplayName` "Hydra", usage texts "Hydra …"), `Services/WakeWordIntents.swift` (titles/dialog "Hydra"), every UI string naming the app "RayBan Claude" → "Hydra"
- Modify: `ios/project.yml` `MARKETING_VERSION: "3.0.0"`, `CURRENT_PROJECT_VERSION: "14"`

- [ ] **Step 1: Find the strings:** `grep -rn "RayBan Claude" ios/RayBanClaude` → list; change user-facing ones only (keep "Claude Code", "Claude API key", "Claude subscription").
- [ ] **Step 2: Implement** the views and mode. Bubble label: head name in `hudMono(10)` uppercase in the head color above the text.
- [ ] **Step 3: Verify** iOS build green; demo screenshot workflow (`ios-screenshots.yml`) still builds.
- [ ] **Step 4: Commit** `feat(ios): Hydra name, head colors in the transcript, Baking mode`

### Task 7: Docs and final check

**Files:** `README.md` (Hydra + heads section), `STAND.md` (current state + open points: tune voices, mishearing variants on device), `docs/superpowers/specs/…` (status: implemented)

- [ ] **Step 1:** Update docs.
- [ ] **Step 2: Verify** `cd channel && bun test && bunx tsc --noEmit -p . && bun audit` → all pass; `cd server && npm run build` → ok; "Build iOS app" and "Test server" green on the PR head.
- [ ] **Step 3: Commit** `docs: Hydra and its heads`
