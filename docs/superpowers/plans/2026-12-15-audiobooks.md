# Audiobooks Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Book PDFs (from the phone or the Windows books folder) get one Claude structure pass, are read by Kokoro chapter by chapter in the background, and play in an Audiobooks tab like Audible.

**Architecture:** The channel gets four new libs: `book-text.ts` (pure text cleanup), `book-claude.ts` (one headless `claude -p` call per section → chapter starts + skip ranges, checked and merged), `books.ts` (storage, ids, positions, the Windows share via `smbclient`) and `book-pipeline.ts` (one book at a time: extract → clean → structure → chapters → TTS chunks → `ffmpeg` concat per chapter). `server.ts` wires routes, WebSocket messages and the voice-first rule. The app gets an `AudiobookStore`, an `AudiobookPlayer` (AVPlayer, lock screen, wake word paused while playing) and a Books tab.

**Tech Stack:** Bun/TypeScript channel (`bun test`), poppler (`pdftotext`, `pdftoppm`), `smbclient`, `ffmpeg`/`ffprobe`, Claude Code CLI (`claude -p`), Kokoro (OpenAI-compatible TTS already in `server.ts`); SwiftUI + AVFoundation + MediaPlayer (compiled in CI only).

**Spec:** `docs/superpowers/specs/2026-12-15-audiobooks-design.md`

## Global Constraints

- English everywhere: code comments, UI text, docs.
- TypeScript: no magic numbers (constants in `channel/lib/constants.ts`), no `for`/`while`, no `switch`; every regex in `channel/lib/patterns.ts` with a matches/rejects example and a regex101 link.
- MCP SDK stays on `~1.32`. No secrets in code: the share password lives only in `STATE_DIR/.env` (`BOOKS_SMB_PASSWORD`).
- Input validated by allowlist (ids by pattern, sizes capped); no internal error details to the app (`fail()` with fixed texts).
- Claude never changes the author's words: Claude returns line numbers only; code cuts.
- Read: title/author, dedication, epigraphs, chapters, appendices (own chapters), acknowledgements, author's note. Skip: copyright page, table of contents, index, bibliography, footnote/endnote bodies and markers, tables, figure captions.
- The Windows share is only read (`smbclient` `ls`/`get`), never written.
- Book rendering waits while a reply is being voiced (`generateTTS` in flight).
- A book is listed once chapter 1 plays; later failure keeps done chapters playable ("Stopped at chapter N – Retry").
- Linux server only; elsewhere the app shows "Audiobooks need the Linux server".
- Wake word pauses while a book plays (`.playback`/`.spokenAudio`); pausing/stopping the book brings it back.
- App: bundle id and signing unchanged (Sideloadly); no share extension – PDF document type ("Open in Balaur").
- Build number 44 (`ios/project.yml`).

## Review Focus

1. A PDF with no text layer (scanned) → the book fails at "No text in this PDF – it needs OCR (see docs/AUDIOBOOKS.md)", nothing listed half-done. Test: pipeline test `scanned PDF fails before Claude is asked` (Task 4).
2. Claude's reply is not valid JSON, or names lines outside the section → that section is retried once, then the book stops with "Claude's chapter pass failed" and no chapter is invented. Test: `bad Claude output is retried once, then fails` (Task 2).
3. The PC is off or the password is wrong during "check for new books" → one clear message, no exception, no partial import. Test: `share errors become a plain message` (Task 3).
4. The same book added twice (renamed in the folder, or uploaded from the phone after the folder) → recognised by sha256, not processed again. Test: `a known fingerprint is skipped` (Task 3).
5. AVPlayer streaming needs byte ranges → `GET /books/<id>/audio/<n>.mp3` answers `Range: bytes=a-b` with 206 and a correct `Content-Range`; a bad range gets 416. Test: channel test `audio supports byte ranges` (Task 5).

---

### Task 1: Book text – cleanup and chapters in code (`lib/book-text.ts`)

**Files:**
- Create: `channel/lib/book-text.ts`
- Modify: `channel/lib/constants.ts`, `channel/lib/patterns.ts`
- Test: `channel/test/book-text.test.ts`

