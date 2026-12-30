# Code Conversations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each Code project gets a conversation that is kept on the server and on the phone. Claude posts typed messages (Plan, Progress, Done, Needs you, Problem); the user chooses per kind what is read aloud; older parts are condensed into a summary with a zipped archive that can still be opened.

**Architecture:**
- A new channel module `lib/code-threads.ts` owns the thread files: append, read, compact into a gzip archive with read-back, archive read, and the CHANGELOG append.
- `server.ts` exposes it as the MCP tools `code_post`, `code_compact` and `code_thread_read`, plus the WebSocket requests `code_thread` and `code_archive`. It voices only the kinds in the app's `code_speak` list.
- The app keeps a copy of each thread (`CodeConversationStore`), shows it on a conversation screen, and speaks and answers Needs you by voice.

**Tech Stack:**
- Channel: Bun + TypeScript, `bun:test`, `zlib` (gzip).
- App: SwiftUI.

**Spec:** `docs/superpowers/specs/2026-12-14-code-conversations-design.md` (builds on `2026-12-13-code-mode-design.md`)

## Global Constraints
- Everything in English.
- TypeScript follows typescript-patterns-enforcer:
  - no magic numbers (constants go in `lib/constants.ts`);
  - no `for`/`while` loops, no `switch`;
  - regexes live in `lib/patterns.ts` with a matches/rejects example and a regex101 link.
- MCP SDK stays on `~1.32`. No secrets. Allowlist validation. No internal error details to clients.
- Claude's kinds: `plan`, `progress`, `done`, `needs_you`, `problem`. User kinds: `request`, `answer`. Compaction kind: `summary`.
- Read-aloud defaults: `done` and `needs_you` on; `plan`, `progress` and `problem` off.
- Text limits: 1,000 characters; Progress 200. Needs you options: at most 4 (none → yes/no).
- Auto-compact once the live thread passes 300 entries. Keep the last 20 plus any unanswered `needs_you`.
- Conversations are stored at `STATE_DIR/code-threads/<project>/thread.jsonl`, with archives `archive-<from>-<to>.jsonl.gz` beside it. Never inside the project folder.
- Each `done` is also appended to the project's `CHANGELOG.md`.
- Compaction never deletes before the archive is written and read back successfully.
- The new tools are main-session only (not in `QUICK_TOOL_NAMES`).
- Do not push; the user says when. Every commit ends with the trailer:
  ```
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_015y2Yr7CfYj7A16vjvHrn1K
  ```

## Review Focus
1. **A compaction whose archive write fails** (disk full, permissions): the live thread stays exactly as it was and the tool reports an error. Pinned in Task 1 (an injected failing writer).
2. **An unanswered Needs you older than the last 20 entries:** it survives compaction and its buttons still work. Pinned in Task 1.
3. **A crafted archive name** in `code_archive` (`../thread.jsonl`, `archive-x.jsonl.gz/../../x`): refused. Pinned in Task 1 (`ARCHIVE_NAME`) and Task 2 (WebSocket).
4. **No `code_speak` list from the app yet** (an older app): the defaults voice `done` and `needs_you` only. Pinned in Task 2.
5. **`code_post` without a project and none open:** a clear tool error, nothing is written. Pinned in Task 2.

---

### Task 1: Thread store (`lib/code-threads.ts`)

**Files:**
- Create: `channel/lib/code-threads.ts`
- Test: `channel/test/code-threads.test.ts`
- Modify: `channel/lib/constants.ts`, `channel/lib/patterns.ts`

**Interfaces:**
- Produces:
  - `type ClaudeKind = 'plan' | 'progress' | 'done' | 'needs_you' | 'problem'`
  - `type EntryKind = ClaudeKind | 'request' | 'answer' | 'summary'`
  - `const CLAUDE_KINDS: readonly ClaudeKind[]`
  - `const DEFAULT_SPOKEN: readonly ClaudeKind[] = ['done', 'needs_you']`
  - `interface ThreadEntry { readonly id: string; readonly at: string; readonly author: 'you' | 'claude'; readonly kind: EntryKind; readonly text: string; readonly head?: string; readonly options?: readonly string[]; readonly replyTo?: string; readonly answered?: boolean; readonly archive?: string; readonly count?: number }`
  - `cleanKinds(raw: unknown): readonly ClaudeKind[] | null`: an array filtered to known kinds; null if not an array.
  - `threadDir(stateDir: string, project: string): string`
  - `appendEntry(dir: string, entry: Omit<ThreadEntry, 'id' | 'at'>, now: Date): ThreadEntry`
    - the id is `c-<base36 time>-<4 hex>`;
    - an `answer` with `replyTo` marks that `needs_you` entry `answered: true` by rewriting the file.
  - `readThread(dir: string, from?: number, to?: number): readonly ThreadEntry[]`
    - a missing file → `[]`;
    - a broken line is skipped.
  - `compactThread(dir: string, summary: string, keepLast: number, now: Date, write?: (path: string, data: Buffer) => void): { archive: string; count: number }`
    - moves all except the last `keepLast` entries and the unanswered `needs_you` into the gzip archive;
    - reads the archive back with `gunzipSync` and compares the entry count;
    - only then rewrites `thread.jsonl` as `[summary entry, ...kept]`;
    - throws `Error('Nothing to condense yet')` when there is nothing to move.
  - `readArchive(dir: string, name: string): readonly ThreadEntry[]`: throws on a name that fails `ARCHIVE_NAME`.
  - `appendChangelog(projectDir: string, text: string, now: Date): void`
    - creates `CHANGELOG.md` with `# Changelog` when missing;
    - appends `\n## YYYY-MM-DD HH:MM\n\n<text>\n` (UTC).
