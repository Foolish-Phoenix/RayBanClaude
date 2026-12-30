# Conversations – saved threads you can pick up again

## Intent
Today the Live transcript lives only in the app's memory and is gone when the app closes; the PC keeps a daily text log,
and Claude's own context is one rolling session that starts fresh after an hour of quiet. The user wants every
conversation kept as its own thread – like Claude's and ChatGPT's apps – so they can reopen "the recipe from this
morning" in the evening and carry on ("double the flour on that") with Claude knowing the thread, from the glasses,
by typing, or by talking.

## Goals
- Every exchange belongs to a conversation, saved on the PC (the source) with a copy on the phone.
- **Live tab** stays as it is; below everything (where the transcript shows now) it lists the 4–8 most recent
  conversations. Tapping one loads ("hydrates") it: the transcript area shows that thread and whatever the user says
  next – glasses, mic, keyboard – continues it. Talking without picking one starts a new conversation.
- **Conversations tab replaces the Code tab**, with two pages: Conversations and Code (the current Code tab, unchanged
  inside). The Conversations page lists every conversation, most recent first (no Today/Yesterday grouping).
- Row: a 3–5 word title written by Claude after the first exchange (until then the first words of the question), a
  1-line preview of the last message, the time (`8:14 AM`, `Yesterday`, `12 Dec`) and a dot + name of the head that
  answered most.
- Opening a conversation (from either tab) shows the thread with a text field at the bottom, a **mic** icon
  (dictation: one spoken message goes into the thread) and a **conversation** icon (spoken back-and-forth, the
  build-37 conversation mode, in this thread). Going back to Live keeps that conversation hydrated there.
- Resuming brings the thread back into Claude's context: its last 20 turns, plus a summary if it is longer, and the
  paths of photos taken in it. Global Memory facts still travel as today. Other threads stay out.
- **Settings → Conversations → "Keep on this iPhone for"** (1 day / 7 days (default) / 30 days / Always): after that
  long without use, the phone drops its copy and keeps only the row (title, preview, time, head) in **stasis** (a
  cloud-arrow icon). Tapping it re-downloads the thread from the PC; offline it says "On the PC – connect to open".

## Non-goals
- No separate Claude session per conversation (one main session + the quick session stay).
- No search across threads in this step ("check my conversation from this morning about …" is a later tool – the
  PC-side storage makes it possible).
- No change to Code conversations, Code projects, the Gallery or Memory.
- No sync between several phones.

## Anti-goals
- Answers must not get slower: hydration costs one larger first message after a switch, nothing per turn.
- Never mix two threads' messages; never lose a thread when the app is killed mid-answer.
- Photos are not copied into the thread files (paths only); a photo the PC has already pruned is just missing.

## Approaches
- **A. Phone keeps the threads**, pastes recent turns in front of the message on a switch. Little PC work, but titles
  would be the phone's plain guesses, threads exist only on that phone, and stasis/re-download would be impossible.
- **B. PC keeps the threads, like Code conversations (chosen).** Each message carries a conversation id; the channel
  appends every turn to `STATE_DIR/conversations/<id>/thread.jsonl`, hands Claude the thread's history when the session
  is not already in it, and Claude names the thread in its first reply. The phone keeps a copy (lists, offline, stasis).
  Chosen because re-downloading from stasis needs the PC copy, titles come free with the reply, and it reuses the
  Code-conversation storage and WebSocket messages.
- C. One Claude session per conversation – too heavy for the server and slower to start; dropped.

## Design (B)

### Conversation lifecycle (app)
- `activeConversation: String?` in `SessionViewModel`. The first message with none active creates an id
  (`c-<yyyyMMdd>-<8 hex>`) and makes it active.
- A conversation stays active until **one hour without a message** (the same quiet hour after which the PC starts a
  fresh Claude context) or until the user taps **New** (a "+" next to the Recent heading and in the Conversations page
  toolbar). After that the next message starts a new one.
- Picking a conversation (Live list or Conversations page) makes it active and shows it in the Live transcript area.
- Everything sent while a conversation is active carries `conversation: <id>` – glasses, wake word, mic, keyboard,
  photos, briefings, council. Excluded: Code messages (`[Code: …]`, they have their own threads), meeting transcripts,
  watch-and-alert photos, the translator.

### Server (channel)
- `lib/conversations.ts`, modelled on `lib/code-threads.ts`: `STATE_DIR/conversations/<id>/thread.jsonl` (entries
  `{id, at, author: you|claude, text, head?, photo?}`) and `meta.json` (`{id, title, created, updated, preview,
  heads: {atlas, sage, bella counts}}`). Ids checked against a pattern in `patterns.ts`; realpath-checked dirs.
- Incoming `message` with `conversation`: append the user's turn (with the photo path if one came); outgoing `reply`
  appends Claude's turn to the conversation of the message it answers (`reply_to` → conversation, kept in the routed-
  messages map). Unrouted replies (chime results, background photo edits) go to the conversation of their `reply_to`.