**Interfaces:**
- Produces:
  - `splitPages(raw: string): string[]` – `pdftotext` output split on form feed `\f`.
  - `runningLines(pages: readonly string[]): ReadonlySet<string>` – trimmed lines (case-insensitive, digits collapsed) that appear on ≥ `RUNNING_LINE_SHARE` (0.3) of pages with ≥ `MIN_PAGES_FOR_RUNNING` (6) pages.
  - `cleanLines(pages: readonly string[]): string[]` – lines of the book without page-number-only lines (`PAGE_NUMBER_LINE`), running lines, with end-of-line hyphenation joined (`HYPHEN_BREAK`: `exam-` + `ple` → `example`, only lowercase continuation). Empty lines kept as paragraph breaks.
  - `interface Structure { readonly chapters: readonly { readonly line: number; readonly title: string }[]; readonly skip: readonly { readonly from: number; readonly to: number }[]; readonly footnoteMarkers: boolean }`
  - `applyStructure(lines: readonly string[], s: Structure): Chapter[]` with `interface Chapter { readonly title: string; readonly text: string }` – drops skipped lines (inclusive ranges), cuts at chapter starts (text before the first start is dropped only if skipped, otherwise becomes chapter "Opening"), joins wrapped lines into paragraphs (a line ending without `.!?:;"”’)` and followed by a non-empty line is joined with a space), removes footnote markers (`FOOTNOTE_MARKER`: digits glued after a lowercase letter or closing punctuation, e.g. `word.12 ` → `word. `) when `footnoteMarkers`, drops chapters whose text is empty.
  - `speechChunks(text: string, max: number): string[]` – sentence-aligned pieces ≤ `max` chars (use `SENTENCE_GAP`; a single longer sentence is cut at `CLAUSE_GAP`, then hard at `max`).
  - `numbered(lines: readonly string[], from: number, to: number): string` – `L<n>: <text>` per line, for Claude.
- Constants: `RUNNING_LINE_SHARE = 0.3`, `MIN_PAGES_FOR_RUNNING = 6`, `BOOK_CHUNK_CHARS = 600`.

- [ ] **Step 1: Write the failing tests** in `channel/test/book-text.test.ts`:
  - `page numbers and running headers are removed` – 8 pages each with `THE HOBBIT` header and a number line → neither appears in `cleanLines`.
  - `hyphenated line breaks are joined, real hyphens kept` – `['exam-', 'ple text', 'well-', 'Known']` → contains `example text`; `well-` + `Known` not joined.
  - `applyStructure cuts chapters and skips ranges` – lines 0–2 TOC skipped, chapter starts at 3 ("Chapter One") and 6 ("Chapter Two") → two chapters with the right texts, TOC text absent.
  - `wrapped lines become paragraphs` – `['It was a', 'dark night.', '', 'Then']` → `'It was a dark night.\n\nThen'`.
  - `footnote markers go only when flagged` – `'the end.12 Next'` → `'the end. Next'` with flag; unchanged without; `'COVID-19 cases'` unchanged either way.
  - `speech chunks stay under the limit and on sentence ends` – 3 sentences of 300 chars, max 600 → 2 chunks, none > 600, first ends with `.`.
- [ ] **Step 2: Run** `cd channel && bun test test/book-text.test.ts` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `lib/book-text.ts` with the signatures above; add `PAGE_NUMBER_LINE`, `HYPHEN_BREAK`, `FOOTNOTE_MARKER`, `RUNNING_DIGITS` to `patterns.ts` (example + regex101 link each); constants to `constants.ts`.
- [ ] **Step 4: Run** `bun test test/book-text.test.ts && bunx tsc --noEmit` — Expected: PASS, no type errors.
- [ ] **Step 5: Commit** `Audiobooks: text cleanup and chapter cutting in code`.

### Task 2: Claude's structure pass (`lib/book-claude.ts`)

**Files:**
- Create: `channel/lib/book-claude.ts`
- Modify: `channel/lib/constants.ts`
- Test: `channel/test/book-claude.test.ts`