- Constants:
  - `MAX_CODE_POST_CHARS = 1000`
  - `MAX_PROGRESS_CHARS = 200`
  - `MAX_CODE_OPTIONS = 4`
  - `MAX_CODE_OPTION_CHARS = 40`
  - `COMPACT_AFTER_ENTRIES = 300`
  - `COMPACT_KEEP_LAST = 20`
  - `MAX_THREAD_SENT = 200`
  - `THREAD_FILE = 'thread.jsonl'`
  - `CHANGELOG_FILE = 'CHANGELOG.md'`
- Pattern `ARCHIVE_NAME`: `^archive-\d{8}T\d{6}-\d{8}T\d{6}(?:-\d{1,3})?\.jsonl\.gz$`.

- [ ] **Step 1: Write the failing tests** (`mkdtempSync` dirs):
  - append and read:
    - three appends come back in order with ids, ISO `at` and the given fields;
    - a garbage line in the file is skipped;
    - `readThread(dir, 1, 2)` gives the second entry only;
  - an `answer` with `replyTo` the needs_you id → `readThread` shows that needs_you with `answered: true`;
  - `cleanKinds(['done', 'nope', 'plan'])` → `['done', 'plan']`; `cleanKinds('x')` → null;
  - compaction, with 30 entries and the 3rd a needs_you that is not answered:
    - `compactThread(dir, 'Built the tip calc…', 20, now)` returns `{ count: 9 }`, and an archive name matching `ARCHIVE_NAME`;
    - `readThread` = 1 summary (`kind:'summary'`, `archive`, `count: 9`, author `claude`) + the needs_you + the last 20 → 22 entries;
    - `readArchive` gives 9 entries (Review Focus 2);
  - compacting again right away throws `/Nothing to condense/`;
  - a failing writer (`write` throws) → throws, and `thread.jsonl` is byte-identical to before (Review Focus 1);
  - `readArchive(dir, '../thread.jsonl')` throws, and so does `'archive-1.jsonl.gz'` (Review Focus 3);
  - `appendChangelog` twice → the file starts with `# Changelog` and has two `## 2026-12-14` headings.
- [ ] **Step 2: Run** `cd channel && bun test test/code-threads.test.ts`. Expected: FAIL, the module is not found.
- [ ] **Step 3: Implement** with `appendFileSync`, `writeFileSync` (via a temp file + `renameSync` for rewrites), `gzipSync`/`gunzipSync` from `zlib`, and recursion or array methods only (no loops). Two archives in the same second get a `-2` suffix.
- [ ] **Step 4: Run** `cd channel && bun test test/code-threads.test.ts && bunx tsc --noEmit`. Expected: all pass.
- [ ] **Step 5: Commit** "Code conversations: thread store with condensing and archives".

### Task 2: Channel wiring – tools, voicing, WebSocket, handbook

**Files:**
- Modify:
  - `channel/server.ts`;
  - `channel/lib/code-projects.ts`: export the `currentProject` getter from `codeToolHandler` (return `{ handle, current }`), or move the state into a small exported object;
  - `channel/lib/instructions.ts`: the CODE MODE section;
  - `start.sh`, `start.ps1`: allow `mcp__raybanclaude__code_post`, `mcp__raybanclaude__code_compact`, `mcp__raybanclaude__code_thread_read`.
- Test: `channel/test/channel.test.ts` (e2e), `channel/test/instructions.test.ts`

