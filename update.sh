#!/usr/bin/env bash
# Keeps the server up to date by itself (Linux).
#
#   ./update.sh --install URL BRANCH   check every 5 minutes (cron) for new code on that repository branch
#   ./update.sh                         check once now
#   ./update.sh --uninstall            stop checking (and the start after a reboot)
#   ./update.sh --start                start the session if it isn't running (used after a reboot)
#
# New code → fast-forward, `bun install`, and – only if the server part changed – restart the Claude Code
# session in tmux (session name "raybanclaude", started with ./start.sh). Local changes are never
# overwritten: if the checkout has any (other than bun's lockfile), the update is skipped and logged.
# Log: ~/.raybanclaude-update.log
# The whole script sits in one { … } block: bash reads it completely before running it, so an update that
# rewrites this file while it runs cannot make bash continue in the middle of the new version.
{
set -euo pipefail
cd "$(dirname "$0")"
DIR="$(pwd)"
SESSION="raybanclaude"
LOG="$HOME/.raybanclaude-update.log"
CRON_TAG="# raybanclaude-auto-update"
BOOT_TAG="# raybanclaude-autostart"
# After a reboot: wait for the network, then start the session
BOOT_DELAY=30
export PATH="$HOME/.bun/bin:$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin:$PATH"

log() { echo "$(date '+%F %T') $*" >> "$LOG"; }

# How long to watch a fresh session for Claude Code's "development channels" question, and how often
DEV_PROMPT_WAIT=90
DEV_PROMPT_POLL=2
DEV_PROMPT_TEXT="I am using this for local development"
# A new folder (the quick session's .quick) may ask once whether to trust it – answered the same way
TRUST_PROMPT_TEXT="trust this folder"

# Claude Code asks once per start whether the development channel is meant for local development.
# Nobody is at the keyboard after an update or a reboot, so answer it (option 1 is already selected).
accept_dev_prompt() {
  local target="$1" waited=0
  while (( waited < DEV_PROMPT_WAIT )); do
    sleep "$DEV_PROMPT_POLL"
    waited=$(( waited + DEV_PROMPT_POLL ))
    tmux has-session -t "$SESSION" 2>/dev/null || return 0
    local pane
    pane="$(tmux capture-pane -pt "$target" 2>/dev/null || true)"
    if grep -qF "$TRUST_PROMPT_TEXT" <<< "$pane"; then
      tmux send-keys -t "$target" Enter
      log "answered the trust question in $target"
      continue
    fi
    if grep -qF "$DEV_PROMPT_TEXT" <<< "$pane"; then
      tmux send-keys -t "$target" Enter
      log "answered the development channel question in $target"
      return 0
    fi
  done
}

# After an hour without messages, start Claude's conversation fresh (/clear): a long conversation makes every
# answer slower. The channel writes idle-state (last activity in seconds, and whether the app records a meeting);
# memory, notes and recordings are files, a clear keeps them. Cleared once per quiet spell.
IDLE_FILE="$HOME/.claude/channels/raybanclaude/idle-state"
LAST_CLEAR="$HOME/.raybanclaude-last-clear"
IDLE_CLEAR_SECONDS=3600
maybe_clear_idle() {
  [[ -f "$IDLE_FILE" ]] || return 0
  tmux has-session -t "$SESSION" 2>/dev/null || return 0
  local last recording cleared now
  last="$(sed -n 's/^last=\([0-9]*\)$/\1/p' "$IDLE_FILE")"
  recording="$(sed -n 's/^recording=\([01]\)$/\1/p' "$IDLE_FILE")"
  [[ -n "$last" && "$recording" == "0" ]] || return 0
  now="$(date +%s)"
  (( now - last >= IDLE_CLEAR_SECONDS )) || return 0
  cleared="$(cat "$LAST_CLEAR" 2>/dev/null || echo 0)"
  [[ "$cleared" =~ ^[0-9]+$ ]] || cleared=0
  (( cleared < last )) || return 0
  local window
  for window in $(tmux list-windows -t "$SESSION" -F '#{window_index}'); do
    tmux send-keys -t "$SESSION:$window" "/clear" Enter
  done
  echo "$now" > "$LAST_CLEAR"
  log "fresh conversation after an hour of quiet"
}

# The channel asks for a restart (restart-wanted) when a change only takes effect at its start – e.g. Lyra moving to
# OmniVoice. Done once the app has been quiet for two minutes and no meeting is being recorded.
RESTART_FILE="$HOME/.claude/channels/raybanclaude/restart-wanted"
RESTART_QUIET_SECONDS=120
maybe_restart_wanted() {
  [[ -f "$RESTART_FILE" && -f "$IDLE_FILE" ]] || return 0
  local last recording
  last="$(sed -n 's/^last=\([0-9]*\)$/\1/p' "$IDLE_FILE")"
  recording="$(sed -n 's/^recording=\([01]\)$/\1/p' "$IDLE_FILE")"
  [[ -n "$last" && "$recording" == "0" ]] || return 0
  (( $(date +%s) - last >= RESTART_QUIET_SECONDS )) || return 0
  local reason
  reason="$(tr -cd 'a-z-' < "$RESTART_FILE")"
  rm -f "$RESTART_FILE"
  if tmux has-session -t "$SESSION" 2>/dev/null; then
    tmux kill-session -t "$SESSION"
    sleep 2
  fi
  start_session
  log "restarted the '$SESSION' session as the channel asked (${reason:-change})"
}

# Claude Code with the channel in tmux. A pane that ends stays open, so `tmux attach -t raybanclaude`
# shows why it stopped instead of a bare "[exited]".
# Window "main": the main session (Sonnet). Window "quick": the quick session (Haiku) for Sage/Bella small talk –
# off with `git config raybanclaude.quickSession off`; without it every message goes to the main session.
start_session() {
  # --neu: a fresh conversation – a long one makes every answer slower
  # 9>&-: the tmux server lives on – it must not inherit the update lock, or every later check skips silently
  tmux new-session -d -s "$SESSION" -n main -c "$DIR" "./start.sh --neu" 9>&-
  tmux set-option -t "$SESSION" remain-on-exit on >/dev/null
  accept_dev_prompt "$SESSION:main"
  if [[ "$(git config raybanclaude.quickSession || true)" != off ]]; then
    tmux new-window -d -t "$SESSION" -n quick -c "$DIR" "./start.sh --worker" 9>&-
    accept_dev_prompt "$SESSION:quick"
  fi
}

# Start again by itself after every reboot (added once; older installs get it on their next check)
ensure_boot_entry() {
  crontab -l 2>/dev/null | grep -qF "$BOOT_TAG" && return 0
  { crontab -l 2>/dev/null || true
    echo "@reboot sleep $BOOT_DELAY && $DIR/update.sh --start $BOOT_TAG"; } | crontab -
  log "added the start after a reboot"
}

case "${1:-}" in
  --install)
    url="${2:?URL of the repository, e.g. https://github.com/you/RayBanClaude.git}"
    branch="${3:?branch to follow, e.g. main}"
    git config raybanclaude.updateUrl "$url"
    git config raybanclaude.updateBranch "$branch"
    { crontab -l 2>/dev/null | grep -vF "$CRON_TAG" || true
      echo "*/5 * * * * $DIR/update.sh $CRON_TAG"; } | crontab -
    ensure_boot_entry
    echo "✓ Checking $url ($branch) every 5 minutes, and starting after a reboot. Log: $LOG"
    exit 0 ;;
  --uninstall)
    { crontab -l 2>/dev/null | grep -vF -e "$CRON_TAG" -e "$BOOT_TAG" || true; } | crontab -
    echo "✓ Automatic updates and the start after a reboot are off"
    exit 0 ;;
  --start)
    tmux has-session -t "$SESSION" 2>/dev/null && exit 0
    start_session
    log "started the '$SESSION' session after a reboot"
    exit 0 ;;
