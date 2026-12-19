# Code conversations – design

Date: 2026-12-14 · Status: approved by the user on 2026-12-14 · Builds on: `2026-12-13-code-mode-design.md`

## Why
The user codes with Claude by voice through Balaur, the same way they work with Claude Code: Claude reports as it goes. Hearing every update aloud would get old fast. They want to **see** the whole conversation for each project in the Code tab, as in Anthropic's own apps, and **choose which kinds of message are read aloud**. By default they should hear only what needs them and what got done.

## Goals
- **Per-project conversation:** each Code project has its own conversation in the Code tab. It holds the user's requests and Claude's messages, laid out like Claude's apps: progress steps fold into a "Working… N steps" group.
- **Message kinds:** every message from Claude has one of five kinds:
  - **Plan:** what it is about to do;
  - **Progress:** a step it took;
  - **Done:** a summary of what changed;
  - **Needs you:** a decision or a yes;
  - **Problem:** something failed.
- **Read-aloud switches:** Settings → Code has a switch per kind. Defaults: **Done** and **Needs you** on; Plan, Progress and Problem off. Kinds that are off are only shown, never spoken.
- **Needs you:**
  - When read aloud, it chimes, and the app listens for the answer: yes/no, or one of the offered options.
  - On screen it shows answer buttons.
  - The Code tab shows a badge until it is answered.
- **Talking back:** the user can type or speak in a project's conversation.
- **The changelog:**
  - the conversation itself;
  - plus a `CHANGELOG.md` in the project folder, where each Done is added with its date, so it is also readable on the PC.
- **Logs are kept:** they are never deleted.
- **Compaction (condense):** older parts of a conversation are replaced by a written summary, like Claude Code's compact. The full detail moves into a zipped archive that can still be opened from the summary card.

## Non-goals
- Showing raw tool calls or diffs in the conversation. Claude writes the messages in plain words.
- Syncing a conversation edited on the PC back into the app.
- Code messages in the Live tab's feed.

## Anti-goals
- Every step spoken, or a stream of small talk while Claude works.
- Silent kinds slowing everyday answers. The server makes voice audio only for kinds that are switched on.
- Losing history: compaction never deletes anything without first writing an archive that can be read back.

## Approaches (chosen: A)
- **A. A separate channel for Code messages (chosen by the user):**
  - a new tool lets Claude post a tagged message to a project's conversation;
  - the server keeps the conversations and sends them to the Code tab;
  - the phone tells the server which kinds to voice.
- **B. Normal replies with a kind label:** rejected. Every progress step would land in the Live feed, and the server would voice messages that are never played.
- **C. Instructions only (Claude skips the kinds that are off):** rejected. There would be no full conversation or changelog to look at.

Compaction (the user chose "condensed" over "collapsible only"): Claude writes the summary, because the channel server cannot summarize on its own. The server does the archiving.

## Design

### Server (channel)
- **Storage:** `STATE_DIR/code-threads/<project>/`. It is outside the project folder, so the conversation is not synced as project files.
  - `thread.jsonl`: the live conversation, one JSON entry per line.
  - `archive-<from>-<to>.jsonl.gz`: compacted parts.
- **Entry:** `{ id, at, author: "you" | "claude", kind, text, head?, options?, answered?, archive? }`
  - Claude's kinds are `plan`, `progress`, `done`, `needs_you` and `problem`.
  - The user's entries have kind `request` (a request) or `answer` (the reply to a Needs you, which links to it via `reply_to`).
  - `summary` is the kind of a compaction entry. It carries `archive` (the file name) and `count` (how many entries it replaced).
- **New MCP tool `code_post {project?, kind, text, options?, reply_to?}`:**
  - The project defaults to the open project, from `code_project`.
  - `options` is for `needs_you`, up to 4 short choices. Without options, the choices are yes and no.
  - `reply_to` ends the app's "thinking" state for the message being answered.
  - `text` is plain spoken-style prose, up to 1,000 characters (Progress up to 200).
  - It appends the entry, appends each `done` to the project's `CHANGELOG.md` (`## YYYY-MM-DD HH:MM` plus the text), and broadcasts `{type: "code_post", project, entry, audio_b64?}`.
  - It voices the message only if its kind is switched on in the app's read-aloud list.
- **The app's read-aloud list:** the app sends `code_speak: [kinds]` with every ping and after any change. The server keeps the last list it received; until it hears one, the defaults are `done` and `needs_you`.
- **User entries:**
  - Messages from the Code tab (`[Code: <name>] …`) are recorded as `request`; when they answer a Needs you, the answer entry carries `reply_to`.
  - Voice requests that name a project are recorded when Claude posts its first message with that `reply_to`. The server keeps the triggering message's text and adds it as a `request` just before Claude's entry.