**Interfaces:**
- Consumes: `Structure`, `numbered` (Task 1); `Runner` from `lib/photo-edit-run.ts`.
- Produces:
  - `sections(lineCount: number, size: number): { from: number; to: number }[]` – consecutive ranges of `BOOK_SECTION_LINES` (1500) lines; the last may be shorter.
  - `structurePrompt(numberedText: string, first: boolean, last: boolean): string` – fixed English instructions: return ONLY JSON `{"chapters":[{"line":n,"title":"…"}],"skip":[{"from":n,"to":n}],"footnoteMarkers":bool}`; the read/skip lists from Global Constraints verbatim; "never rewrite text"; titles ≤ 80 chars as printed (e.g. "Chapter 3: The Road").
  - `parseStructure(raw: string, from: number, to: number): Structure | null` – takes the outermost `{…}`, `JSON.parse`, keeps only integer lines within `[from, to]`, titles cut to `MAX_CHAPTER_TITLE_CHARS` (80), sorted; null if not an object or no arrays.
  - `claudeCommand(model: string): string[]` – `['claude', '-p', '--model', model, '--output-format', 'text', '--allowedTools', '']` (prompt goes on stdin… if the CLI takes it as an argument instead, pass it as the last argument; note the choice in the ledger).
  - `runStructurePass(lines: readonly string[], run: Runner, model: string): Promise<Structure>` – one call per section, one retry for a section whose output does not parse, then throws `Error('Claude\'s chapter pass failed')`; merges sections (concatenate chapters and skips, `footnoteMarkers` = any); throws the same error if the merged result has no chapter.
- Constants: `BOOK_SECTION_LINES = 1500`, `MAX_CHAPTER_TITLE_CHARS = 80`, `CLAUDE_PASS_TIMEOUT_MS = 600_000`, `BOOK_CLAUDE_MODEL = 'sonnet'` (override `RAYBANCLAUDE_BOOK_MODEL`).

- [ ] **Step 1: Failing tests:**
  - `sections cover every line once` – `sections(3200, 1500)` → `[{0,1499},{1500,2999},{3000,3199}]`.
  - `parseStructure keeps only lines in the section` – raw with prose around JSON and a chapter at line 9999 → that chapter dropped, others kept sorted.
  - `bad Claude output is retried once, then fails` – fake runner returning `'sorry'` twice → rejects with `Claude's chapter pass failed`; runner called exactly 2 times.
  - `sections are merged` – fake runner returning a chapter per section → merged chapters from both sections in order.