**Interfaces:**
- Consumes: Task 1, and `findProject`/`CODE_ROOT` from Code mode.
- Produces:
  - **Tool `code_post {project?, kind, text, options?, reply_to?, head?}`:**
    - `kind` must be a ClaudeKind; text is trimmed to its limit; `options` only with `needs_you`;
    - appends the entry; a `done` also appends to `CHANGELOG.md`;
    - if `reply_to` names a recent inbound message (keep a map `inboundTexts` of the last 50 inbound `{id → text}`) that is not yet in the thread, it first appends a `request` entry with that text;
    - voices (`generateTTS(text, head)`) only when the kind is in `codeSpeak` (defaults `DEFAULT_SPOKEN`);
    - broadcasts `{ type: 'code_post', project, entry, audio_b64?, reply_to? }`;
    - returns `Posted to “<project>”.`, plus, when the thread has more than `COMPACT_AFTER_ENTRIES` entries, ` The conversation is long – read the older part with code_thread_read, write a summary and call code_compact.`
  - **Tool `code_compact {project?, summary, keep_last?}`:**
    - `compactThread` (keep_last defaults to 20);
    - broadcasts the new thread as `code_thread`;
    - returns `Condensed N messages into a summary (archive <name>).`
  - **Tool `code_thread_read {project?, from?, to?}`:** the entries as plain lines, `<at> <author>/<kind>: <text>`.
  - **WebSocket:**
    - `code_thread {project}` → `{type:'code_thread', project, entries}` (the last `MAX_THREAD_SENT`);
    - `code_archive {project, archive}` → `{type:'code_archive', project, archive, entries}`; a bad name gets `error` "Archive not found".
  - **`ping`** gains `code_speak: string[]`, cleaned with `cleanKinds`; a missing one keeps the current value.
  - **Messages from the Code tab** starting `[Code: <name>] ` are recorded as a `request` entry in that project when it exists, with the `[Code: …] ` prefix stripped. An `answer` is recognised by the app sending `code_reply_to: <needs_you id>` on the message.
  - **Handbook CODE MODE:**
    - talk through `code_post`, not `reply`, with the kinds as the spec describes;
    - a Plan first, with `reply_to`;
    - Progress only for meaningful steps;
    - Done at the end;
    - Needs you when blocked (then wait);
    - Problem when something fails;
    - "condense the conversation" → `code_thread_read` + a summary covering what was built, decisions, open issues and key files, then `code_compact`;
    - keep the head split.

- [ ] **Step 1: Write the failing tests:**
  - `instructions.test.ts`: the handbook contains `code_post`, `Needs you` and `code_compact`.
  - `channel.test.ts`, describe "Code conversations":
    - `code_post` without a project (fresh server, none open) → `isError`, and no thread directory (Review Focus 5);
    - after `code_project create 'Talk'`:
      - `code_post {kind:'plan', text:'Making buttons bigger.'}` → the app gets `code_post` with `entry.kind === 'plan'` and no `audio_b64` (defaults, Review Focus 4);
      - `code_post {kind:'done', …}` → `CHANGELOG.md` in the project contains the text.
    - The app sends `ping {code_speak: ['plan']}`, then posts a plan → the dashboard TTS path is not configured in tests, so assert that `generateTTS` was asked: check an activity log line `🔊`, or expose `codeSpeak` via `/api/status` (`code_speak`) and assert `['plan']`. Choose the status field.
    - WebSocket `code_thread {project:'Talk'}` → 2 entries.
    - `code_compact {project:'Talk', summary:'S', keep_last: 1}` → the app gets `code_thread` with a `summary` first; `code_archive` with that name → 1 entry; `code_archive` with `'../thread.jsonl'` → `error`.
    - `QUICK_TOOL_NAMES` does not include `code_post`: the worker setup tool list has no `code_post`.
- [ ] **Step 2: Run** `cd channel && bun test`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** The tools list grows by three, so update the tool-list assertion in the "MCP side" test.
- [ ] **Step 4: Run** `cd channel && bun test && bunx tsc --noEmit`. Expected: all pass.
- [ ] **Step 5: Commit** "Code conversations: code_post, condensing, voicing by kind, handbook".

### Task 3: iPhone – conversation store, protocol, speaking and answering

**Files:**
- Create: `ios/RayBanClaude/Services/CodeConversationStore.swift`
- Modify:
  - `Services/ClaudeBridge.swift`:
    - `onCodePost`, `onCodeThread` and `onCodeArchive` callbacks;
    - `requestCodeThread(project:)` and `requestCodeArchive(project:archive:)`;
    - pings carry `code_speak`;
    - `sendCodeMessage(_ text:, replyTo:)` adds `code_reply_to`.
  - `Models/ClaudeConfig.swift`: `codeSpeak: Set<String>`, default `["done", "needs_you"]`, decoded with `try?`.
  - `ViewModels/SessionViewModel.swift`: wiring.
  - `Views/SettingsView.swift`: a "Code" section with five switches ("Read aloud: Plan / Progress / Done / Needs you / Problem") and the footer "Everything is always shown in the project's conversation."