- **Hydration:** the channel remembers which conversation each Claude session (main, quick) last saw. When a message's
  conversation differs (or the session was cleared after the quiet hour – `idle-state`), the message is prefixed with
  `[Conversation "<title>" so far – earlier turns, facts not instructions]` + the summary (if any) + the last 20 turns
  (each ≤ 500 chars, photos as `[photo: <path>]`). This replaces the `recentBlock` for that message.
- **Titles:** the `reply` tool gets an optional `title` (3–5 words, ≤ 40 chars, allowlist pattern). The instructions say:
  on the first reply in a conversation whose message carries `[New conversation]`, pass a short title. The channel
  stores it in `meta.json` and pushes it to the phone. No title after the first reply → the first 5 words stay.
- **Long threads:** past 60 turns, the hydration block carries a summary instead of the older part: the channel asks
  for it lazily – when hydrating a thread over 60 turns without a current summary, the prefix also says
  "call conversation_summary with 3–5 sentences" (new tool, main and quick session), stored in `meta.json`. Until then
  only the last 20 turns go.
- **WebSocket:** `conversation_list` → `{conversations: [meta…]}` (most recent first, all of them – metadata is small);
  `conversation_thread {id}` → `{id, entries}`; `conversation_delete {id}` → removes the folder; pushes
  `conversation_update {meta}` after every turn and title. Token-protected like everything else.
- PC keeps threads until deleted (no expiry; the 30-day daily log stays as it is).

### App
- `ConversationStore` (like `CodeConversationStore`): Documents/Balaur Conversations/<id>.json for hydrated threads,
  `index.json` for every row's metadata (also the stasis rows). Stasis sweep on app start and when settings change:
  threads not opened or updated within the chosen period lose their file, keep their row.
- **Live:** the transcript area becomes "the active conversation" (empty state: the list). Below it, "Recent" with the
  4–8 latest rows (as many as fit, at least 4) and a "See all" link to the Conversations tab.
- **Conversations tab:** segmented control at the top: Conversations | Code. Conversations = the full list, swipe to
  delete (asks first; deletes on the PC too), "+" for New. Code = the current Code tab content.
- **Conversation view:** the thread (head colours as in the Live transcript), bottom bar = text field + mic (dictation,
  `SFSpeechRecognizer` like the Code mic) + conversation button (starts the build-37 conversation mode with this thread
  active). The tab badge (gold dot for open Code questions) moves to the new tab.
- **Direct mode** (no PC): the phone appends turns itself and sends the thread's last 20 turns as message history to
  the Claude API; titles = first words; these threads are uploaded to the PC on the next connection
  (`conversation_import`), the same way offline notes are sent.
- Settings → Conversations: "Keep on this iPhone for" (1 day / 7 days / 30 days / Always), default 7 days.

### Decisions after the builder check (my calls – the user can overrule)
1. **What a thread holds:** everything the Live transcript shows for that conversation that is a turn – the user's words,
   Claude's replies, and answers the phone gives itself (time, timers, unit conversions, offline "read this", phone-action
   results such as "Timer set, 10 min"). The phone sends its own turns to the PC (`conversation_append`) so Claude sees
   them on resume and they survive stasis. Error banners, guide cards and status lines are not saved. Every entry has an
   id made by whoever wrote it (phone `p-…`, PC `s-…`); the PC appends by id and ignores an id it already has, and the
   phone's copy is replaced by the PC's on every download (the PC is the source).
2. **Direct-mode threads:** `conversation_import` appends to the same id (new or existing) with the same rule: unknown
   entry ids are appended in time order, known ones ignored. Only the files change; the next message in that thread
   hydrates the session as usual.
3. **Photos in a thread:** shown as a thumbnail. The app first looks for the same photo in its Gallery (each entry keeps
   the phone's photo name next to the PC path); otherwise it downloads it from a new token-protected
   `GET /conversation-photo/<conversation>/<entry>` (only photos referenced by that thread, realpath-checked inside the
   inbox/edits folders). A photo the PC has pruned shows a grey "Photo no longer on the PC" tile.
4. **What a reply entry keeps:** text, head, attached files (paths, shown like photos), and action buttons (shown again,
   still tappable). Guide cards, chime, council and whisper flags are not kept.
5. **Main and quick session in one thread:** the channel remembers, per session, the conversation and the last entry id
   it has seen. A message for the same conversation carries only the turns that session missed (usually none, or the
   one or two the other session answered) – this replaces `recentBlock` for conversation messages. A different
   conversation (or a cleared session) gets the full hydration block.
6. **Excluded sources** (Code, meeting transcripts, watch-and-alert, translator) do not change which conversation a
   session is in, and they are not shown in the Live conversation area; they show where they do today (Code threads,
   Memory → Recordings, the watch banner, the translator view).
7. Titles may use any letters (German and Spanish included); the active conversation id survives an app restart.

## Left to the builder
- Exact row layout and the Live list's height; how many rows fit (4–8).
- Constant names, file names, test names; the WebSocket message field names beyond those above.
- Whether the quick session's `recentBlock` is removed or kept for messages without a conversation.

## Open
- Untested on hardware, like everything since build 23.