- [ ] **Step 2: Run** `bun test test/book-claude.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** with the signatures above. Recursion over sections (no loops).
- [ ] **Step 4: Run** `bun test test/book-claude.test.ts && bunx tsc --noEmit` — Expected: PASS.
- [ ] **Step 5: Commit** `Audiobooks: Claude marks chapters and skips, code cuts`.

### Task 3: Book storage and the Windows share (`lib/books.ts`)

**Files:**
- Create: `channel/lib/books.ts`
- Modify: `channel/lib/constants.ts`, `channel/lib/patterns.ts`
- Test: `channel/test/books.test.ts`

**Interfaces:**
- Consumes: `Runner`.
- Produces:
  - `type BookStatus = 'queued' | 'cleaning' | 'rendering' | 'ready' | 'failed'`
  - `interface BookChapter { readonly title: string; readonly chars: number; readonly audio?: string; readonly seconds?: number }` (`audio` = `NNN.mp3` once rendered)
  - `interface Book { readonly id: string; readonly title: string; readonly author?: string; readonly sha256: string; readonly added: string; readonly status: BookStatus; readonly chapters: readonly BookChapter[]; readonly failedAt?: number; readonly error?: string; readonly position?: { readonly chapter: number; readonly seconds: number; readonly updated: string } }`
  - `bookIdFor(sha256: string): string` → `b-` + first 12 hex; `isBookId(raw: unknown): raw is string` (`BOOK_ID` `/^b-[0-9a-f]{12}$/`).
  - `readBook(root, id): Book | null`, `writeBook(root, book): Book` (temp + rename, `PRIVATE_FILE_MODE`), `listBooks(root): Book[]` (only books with ≥ 1 chapter audio, newest `added` first), `deleteBook(root, id): boolean` (keeps the fingerprint so a folder check does not re-add it).
  - `isListed(book: Book): boolean` – at least chapter 0 has `audio`.
  - `knownFingerprints(root): ReadonlySet<string>` / `rememberFingerprint(root, sha, name)` – `STATE_DIR/books/fingerprints.json`.
  - `mergePosition(book: Book, p: unknown): Book` – takes `{chapter, seconds, updated}` only if valid (chapter in range, seconds ≥ 0, ISO time) and newer than the stored one.
  - `interface ShareConfig { readonly share: string; readonly user: string; readonly password: string }`; `shareConfig(env): ShareConfig | null` from `BOOKS_SHARE` (e.g. `//DESKTOP-48F7RIH/Balaur Books`), `BOOKS_SMB_USER`, `BOOKS_SMB_PASSWORD`.
  - `parseShareListing(stdout: string): { name: string; size: number }[]` – PDF lines of `smbclient -c ls` (`SMB_PDF_LINE`), dotfiles ignored.
  - `listShare(cfg, run, authFile): Promise<{ files: …[] } | { error: string }>` and `fetchFromShare(cfg, run, authFile, name, dest): Promise<boolean>` – commands `smbclient <share> -A <authFile> -c 'ls'` / `-c 'get "<name>" "<dest>"'` (names with `"` refused). `authFile` written by the caller with mode 600 (`username=…`, `password=…`), never the password in argv.
  - `shareError(detail: string): string` – maps `NT_STATUS_LOGON_FAILURE` → "The PC refused the sign-in – check BOOKS_SMB_USER/PASSWORD", `NT_STATUS_HOST_UNREACHABLE`/`Connection to … failed`/timeout → "I can't reach the books folder on your PC – is it on?", anything else → "The books folder could not be read".
- Constants: `BOOKS_DIR_NAME = 'books'`, `MAX_BOOK_PDF_MB = 300`, `SHARE_TIMEOUT_MS = 60_000`.

- [ ] **Step 1: Failing tests:**
  - `ids and bad ids` – `bookIdFor('ab'.repeat(32))` → `b-abababababab`; `isBookId('../x')` false.
  - `a book is listed only once chapter 1 plays` – book with no audio → not in `listBooks`; with `chapters[0].audio` → listed.
  - `positions: newer wins, garbage ignored` – older `updated` ignored; chapter 99 ignored; valid newer taken.
  - `a known fingerprint is skipped` – `rememberFingerprint` then `knownFingerprints` contains it; survives `deleteBook`.
  - `share listing parses PDFs only` – sample `ls` output with a folder, a `.txt`, `My Book.pdf  A  1234567  Sun Dec 14 22:10:00 2026` → `[{name:'My Book.pdf', size:1234567}]`.
  - `share errors become a plain message` – runner failing with `NT_STATUS_LOGON_FAILURE` → `{error: 'The PC refused the sign-in – check BOOKS_SMB_USER/PASSWORD'}`; with `Connection to DESKTOP failed` → the "is it on?" text.