esac

url="$(git config raybanclaude.updateUrl || true)"
branch="$(git config raybanclaude.updateBranch || true)"
[[ -n "$url" && -n "$branch" ]] || { echo "Not set up – run: ./update.sh --install URL BRANCH"; exit 1; }
ensure_boot_entry

# Only one run at a time
exec 9>"$DIR/.update.lock"
flock -n 9 || exit 0
maybe_clear_idle
maybe_restart_wanted

git fetch -q "$url" "$branch" || { log "fetch failed"; exit 1; }
old="$(git rev-parse HEAD)"
new="$(git rev-parse FETCH_HEAD)"
[[ "$old" == "$new" ]] && exit 0

# bun install rewrites the lockfile now and then – that change may go, anything else stops the update
git checkout -q -- channel/bun.lock 2>/dev/null || true
if ! git diff --quiet || ! git diff --cached --quiet; then
  log "skipped ${new:0:7}: the checkout has local changes ($(git diff --name-only | tr '\n' ' '))"
  exit 1
fi
if ! git merge -q --ff-only FETCH_HEAD; then
  log "skipped ${new:0:7}: local commits that are not on $branch"
  exit 1
fi
(cd channel && (bun install --frozen-lockfile >/dev/null 2>&1 || bun install >/dev/null 2>&1)) || log "bun install failed"
log "updated ${old:0:7} → ${new:0:7}"

# Restart only if the server side changed (an app-only change needs no restart)
if git diff --quiet "$old" "$new" -- channel .mcp.json start.sh; then
  exit 0
fi
if tmux has-session -t "$SESSION" 2>/dev/null; then
  tmux kill-session -t "$SESSION"
  sleep 2
fi
start_session
log "restarted the '$SESSION' session"
exit 0
}
