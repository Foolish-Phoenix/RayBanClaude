#!/usr/bin/env bash
# Start RayBan Claude: Claude Code with the channel + dashboard in the browser (macOS/Linux)
set -euo pipefail
cd "$(dirname "$0")"
PORT="${RAYBANCLAUDE_PORT:-18790}"

command -v claude >/dev/null || { echo "Claude Code is missing – please run ./setup.sh first."; exit 1; }
[[ -d channel/node_modules ]] || { echo "Dependencies are missing – please run ./setup.sh first."; exit 1; }

# Balaur's tools (reply, escalate …) must be loaded from the start: with tool search, Claude Code only names
# them, and the quick session (Haiku) never looked reply up – it wrote answers into its own window and every
# Sage/Bella question waited for the fallback to the main session. The main session also lost 2–3 s per search.
export ENABLE_TOOL_SEARCH=false

# --worker: the quick session – Claude Code on Haiku for Sage/Bella small talk, next to the main session.
# Its channel (channel/worker.ts) takes its messages from the main channel, so start this after ./start.sh.
# It runs in its own folder (.quick) so its conversations never mix with the main session's.
if [[ "${1:-}" == "--worker" ]]; then
  for _ in $(seq 1 120); do
    curl -fsS "http://localhost:$PORT/health" >/dev/null 2>&1 && break
    sleep 1
  done
  mkdir -p .quick
  cd .quick
  quick_allowed=(
    "mcp__raybanclaude__reply" "mcp__raybanclaude__edit_message" "mcp__raybanclaude__phone_action"
    "mcp__raybanclaude__remember" "mcp__raybanclaude__forget" "mcp__raybanclaude__escalate"
    "mcp__raybanclaude__note_save" "mcp__raybanclaude__notes_list" "mcp__raybanclaude__note_read" "mcp__raybanclaude__books_list"
    "mcp__raybanclaude__list_items" "mcp__raybanclaude__list_add" "mcp__raybanclaude__list_check" "mcp__raybanclaude__list_remove"
    "WebSearch" "WebFetch" "Read(~/.claude/channels/raybanclaude/handbook.md)"
  )
  echo "◉ Balaur quick session (${RAYBANCLAUDE_QUICK_MODEL-haiku}) is starting …"
  # dontAsk: anything not listed above is refused instead of waiting for someone at the keyboard
  exec claude --model "${RAYBANCLAUDE_QUICK_MODEL-haiku}" --settings ../no-thinking.json \
    --mcp-config ../channel/quick-mcp.json --strict-mcp-config \
    --dangerously-load-development-channels server:raybanclaude \
    --permission-mode dontAsk --allowedTools "${quick_allowed[@]}"
fi

# Open the dashboard as soon as the channel is running
(
  for _ in $(seq 1 90); do
    if curl -fsS "http://localhost:$PORT/health" >/dev/null 2>&1; then
      if command -v open >/dev/null; then open "http://localhost:$PORT"; else xdg-open "http://localhost:$PORT" >/dev/null 2>&1 || true; fi
      exit 0
    fi
    sleep 1
  done
) &

echo "◉ RayBan Claude is starting … the dashboard will open in your browser shortly."
# Pre-approve only RayBan Claude's own tools – everything else still asks
# Earlier glasses session in this folder? Then continue there (--neu starts fresh)
resume=()
session_dir="$HOME/.claude/projects/$(pwd | sed 's/[^A-Za-z0-9]/-/g')"
if [[ "${1:-}" != "--neu" ]] && compgen -G "$session_dir/*.jsonl" > /dev/null; then
  resume=(--continue)
  echo "  Resuming the last conversation (new conversation: ./start.sh --neu)"
fi
# Spoken answers should come fast: a quick model at low effort. Override with RAYBANCLAUDE_MODEL /
# RAYBANCLAUDE_EFFORT (e.g. opus / high); set one to "" to use Claude Code's own default.
speed=()
model="${RAYBANCLAUDE_MODEL-sonnet}"
effort="${RAYBANCLAUDE_EFFORT-low}"
[[ -n "$model" ]] && speed+=(--model "$model")
[[ -n "$effort" ]] && speed+=(--effort "$effort")
# Thinking is what made answers slow: off unless RAYBANCLAUDE_THINKING=on.
[[ "${RAYBANCLAUDE_THINKING-off}" != on ]] && speed+=(--settings "$(dirname "$0")/no-thinking.json")
echo "  Model: ${model:-default} · effort: ${effort:-default} · thinking: ${RAYBANCLAUDE_THINKING-off}"
# Reading the photo from the glasses and the note/list tools never wait for an approval on the phone – each
# approval was a round trip through the phone before Claude could even look. Home Assistant control still asks.
# Code mode: the code_project tool and file edits inside ~/Balaur Projects (the project folders) need no phone approval;
# running commands there still asks. A custom CODE_DIR in .env is not covered – edits there ask as usual.
allowed=(
  "mcp__raybanclaude__code_project" "mcp__raybanclaude__code_post" "mcp__raybanclaude__code_compact" "mcp__raybanclaude__code_thread_read"
  "Read(~/Balaur Projects/**)" "Edit(~/Balaur Projects/**)"
  "mcp__raybanclaude__reply" "mcp__raybanclaude__edit_message" "mcp__raybanclaude__request_photo"
  "mcp__raybanclaude__phone_action" "mcp__raybanclaude__remember" "mcp__raybanclaude__forget"
  "mcp__raybanclaude__note_save" "mcp__raybanclaude__notes_list" "mcp__raybanclaude__note_read" "mcp__raybanclaude__books_list"
  "mcp__raybanclaude__list_items" "mcp__raybanclaude__list_add" "mcp__raybanclaude__list_check" "mcp__raybanclaude__list_remove"
  "mcp__raybanclaude__home_find"
  # Google Docs from a photo: creating a file in the user's claude.ai Google Drive connector needs no phone approval;
  # changing, sharing or deleting Drive files still asks.
  "mcp__claude_ai_Google_Drive__create_file"
  # Photo edits: the tool only takes Balaur's own photos and runs ImageMagick / Real-ESRGAN itself (no shell)
  "mcp__raybanclaude__photo_edit"
  # Saved conversations: storing a summary Balaur wrote of a long conversation
  "mcp__raybanclaude__conversation_summary"
  "Read(~/.claude/channels/raybanclaude/inbox/**)" "Read(~/.claude/channels/raybanclaude/handbook.md)"
)
exec claude "${resume[@]}" "${speed[@]}" --dangerously-load-development-channels server:raybanclaude \
  --allowedTools "${allowed[@]}"
