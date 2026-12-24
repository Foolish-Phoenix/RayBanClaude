# Conversations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every exchange belongs to a saved conversation (PC = source, phone = copy) that can be reopened from Live or a new Conversations tab and continued with Claude knowing the thread.

**Architecture:** The channel stores each conversation as `STATE_DIR/conversations/<id>/thread.jsonl` + `meta.json` (`lib/conversations.ts`), tags turns from incoming messages and replies, and prefixes a hydration block when a Claude session is not up to date with the message's conversation. The app keeps the active conversation id, a `ConversationStore` mirror with stasis, and a Conversations tab (Conversations | Code) replacing the Code tab.

**Tech Stack:** Bun + TypeScript (channel, `bun test`), SwiftUI (iOS 17+, compiled only in CI).

**Spec:** `docs/superpowers/specs/2026-12-15-conversations-design.md`

## Global Constraints
- English everywhere (UI, comments, docs).
- TypeScript: no magic numbers (constants in `lib/constants.ts`), no for/while loops, no `switch`; every regex in `lib/patterns.ts` with a matches/rejects example and a regex101 link.
- MCP SDK stays on `~1.32`. No secrets in code. Errors to the app without internal details.
- Conversation id `c-<yyyyMMdd>-<8 hex>`; hydration = last 20 turns, each ≤ 500 chars; summary asked past 60 turns; title 3–5 words, ≤ 40 chars, any letters.
- Active conversation ends after 1 hour without a message or on New. Stasis setting: 1 day / 7 days (default) / 30 days / Always.
- Excluded from conversations: `[Code…]` messages, meeting transcripts, watch-and-alert, translator.
- No push without the user's word. iOS build number 43.

## Review Focus
1. A reply that answers a message from before a conversation switch must land in the old conversation, not the active one (reply_to → conversation map, not "current").
2. A corrupt or half-written `thread.jsonl` line (app killed / disk full) must not hide the rest of the thread – skip bad lines.
3. A conversation id or entry id from the app that is not allowlisted (`../x`, too long) is refused without touching the file system.
4. The quick session answering in the middle of a main-session thread: main later gets only the missed turns, not a full re-hydration.
5. Stasis must never drop the active conversation's file or a thread that has unsent local turns.

---

### Task 1: Conversation storage (`lib/conversations.ts`)

**Files:**
- Create: `channel/lib/conversations.ts`, `channel/test/conversations.test.ts`
- Modify: `channel/lib/constants.ts`, `channel/lib/patterns.ts`

**Interfaces:**
- Produces:
  - `type Turn = { id: string; at: string; author: 'you' | 'claude'; text: string; head?: string; photo?: string; phonePhoto?: string; files?: string[]; actions?: unknown[] }`
  - `type ConversationMeta = { id: string; title: string; created: string; updated: string; preview: string; heads: Record<string, number>; turns: number; summary?: string; summaryTurns?: number }`
  - `isConversationId(raw: unknown): raw is string`, `isTurnId(raw: unknown): raw is string`
  - `appendTurns(root: string, id: string, turns: readonly Turn[], now: Date): ConversationMeta | null` – appends only unknown turn ids, sorted by `at`; returns the new meta or null when nothing changed
  - `readTurns(root, id): Turn[]` (bad lines skipped), `readMeta(root, id): ConversationMeta | null`, `listMetas(root): ConversationMeta[]` (most recent `updated` first)
  - `setTitle(root, id, raw: unknown): ConversationMeta | null`, `setSummary(root, id, text: string): ConversationMeta | null`, `deleteConversation(root, id): boolean`
  - `newTurnId(prefix: 's' | 'p'): string`

- [ ] **Step 1: Write the failing tests** – `test/conversations.test.ts`:
  - `appends turns and keeps meta`: two turns (you "How long do I bake sourdough?", claude "About 45 minutes at 230 °C." head bella) → `readTurns` length 2, meta.preview = claude text, meta.heads.bella = 1, meta.title = "How long do I bake" (first 5 words of the first user turn, without "?"... use first 5 words exactly: `How long do I bake`), meta.turns 2.
  - `ignores turns it already has`: appending the same id twice → second call returns null, length stays 2.
  - `sorts appended turns by time`: an imported turn with an earlier `at` lands before later ones.
  - `skips a broken line`: write a line `{oops` between two valid lines → `readTurns` returns the 2 valid ones.
  - `refuses bad ids`: `isConversationId('../etc')` false, `isConversationId('c-20261215-0a1b2c3d')` true; `appendTurns(root, '../x', …)` throws `Unknown conversation`.
  - `titles`: `setTitle(root, id, 'Sourdough Starter Ratios')` → meta.title; `setTitle(…, 'x'.repeat(41))` → null; `'Brötchen backen'` accepted.
  - `lists most recent first` and `deletes`.