- [ ] **Step 2: Run** `bun test test/books.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement**; `BOOK_ID`, `SMB_PDF_LINE` in `patterns.ts`.
- [ ] **Step 4: Run** `bun test test/books.test.ts && bunx tsc --noEmit` — Expected: PASS.
- [ ] **Step 5: Commit** `Audiobooks: book storage, positions and the Windows books folder`.

### Task 4: The pipeline (`lib/book-pipeline.ts`)

**Files:**
- Create: `channel/lib/book-pipeline.ts`
- Test: `channel/test/book-pipeline.test.ts`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces:
  - `interface PipelineDeps { readonly root: string; readonly run: Runner; readonly tts: (text: string) => Promise<Buffer | null>; readonly voiceBusy: () => boolean; readonly onUpdate: (book: Book, firstPlayable: boolean) => void; readonly model: string; readonly sleep: (ms: number) => Promise<void> }`
  - `createPipeline(deps): { add(pdfPath: string, name: string): Promise<{ id: string } | { skipped: 'known' } | { error: string }>; retry(id: string): boolean; resume(): void }`
  - `add`: sha256 → known? `{skipped:'known'}`; else copy to `<root>/<id>/source.pdf`, `rememberFingerprint`, write book `queued` (title from `pdfinfo` Title or file name without `.pdf`, author from `pdfinfo` Author), queue it. One book at a time (a promise chain).
  - Processing: `pdftotext -layout source.pdf -` → if fewer than `MIN_TEXT_CHARS_PER_PAGE` (100) chars per page on average → failed `No text in this PDF – it needs OCR (see docs/AUDIOBOOKS.md)` before Claude; `cleaning` → `cleanLines` → `runStructurePass` → `applyStructure` → `chapters/NNN.txt` + book `rendering` with chapter titles/chars; cover `pdftoppm -f 1 -l 1 -jpeg -scale-to 600 -singlefile source.pdf cover`.
  - Rendering per chapter in order: `speechChunks(BOOK_CHUNK_CHARS)`; before each chunk `await` until `!voiceBusy()` (poll `VOICE_WAIT_MS` = 500 via `sleep`); a chunk whose TTS returns null is retried once, then the book fails at that chapter (`failedAt`, error "Kokoro stopped at chapter N"); chunks joined with `ffmpeg -f concat -safe 0 -i list.txt -c copy NNN.mp3`; duration via `ffprobe -v error -show_entries format=duration -of csv=p=0`; chapter gets `audio`/`seconds`; `onUpdate(book, chapterIndex === 0)`.
  - `retry(id)`: a failed book continues from `failedAt` (cleaning not repeated when chapters exist). `resume()`: on start, books `queued`/`cleaning`/`rendering` are queued again.
- Constants: `MIN_TEXT_CHARS_PER_PAGE = 100`, `VOICE_WAIT_MS = 500`, `PDF_TOOL_TIMEOUT_MS = 120_000`, `FFMPEG_TIMEOUT_MS = 120_000`.

- [ ] **Step 1: Failing tests** (fake `run` answering by `cmd[0]`: `pdftotext` → fixture text of 8 pages with two chapters; `claude` → valid JSON; `pdfinfo`, `pdftoppm`, `ffmpeg` (writes the output file), `ffprobe` → `12.5`; `tts` → `Buffer.from('mp3')`):
  - `a book goes from PDF to playable chapters` – after `add` settles: status `ready`, 2 chapters with `audio` and `seconds` 12.5, `onUpdate` called with `firstPlayable` true exactly once.
  - `scanned PDF fails before Claude is asked` – `pdftotext` returns `'\f\f\f'` → status `failed`, error starts `No text in this PDF`, `claude` never run.
  - `rendering waits while Balaur speaks` – `voiceBusy` true for the first 3 checks → `sleep` called ≥ 3 times before the first `tts`.
  - `a failure keeps done chapters and retry continues` – `tts` null twice at chapter 2 → `failed`, `failedAt` 1, chapter 0 has audio; `retry` → `ready`.
  - `the same PDF twice is skipped` – second `add` → `{skipped:'known'}`.
- [ ] **Step 2: Run** `bun test test/book-pipeline.test.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** with recursion/promise chains (no loops).
- [ ] **Step 4: Run** `bun test test/book-pipeline.test.ts && bunx tsc --noEmit` — Expected: PASS.
- [ ] **Step 5: Commit** `Audiobooks: pipeline from PDF to chapter audio, one book at a time`.

### Task 5: Channel wiring, setup doc

**Files:**
- Modify: `channel/server.ts`, `channel/lib/constants.ts`, `channel/lib/patterns.ts`
- Create: `docs/AUDIOBOOKS.md`
- Modify: `STAND.md`, `README.md`
- Test: `channel/test/channel.test.ts` (describe `Audiobooks`)