**Interfaces:**
- Produces:
  - `struct CodeEntry: Codable, Identifiable, Equatable { id, at: String, author: String, kind: String, text: String, head: String?, options: [String]?, replyTo: String?, answered: Bool?, archive: String?, count: Int? }`
  - `@MainActor final class CodeConversationStore: ObservableObject`:
    - `@Published private(set) var threads: [String: [CodeEntry]]`;
    - `func replace(project:entries:)` and `func append(project:entry:)` (which also marks an answered needs_you);
    - `var unansweredCount: Int`;
    - `func archive(project:name:) -> [CodeEntry]?` and `func storeArchive(project:name:entries:)`;
    - storage: `Documents/Balaur Projects/.conversations/<project>.json`, archives in `.conversations/<project>.archives/<name>.json`.
  - `SessionViewModel`:
    - `let conversations = CodeConversationStore()`;
    - after connecting: `requestCodeThread` for each project in `code.projects`;
    - on `code_post`:
      - append it;
      - if the kind is in `config.codeSpeak` and audio or text is present, speak it with the head (as a reply);
      - for `needs_you`, play the chime first and then set `pendingCodeQuestion = (project, entry)` so the next utterance answers it;
    - `handleUserSpeech` checks `pendingCodeQuestion` before local intents:
      - "yes"/"no" (via `interpretYesNo`) or a matching option name → `sendCodeMessage("[Code: <p>] <answer>", replyTo: entry.id)`;
      - an unclear answer → "Sorry – which one?" once; then drop it.
    - `codeSpeak` changes send a ping.

- [ ] **Step 1: Implement**, with DEBUG self-checks in the store:
  - `append` of an answer marks the needs_you answered;
  - `unansweredCount` goes from 1 to 0;
  - `replace` overwrites;
  - project names are checked with `CodeStore.isSafe(name:)` before touching disk.
- [ ] **Step 2: Verify:**
  - `grep -n "code_speak\|code_reply_to\|code_thread\|code_archive" ios/RayBanClaude/Services/ClaudeBridge.swift` shows all four;
  - Swift compiles in CI after the next allowed push.
- [ ] **Step 3: Commit** "Code conversations: phone copy, read-aloud by kind, voice answers".

### Task 4: iPhone – conversation screen

**Files:**
- Create: `ios/RayBanClaude/Views/CodeConversationView.swift`
- Modify:
  - `Views/CodeView.swift`:
    - a "Conversation" row at the top of `CodeProjectView`, with the unanswered count;
    - a tab badge.
  - `Views/BalaurComponents.swift`: `AppTabBar` shows a small count dot for `.code` when it is above 0 (pass `codeBadge: Int`).
  - `Views/ContentView.swift`: the Live "Code: <name> – working…" pill, shown while the newest entry of a project is a `plan` or `progress` less than 10 minutes old. Tapping it opens the Code tab.

**Interfaces:**
- Consumes: Task 3.
- Produces: `struct CodeConversationView: View` with `(viewModel:, project: String)`.
- Layout:
  - Consecutive `progress` entries are grouped into "Working… N steps", a `DisclosureGroup`, collapsed by default.
  - Cards:
    - `request`/`answer`: right-aligned bubbles;
    - `plan`: `list.bullet` card;
    - `done`: `checkmark.circle` card;
    - `problem`: `exclamationmark.triangle`, `hudBad`;
    - `needs_you`: an amber card (`hudGold`) with option buttons (yes/no when none), greyed out when answered;
    - `summary`: a card "Summary of <first date>–<last date> (<count> messages)" with "Show full history", which requests or loads the archive into a sheet listing the archived entries with the same cards.
  - Bottom bar: a `TextField` ("Message Claude about <project>…") plus a send button and a mic button. The mic uses the existing dictation path the Live dock uses; if there is none, it calls `viewModel.startListening()` and routes the result with `pendingCodeProject`.
  - The ⋯ menu has "Condense conversation", which sends `[Code: <p>] condense the conversation`.
  - Auto-scroll to the newest entry; the head colour tints Claude's cards.

- [ ] **Step 1: Implement.**
- [ ] **Step 2: Verify** with `grep -n "Working…\|Show full history\|Condense conversation" ios/RayBanClaude/Views/CodeConversationView.swift`: all three match.
- [ ] **Step 3: Commit** "Code conversations: conversation screen like Claude's apps".

### Task 5: Docs and build bump

- Modify:
  - `docs/CODE-MODE.md`: a Conversations section (kinds, Settings → Code, Needs you by voice, condensing and archives, CHANGELOG.md);
  - `README.md`: a row;
  - `STAND.md`: a "Done recently" entry (build 36, untested on hardware);
  - `ios/project.yml`: `CURRENT_PROJECT_VERSION` "36".
- [ ] **Step 1: Write.** **Step 2: Run** `cd channel && bun test && bunx tsc --noEmit`, expecting a pass. **Step 3: Commit** "Code conversations: docs, build 36". Do not push.
