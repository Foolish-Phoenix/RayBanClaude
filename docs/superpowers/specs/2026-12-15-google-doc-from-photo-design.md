# Google Doc from a photo – short design

## Intent
"Hey Balaur, make me a Google Doc with what I'm looking at" → the glasses (or phone) take a photo, Claude reads it,
a new Google Doc appears in the user's Drive, Balaur says it is done and the link reaches the phone.
First step towards Balaur using the user's Claude connectors; other connectors and the browser come later.

## Goals / non-goals
- Goal: one spoken request makes one Google Doc from the current photo, with no permission prompt in the way.
- Non-goals: editing, sharing or deleting Drive files; other connectors; controlling Opera GX.
- Anti-goal: Balaur quietly gaining broad Drive powers (trash, share) without the user's yes.

## Approaches
- **A. The user's claude.ai Google Drive connector in the main Claude Code session (chosen by the user).** The
  least to build and reuses the Google sign-in the user already gave Claude. Depends on the connector showing up in
  Claude Code on the photoserver (`claude mcp list`).
- B. Composio's MCP server added to the server's Claude Code – fallback if the claude.ai connector is not available there.
- C. The channel calls the Google Docs API itself (own Google Cloud project and OAuth) – most setup and code.

## Design
1. **Routing:** "Google Doc" / "Google Drive" / "Docs" requests always go to the main session (add to
   `MAIN_SESSION_TOPIC` in `channel/lib/patterns.ts`, with example and regex101 link). The phrase "what I'm looking
   at" already attaches a photo; "make a doc of this" should too (check the app's visual-question words).
2. **Approval:** `start.sh` (and `start.ps1`) pre-allow only the connector's *create file* tool – exact tool name taken
   from `claude mcp list` on the server. Anything else from Drive (update, trash, share) still goes through the normal
   approval, which the phone already shows as a yes/no.
3. **Handbook section "GOOGLE DOCS"** (`channel/lib/instructions.ts` handbook):
   - Title: a short description of what the photo shows (e.g. "Whiteboard – sprint plan, 15 Dec").
   - Body: the visible text copied exactly, then a short "Summary" section. No photo attached.
   - Reply first "One moment…", then "Done – it's in your Drive as <title>." with `chime: true`, and pass the doc's
     link so the phone shows it (reply's existing link/action field; builder checks which one fits).
   - If no Google connector is available: say so plainly ("Google Drive isn't connected on the server") – never pretend.
4. **Docs:** a line in `docs/` / README on connecting Google Drive in claude.ai and checking it on the server.

## Left to the builder
- The exact connector and tool names (from the user's `claude mcp list` output).
- Whether the connector creates a native Google Doc from text or only uploads a file (then upload as a Google Doc
  via its mime type, if the tool allows).

## Open
- Waiting on `claude mcp list` from the photoserver to confirm the connector is visible there.
