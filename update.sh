#!/usr/bin/env bash
# Keeps the server up to date by itself (Linux).
#
#   ./update.sh --install URL BRANCH   check every 5 minutes (cron) for new code on that repository branch
#   ./update.sh                         check once now
#   ./update.sh --uninstall            stop checking
#
# New code → fast-forward, `bun install`, and – only if the server part changed – restart the Claude Code
# session in tmux (session name "raybanclaude", started with ./start.sh). Local changes are never
# overwritten: if the checkout has any (other than bun's lockfile), the update is skipped and logged.
# Log: ~/.raybanclaude-update.log
set -euo pipefail
cd "$(dirname "$0")"
DIR="$(pwd)"
SESSION="raybanclaude"
LOG="$HOME/.raybanclaude-update.log"
CRON_TAG="# raybanclaude-auto-update"
export PATH="$HOME/.bun/bin:$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin:$PATH"

log() { echo "$(date '+%F %T') $*" >> "$LOG"; }

case "${1:-}" in
  --install)
    url="${2:?URL of the repository, e.g. https://github.com/you/RayBanClaude.git}"
    branch="${3:?branch to follow, e.g. main}"
    git config raybanclaude.updateUrl "$url"
    git config raybanclaude.updateBranch "$branch"
    { crontab -l 2>/dev/null | grep -vF "$CRON_TAG" || true
      echo "*/5 * * * * $DIR/update.sh $CRON_TAG"; } | crontab -
    echo "✓ Checking $url ($branch) every 5 minutes. Log: $LOG"
    exit 0 ;;
  --uninstall)
    { crontab -l 2>/dev/null | grep -vF "$CRON_TAG" || true; } | crontab -
    echo "✓ Automatic updates off"
    exit 0 ;;
esac

url="$(git config raybanclaude.updateUrl || true)"
branch="$(git config raybanclaude.updateBranch || true)"
[[ -n "$url" && -n "$branch" ]] || { echo "Not set up – run: ./update.sh --install URL BRANCH"; exit 1; }

# Only one run at a time
exec 9>"$DIR/.update.lock"
flock -n 9 || exit 0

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
# --neu: a fresh conversation – a long one makes every answer slower
tmux new-session -d -s "$SESSION" -c "$DIR" "./start.sh --neu"
log "restarted the '$SESSION' session"