- **New WebSocket requests:**
  - `{type: "code_thread", project}` → `{type: "code_thread", project, entries}`: the live thread, with summary cards in place.
  - `{type: "code_archive", project, archive}` → `{type: "code_archive", project, archive, entries}`: an archive unzipped and read.
  - Both check the project name with `findProject`, and the archive name against an allowlist pattern.
- **Compaction:**
  - **New tool `code_compact {project?, summary, keep_last?}`:**
    - it moves all entries except the last `keep_last` (default 20) and any unanswered Needs you into a gzip archive;
    - it reads the archive back to check it;
    - only then it rewrites `thread.jsonl` with one `summary` entry in their place.
  - **When:**
    - on request ("compact the tip calc log", or the **Condense** button in the conversation sends `[Code: <name>] condense the conversation`);
    - automatically, when the live thread passes **300 entries**: the next `code_post` result tells Claude to write a summary and call `code_compact`.
  - **The summary:** Claude writes it from the entries being archived (it reads them with `code_thread_read {project, from?, to?}`, a third small tool). It covers what was built, the key decisions, open issues, and the files that matter.
  - Summaries of earlier summaries are allowed: the archived part may itself contain a summary entry.
- **Handbook section CODE MODE** is extended:
  - in Code mode, talk through `code_post`, not `reply`;
  - first a Plan (one or two sentences);
  - Progress only for meaningful steps (not every file);
  - Done at the end (what changed, how to try it);
  - Needs you only when blocked (then wait);
  - Problem when something fails and Claude cannot fix it.
  - Heads stay as decided: Bella builds, Atlas fixes and explains, Sage gives status.
- **Quick session:** these tools are main-session only, like `code_project`.

### iPhone app
- **Settings → Code:**
  - five "Read aloud" switches: Plan, Progress, Done, Needs you, Problem;
  - a note: "Everything is always shown in the project's conversation."
- **Conversation screen** (from the project screen, which also gains a "Conversation" entry at the top):
  - **Your messages:** right-aligned bubbles.
  - **Plan:** a card with a list icon.
  - **Progress:** consecutive Progress entries fold into "Working… N steps", which can be expanded, like the tool calls in Claude's apps.
  - **Done:** a card with a check.
  - **Problem:** a red card.
  - **Needs you:** an amber card with option buttons; it greys out once answered.
  - **Summary:** a card "Summary of Dec 1–12 (84 messages)" with the summary text and "Show full history", which loads the archive into a read-only sheet.
  - **Bottom:** a text field plus a mic button (dictation through the app's own speech recognizer), and a **Condense** item in the ⋯ menu.
- **Speaking:**
  - `code_post` messages with audio play through the normal voice queue in the head's voice.
  - Kinds that are off are not spoken, even if audio arrives from an older server.
  - A spoken Needs you chimes first; then the app listens once for the answer, as with the call confirmations (yes/no or an option name). The answer is sent as `[Code: <name>] <answer>` with `reply_to`.
- **Phone copy of every Code conversation (user's request: "makes it easier to pick back up where you left off"):** the app keeps each
  project's live thread in `Documents/Balaur Projects/.conversations/<project>.json` (next to the project copies; also for
  server-only projects). It is filled from `code_thread` after connecting and kept current from every `code_post`, so the
  conversation – summaries included – can be read offline. Opened archives are cached there too. The server stays the source of truth;
  after a compaction the next `code_thread` replaces the phone copy.
- **Badge:** the Code tab shows how many Needs you are still unanswered.
- **Live tab:** while Claude works on a project, a small pill shows "Code: <name> – working…". Tapping it opens the conversation.

## Left to the builder
- Exact card styling (use the existing HUD palette and head colours).
- The `CHANGELOG.md` heading format and the archive file naming within the pattern.
- How many live entries the app loads at once (suggest the last 200, with "load earlier").
- Tests:
  - channel unit tests for the thread store (append, read, compaction with archive read-back, unanswered Needs you kept, archive name allowlist), the CHANGELOG append, and the voicing only for switched-on kinds;
  - e2e tests for `code_post` → app (with and without audio), `code_thread`, `code_compact` → `code_archive`;
  - Swift is checked by the CI build.

## My calls (please check)
1. Conversations are stored on the server (`code-threads`), not inside the project folder, and the phone keeps its own copy for offline reading (user: conversations must be viewable on the phone). Each Done is also written to the project's `CHANGELOG.md`.
2. Compaction happens on request (voice or the Condense button) and automatically past 300 messages. The last 20 messages and any unanswered question are always kept live.
3. A Needs you that is not read aloud still shows a badge and buttons, but doesn't chime.
4. Progress messages are short (200 characters) and only for meaningful steps. Claude decides what counts as meaningful.
5. Voice requests from the Live tab that are about a project show up in that project's conversation.