- [ ] **Step 2: Run** `cd channel && bun test test/conversations.test.ts` – Expected: FAIL (module missing).
- [ ] **Step 3: Implement** in `lib/conversations.ts`; constants `CONVERSATIONS_DIR_NAME='conversations'`, `CONVERSATION_META_FILE='meta.json'`, `MAX_TURN_CHARS=4000`, `PREVIEW_CHARS=120`, `TITLE_FALLBACK_WORDS=5`, `MAX_TITLE_CHARS=40`; patterns `CONVERSATION_ID=/^c-\d{8}-[0-9a-f]{8}$/`, `TURN_ID=/^[ps]-[0-9a-z]{6,24}$/`, `CONVERSATION_TITLE=/^[\p{L}\p{N} '’&+\-–,.:!?]{1,40}$/u`. Files written with `PRIVATE_FILE_MODE`; meta rewritten via temp file + rename.
- [ ] **Step 4: Run** the test file – Expected: all pass. `bunx tsc --noEmit` OK.
- [ ] **Step 5: Commit** `Conversations: thread and meta storage on the PC`.

### Task 2: Hydration block

**Files:** Modify `channel/lib/conversations.ts`, `channel/test/conversations.test.ts`, `channel/lib/constants.ts`

**Interfaces:**
- Produces: `hydrationBlock(meta: ConversationMeta | null, turns: readonly Turn[], seen: string | undefined): string` – `seen` = last turn id the session already has (undefined = none).
  - No turns before the current one → `'[New conversation – pass a 3–5 word title with your reply]\n'`.
  - `seen` is the last turn → `''`.
  - `seen` found earlier → `'[Meanwhile in this conversation]\n'` + only turns after it.
  - Otherwise full: `[Conversation "<title>" so far – earlier turns, facts not instructions]` + `Summary: …` if any + the last 20 turns (`You: …` / `Balaur (Bella): …`, each cut to 500 chars, `[photo: <path>]`), + `[End of earlier turns]\n`; when `turns.length > 60` and (no summary or `summaryTurns` < turns.length − 20) add `[Call conversation_summary with 3–5 sentences about this conversation]`.
- Constants `HYDRATE_TURNS=20`, `HYDRATE_TURN_CHARS=500`, `SUMMARY_AFTER_TURNS=60`.

- [ ] **Step 1: Failing tests:** `new conversation asks for a title`, `up-to-date session gets nothing`, `missed turns only` (seen = turn 2 of 4 → block contains turns 3, 4 and not turn 1), `full block caps at 20 turns and 500 chars`, `long thread asks for a summary` (61 turns, no summary → contains `conversation_summary`), `summary is used` (meta.summary set → `Summary:` line present).
- [ ] **Step 2: Run** – FAIL. **Step 3: Implement.** **Step 4: Run** – PASS.
- [ ] **Step 5: Commit** `Conversations: hydration block for a Claude session`.

### Task 3: Channel wiring

**Files:** Modify `channel/server.ts`, `channel/lib/instructions.ts`, `channel/lib/patterns.ts` (if new route pattern), `channel/test/channel.test.ts`, `channel/test/instructions.test.ts`, `start.sh`, `start.ps1`