**Interfaces:**
- Consumes: Tasks 3–4.
- Produces (wire):
  - `POST /books/upload?upload=<UPLOAD_ID>&part=<n>[&last=1]` (token) – raw body ≤ `BOOK_UPLOAD_PART_MB` (8 MB) appended to `<root>/.uploads/<upload>.part`; `last=1` → `pipeline.add` with header `X-Book-Name` (cleaned, `.pdf` required); total over `MAX_BOOK_PDF_MB` → 413 and the part file removed. Answer `{ok:true}` / `{id}` / `{skipped:'known'}` / `{error}`.
  - `GET /books/<id>/cover.jpg`, `GET /books/<id>/audio/<NNN>.mp3` (token) – `Range: bytes=a-b|a-` (`BYTE_RANGE`) → 206 + `Content-Range` + `Accept-Ranges: bytes`; no Range → 200 whole file; bad range → 416.
  - WebSocket in: `books_list`, `books_check`, `book_position {id, chapter, seconds, updated}`, `book_retry {id}`, `book_delete {id}`.
  - WebSocket out: `{type:'books', available: boolean, reason?: string, books: Book[]}`, `{type:'book_update', book: Book, ready?: true}` (`ready` on first-playable), `{type:'books_check_result', added: string[], skipped: number, error?: string}`.
  - `generateTTS` keeps `voiceInFlight` (counter) → `voiceBusy`. Book TTS uses the default head's voice (`tts.heads[DEFAULT_HEAD]`), or `BOOK_VOICE` from `.env` if set (allowlisted by `cleanTtsVoice`).
  - `books_check`: `shareConfig(process.env)` null → error "The books folder is not set up – see docs/AUDIOBOOKS.md"; auth file written to `<root>/.smb-auth` mode 600 on each check; new PDFs (by name+size not yet in fingerprints' name index, then by sha) fetched to `.uploads/` and added.
  - Not Linux → `books` with `available:false, reason:'Audiobooks need the Linux server'`, and all book handlers refuse.
- [ ] **Step 1: Failing channel tests** in `describe('Audiobooks')` (pipeline deps faked through env: `RAYBANCLAUDE_BOOKS_FAKE=1` makes `server.ts` use a stub runner/tts like Task 4's – only when `NODE_ENV=test`; if that is too invasive, test via a small exported `bookRoutes(deps)` instead and record the ruling):
  - `upload in parts adds a book and pushes book_update with ready`
  - `audio supports byte ranges` – `Range: bytes=0-1` → 206, body length 2, `Content-Range: bytes 0-1/<size>`; `bytes=999999-` → 416.
  - `bad ids are refused` – `/books/../x/cover.jpg` → 404; `book_retry` with `../x` → error `Unknown book`.
  - `books_check without a share setup answers with a plain message`.
- [ ] **Step 2: Run** `bun test test/channel.test.ts` — Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the wiring; `UPLOAD_ID` (`/^[0-9a-f]{16}$/`), `BYTE_RANGE`, `BOOK_AUDIO_FILE` (`/^\d{3}\.mp3$/`) in `patterns.ts`.
- [ ] **Step 4: Write `docs/AUDIOBOOKS.md`:** `sudo apt install poppler-utils smbclient ffmpeg` (+ optional `ocrmypdf` for scans: `ocrmypdf in.pdf out.pdf`), `.env` lines `BOOKS_SHARE=//DESKTOP-48F7RIH/Balaur Books`, `BOOKS_SMB_USER=<Microsoft account email>`, `BOOKS_SMB_PASSWORD=<its password, not the PIN>`, optional `BOOK_VOICE`, `RAYBANCLAUDE_BOOK_MODEL`; the Windows sharing steps (read-only, folder not drive); how long rendering may take; usage note (one Claude pass per book). STAND "Done recently" entry + README row.
- [ ] **Step 5: Run** `cd channel && bun test && bunx tsc --noEmit` — Expected: all pass.
- [ ] **Step 6: Commit** `Audiobooks: channel routes, books folder check, setup guide`.

### Task 6: App – library, uploads, "Open in Balaur"

**Files:**
- Create: `ios/RayBanClaude/Models/Audiobook.swift`, `ios/RayBanClaude/Services/AudiobookStore.swift`
- Modify: `ios/RayBanClaude/Services/ClaudeBridge.swift`, `ios/RayBanClaude/Models/ClaudeConfig.swift`, `ios/RayBanClaude/ViewModels/SessionViewModel.swift` (`handleIncomingURL`, `onConnected`), `ios/RayBanClaude/Info.plist`, `ios/project.yml`

**Interfaces:**
- Consumes: Task 5 wire.
- Produces:
  - `struct Audiobook: Codable, Identifiable, Equatable` mirroring `Book` (+ `BookChapter`, `BookPosition`); `var playableChapters: Int`, `var isFailed: Bool`.
  - `@MainActor final class AudiobookStore: ObservableObject` – `@Published books`, `available`, `unavailableReason`, `checkMessage`; `positions: [String: BookPosition]` (Documents/.audiobooks/positions.json, newest wins against the server's), `downloads` (Documents/Audiobooks/<id>/NNN.mp3 + cover.jpg), `pendingUploads` (Documents/.audiobooks/uploads/*.pdf + names.json); `func localAudioURL(id:chapter:) -> URL?`, `func download(_:bridge:) async`, `func removeDownload(_:)`, `func queueUpload(from url: URL) throws` (copies; only `.pdf` and ≤ 300 MB), `func uploadPending(bridge:) async`.
  - `ClaudeBridge`: `onBooks`, `onBookUpdate(book, ready)`, `onBooksCheckResult`; `requestBooks()`, `checkForNewBooks()`, `sendBookPosition(id:chapter:seconds:updated:)`, `retryBook(id:)`, `deleteBook(id:)`, `uploadBook(fileURL:name:) async throws` (8 MB parts, random 16-hex upload id), `bookAudioRequest(id:chapter:) -> URLRequest?`, `bookCoverRequest(id:)`.
  - `ClaudeConfig.bookURL(path:)` like `conversationPhotoURL`.
  - Info.plist: `CFBundleDocumentTypes` with `com.adobe.pdf` (`LSHandlerRank` Alternate); `handleIncomingURL` routes `file://…pdf` to `queueUpload` then `uploadPending`; the Books tab opens with "Uploading <name>…".
- [ ] **Step 1:** Add a DEBUG `AudiobookStore.selfTest()` (positions: newer wins; upload refuses `.txt`) called from `init` like `ConversationStore.selfTest()`.
- [ ] **Step 2:** Implement the types and methods above; wire bridge callbacks in `setupBridgeCallbacks`; `onConnected` → `requestBooks()` + `uploadPending`.
- [ ] **Step 3: Verify:** `grep -n "CFBundleDocumentTypes" ios/RayBanClaude/Info.plist` shows the entry; every new bridge message type matches Task 5's names (`grep -n "books_check\|book_position\|book_update" ios/RayBanClaude/Services/ClaudeBridge.swift channel/server.ts`).
- [ ] **Step 4: Commit** `Audiobooks app: library, downloads, uploads and Open in Balaur`.

### Task 7: App – the player

**Files:**
- Create: `ios/RayBanClaude/Services/AudiobookPlayer.swift`
- Modify: `ios/RayBanClaude/Services/AudioSessionManager.swift`, `ios/RayBanClaude/Services/RemoteStopControl.swift`, `ios/RayBanClaude/ViewModels/SessionViewModel.swift`

**Interfaces:**
- Consumes: Task 6.
- Produces:
  - `@MainActor final class AudiobookPlayer: ObservableObject` – `@Published book: Audiobook?`, `chapter: Int`, `seconds: Double`, `duration: Double`, `isPlaying: Bool`, `rate: Float` (0.75, 1, 1.25, 1.5, 1.75, 2), `sleepTimer: SleepTimer?` (`enum SleepTimer { case minutes(Int), endOfChapter }`, 15/30/45/60); `func play(_ book:, store:, bridge:)`, `pause()`, `toggle()`, `skip(by: Double)` (±15, clamped to the chapter), `next()`, `previous()` (restart chapter if > 5 s in, else previous), `go(to chapter: Int)`; local file if downloaded, else `AVURLAsset(url:, options: ["AVURLAssetHTTPHeaderFieldsKey": authorization headers])`; at chapter end → next playable chapter, or stop with "Next chapter is still being read" if not rendered yet.
  - Position saved every 10 s while playing, on pause and on chapter change (store + `sendBookPosition`).
  - Lock screen: `MPNowPlayingInfoCenter` (title = chapter title, album = book, artist = author, artwork = cover, elapsed/duration/rate) and `MPRemoteCommandCenter` (play, pause, togglePlayPause, skipForward/skipBackward with `preferredIntervals = [15]`, nextTrack/previousTrack = chapters, changePlaybackPosition).
  - `RemoteStopControl.suspended: Bool` – true while a book is loaded; `activate()` does nothing then (the book owns the commands).
  - `AudioSessionManager.configureForBook() throws` – `.playback`, `.spokenAudio`, no options, active.
  - `SessionViewModel`: `bookPlaying` gate in `updateWakeWordGate`/`goIdle` – while `audiobookPlayer.isPlaying` the mic is released and the wake word does not listen; Live shows "Wake word paused – book playing"; on pause/stop `goIdle()` brings the wake word back (`configureForVoiceChat` as before). A Balaur answer or chime never plays over a running book (book playing ⇒ nothing is listening, so no answers start).
- [ ] **Step 1:** Implement the player and the gate as above.
- [ ] **Step 2: Verify by reading:** every `MPRemoteCommand` target added in `play` is removed in `stop` (grep `addTarget`/`removeTarget` counts match per command); `RemoteStopControl.activate` checks `suspended`; `updateWakeWordGate` includes `audiobookPlayer.isPlaying`.
- [ ] **Step 3: Commit** `Audiobooks app: player with lock screen controls; wake word pauses while a book plays`.

### Task 8: App – Books tab, voice commands, announcement

**Files:**
- Create: `ios/RayBanClaude/Views/AudiobooksView.swift`
- Modify: `ios/RayBanClaude/Views/BalaurComponents.swift` (`AppTab.books`, "Books", `books.vertical`), `ios/RayBanClaude/Views/ContentView.swift`, `ios/RayBanClaude/Services/LocalIntent.swift`, `ios/RayBanClaude/ViewModels/SessionViewModel.swift`, `ios/project.yml` (build 44), `STAND.md`

**Interfaces:**
- Consumes: Tasks 6–7.
- Produces:
  - `AudiobooksTab`: library grid (cover, title, author, progress "Chapter 3 of 24", status pill: "Reading chapter 7…", "Stopped at chapter 6 – Retry", download state), toolbar "Check for new books" (shows `checkMessage`) and "+" (document picker for PDFs → `queueUpload`); unavailable → `unavailableReason` only.
  - `BookPlayerView`: cover, chapter title, scrubber with elapsed/remaining, −15 / play⇄pause / +15 (SF Symbols `gobackward.15`, `play.fill`/`pause.fill`, `goforward.15`), previous/next chapter, speed menu, sleep timer menu, chapter list sheet, Download/Remove download, delete book (confirmation).
  - A mini player bar above the floating tab bar on every tab while a book is loaded.
  - `LocalIntent`: `.playBook(title: String?)` ("play my book", "resume my book", "resume <title>", "play the book"), `.nextChapter`, `.checkForBooks` ("check for new books"); handled in `answerLocally` without Claude (`playBook` → last played book or title match; none → "You have no audiobooks yet").
  - `book_update` with `ready` → chime + iPhone voice "<title> is ready to listen."
- [ ] **Step 1:** Implement views, tab, intents, announcement; bump build to 44; STAND entry ("Audiobooks (build 44) … untested on hardware; Swift compiles in CI").
- [ ] **Step 2: Verify:** `grep -n "case live, gallery" ios/RayBanClaude/Views/BalaurComponents.swift` includes `books`; every `AppTab` switch handles `.books` (grep `switch tab`/`case .settings` sites); `cd channel && bun test` still green.
- [ ] **Step 3: Commit** `Audiobooks app: Books tab, mini player, voice commands (build 44)`.