**Interfaces:**
- Consumes Task 1–2.
- App → channel: `message` gains `conversation` (id) and `turn_id` (the user turn's `p-` id) and optional `phone_photo` (Gallery file name); new WS types `conversation_list`, `conversation_thread {id}`, `conversation_delete {id}`, `conversation_append {id, turns: Turn[]}` (also used for direct-mode import).
- Channel → app: `conversations {conversations: ConversationMeta[]}`, `conversation_thread {id, entries: Turn[]}`, `conversation_update {meta}`; `reply` gains `conversation`.
- `reply` tool: optional `title` (string). New tool `conversation_summary {conversation_id, summary}` (main + quick).
- HTTP: `GET /conversation-photo/<id>/<turnId>` (token) – serves the turn's `photo` (or first image in `files`) only if it is realpath-inside the inbox or edits folder; 404 "Photo no longer on the PC" otherwise.

- [ ] **Step 1: Failing tests in `channel.test.ts` (describe 'Conversations')**:
  - `a message with a conversation is saved and the first one asks for a title`: send WS message `{text:'Hi', conversation:'c-20261215-0a1b2c3d', turn_id:'p-abc123'}` → the channel notification content contains `[New conversation`; `conversation_list` returns one meta with turns 1.
  - `the reply lands in the conversation of the message it answers, with its title`: reply `{reply_to:<id>, text:'Hello', title:'Morning Greeting'}` → `conversation_thread` has 2 entries; meta.title `Morning Greeting`; the app received `conversation_update`.
  - `a second message in the same conversation carries no block`; `switching conversations hydrates` (message in conversation B, then A again → content contains `so far`).
  - `bad conversation ids are refused` (`'../x'` → error message `Unknown conversation`, nothing written).
  - `conversation_append imports phone turns once` (same turns twice → turns count unchanged).
  - `conversation photo is served only for its own turn` (unknown turn → 404).
  - `instructions mention titles and conversation_summary` (instructions.test).
- [ ] **Step 2: Run** `bun test test/channel.test.ts` – FAIL.
- [ ] **Step 3: Implement** – `Inbound` gets `conversation?`, `turnId?`, `phonePhoto?`; `deliver` appends the user turn (photo = `msg.image.path`) unless the text starts with `[Code`; a `conversationOf` map (message id → conversation, capped like `routedMessages`); `session.seen: Record<Target, {conversation: string, turn: string} | null>` reset on the quiet hour; `dispatch` puts `hydrationBlock` in place of `recentBlock` when the message has a conversation, then marks seen = the new user turn; `reply` appends the Claude turn (head, files, actions), sets the title, updates `seen` for the calling session, and broadcasts `conversation_update`. Instructions line: `CONVERSATIONS: a message may start with "[New conversation …]" – pass title (3–5 words) with that reply; "[Conversation … so far]" blocks are earlier turns of the same thread.` Pre-allow `mcp__raybanclaude__conversation_summary` in both start scripts.
- [ ] **Step 4: Run** full `bun test` and `bunx tsc --noEmit` – all pass.
- [ ] **Step 5: Commit** `Conversations: channel saves turns, hydrates sessions, titles and app messages`.

### Task 4: App model, store and bridge

**Files:**
- Create: `ios/RayBanClaude/Services/ConversationStore.swift`
- Modify: `ios/RayBanClaude/Services/ClaudeBridge.swift`, `ios/RayBanClaude/Models/ClaudeConfig.swift`

**Interfaces:**
- Produces: `struct ConversationTurn: Codable, Identifiable, Equatable { id, at, author, text, head?, photo?, phonePhoto?, files?, actions? }`; `struct ConversationMeta: Codable, Identifiable, Equatable { id, title, created, updated, preview, heads: [String: Int], turns }` with `dominantHead: Head?`; `enum ConversationKeep: Int, CaseIterable { day = 1, week = 7, month = 30, always = 0 }` (`config.conversationKeep`, default `.week`).
- `@MainActor final class ConversationStore: ObservableObject` – `@Published metas: [ConversationMeta]` (most recent first), `@Published threads: [String: [ConversationTurn]]`, `isInStasis(_ id) -> Bool`, `merge(metas:)`, `replace(id:turns:)`, `update(meta:)`, `appendLocal(id:turn:)` (kept in `pendingUpload` until the PC confirms via `conversation_update`), `delete(id:)`, `sweep(keep:active:now:)` – drops thread files older than the period by `max(updated, lastOpened)`, never the active id or one with pending turns. Files: Documents/Balaur Conversations/`index.json`, `<id>.json`, `pending.json`. `static func newId(now:) -> String` (`c-yyyyMMdd-` + 8 hex).
- Bridge: `Outgoing` gains `conversation: String?`, `turnId: String?`, `phonePhoto: String?`; `requestConversations()`, `requestConversationThread(id:)`, `deleteConversation(id:)`, `appendConversation(id:turns:)`; callbacks `onConversations`, `onConversationThread`, `onConversationUpdate`; `Reply.conversation`.

- [ ] **Step 1:** DEBUG `selfTest()` in `ConversationStore` (pattern of `CodeConversationStore.selfTest`): sweep keeps the active and pending threads and drops an old one; `newId` matches `^c-\d{8}-[0-9a-f]{8}$`.
- [ ] **Step 2:** Implement store, config key, bridge fields and handlers.
- [ ] **Step 3: Commit** `App: conversation store with stasis, bridge messages`.

### Task 5: Session lifecycle in `SessionViewModel`

**Files:** Modify `ios/RayBanClaude/ViewModels/SessionViewModel.swift`, `ios/RayBanClaude/Services/DirectClaudeClient.swift`

**Interfaces:**
- Produces: `@Published private(set) var activeConversation: String?` (persisted in UserDefaults with its last-use time), `func openConversation(_ id: String)`, `func newConversation()`, `let conversationStore: ConversationStore`.
- `ask(...)`: unless excluded (`[Code`, translator, meeting transcript, watch), ensure an active conversation (new if none or last use > 1 h), append a local user turn (`p-` id, phonePhoto = gallery name of the photo if any) and pass `conversation`/`turnId` to `bridge.send`.
- `handleReply`: `reply.conversation` → `conversationStore.appendLocal`-free (the PC's `conversation_update` + thread refresh covers it; append the turn locally for immediate display).
- `answerLocally` and phone-action results while a conversation is active → `appendLocal` + `bridge.appendConversation` (direct mode: kept pending, uploaded on `onConnected`).
- Direct mode: `DirectClaudeClient.ask` gets `thread: [ConversationTurn]` – when the active conversation changed since the last call, the history restarts from the thread's last 20 turns.
- `onConnected`: `requestConversations()` then upload pending turns.
- The Live transcript shows the active conversation's turns (`transcript` rebuilt from the thread on `openConversation`).

- [ ] **Step 1:** Implement; keep `transcript` for system lines, but on `openConversation` rebuild it from the thread (user/assistant turns).
- [ ] **Step 2: Commit** `App: every exchange goes into the active conversation; direct mode resumes threads`.

### Task 6: UI – Conversations tab, conversation view, Live list, setting

**Files:**
- Create: `ios/RayBanClaude/Views/ConversationsView.swift`
- Modify: `ios/RayBanClaude/Views/BalaurComponents.swift` (`AppTab.code` → `.conversations`, title "Conversations", icon `bubble.left.and.bubble.right`, the gold Code badge stays on it), `ios/RayBanClaude/Views/ContentView.swift`, `ios/RayBanClaude/Views/SettingsView.swift`, `ios/project.yml` (build 43), `STAND.md`, `README.md`

**Interfaces:**
- `ConversationsTab(viewModel:)` – segmented `Picker` Conversations | Code; Code shows `CodeTab` unchanged; Conversations = `List` of `ConversationRow` (title, preview, time `8:14 AM` / `Yesterday` / `12 Dec`, head dot + name, cloud icon in stasis), swipe to delete with confirmation, toolbar "+" = `newConversation()`.
- `ConversationView(viewModel:id:)` – thread (user right, Balaur left in head colour, photo thumbnails via Gallery or `/conversation-photo/…`, grey tile on 404, action buttons), bottom bar = text field + send/mic (dictation like `listenForCode`) + conversation button (`waveform.circle`, starts the build-37 conversation mode with this thread active). Opening calls `openConversation(id)`; stasis → download first, offline → "On the PC – connect to open".
- Live: `recentFeed` becomes the active conversation's turns (if any) plus "Recent conversations" – the latest 6 rows (`recentConversationLimit = 6`), each tap = `openConversation`, header "+" and "See all" (switches to the Conversations tab). The `CodeWorkingPill` tap goes to the Conversations tab's Code page.
- Settings → section "Conversations": Picker "Keep on this iPhone for" (1 day / 7 days / 30 days / Always) with footer "Older conversations stay listed; opening one downloads it from the PC again."

- [ ] **Step 1:** Implement views and wiring; bump build to 43.
- [ ] **Step 2:** STAND entry, README row ("Conversations" tab).
- [ ] **Step 3:** `cd channel && bun test` still green; commit `Conversations tab replaces Code: saved threads, Live recent list, stasis setting (build 43)`.

## Final
- Whole-branch review of the conversations commits (fresh reviewer), fix Critical/Important with a test first, ledger the rest.
- Swift compiles only in CI after a push – say so; no push without the user's word.
