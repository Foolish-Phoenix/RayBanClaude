#!/usr/bin/env bash
# Balaur – OmniVoice on the Balaur server itself, for when it cannot run on the PC (docs/AUDIOBOOKS.md).
# Installs it into ~/omnivoice (no sudo), uses the Intel GPU when PyTorch can, measures how fast Lyra reads here,
# then restarts the channel, which starts OmniVoice beside it and moves Lyra to it.
#   bash ~/raybanclaude/omnivoice/server-setup.sh          (add --no-restart to keep the channel running)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
VENV="$HOME/omnivoice"
INDEX="https://download.pytorch.org/whl/cpu"

if ls /dev/dri/renderD* >/dev/null 2>&1 && lspci 2>/dev/null | grep -Eiq '(vga|display).*intel'; then
  INDEX="https://download.pytorch.org/whl/xpu"
  echo "== Intel graphics found – trying PyTorch for Intel GPUs (falls back to the processor if it cannot use it)"
else
  echo "== No Intel GPU found – OmniVoice runs on the processor"
fi

echo "== Python environment in $VENV"
[ -x "$VENV/bin/python" ] || python3 -m venv "$VENV"
"$VENV/bin/pip" install -q --upgrade pip
echo "== PyTorch (a few GB, takes a while)"
"$VENV/bin/pip" install -q torch torchaudio --index-url "$INDEX"
echo "== OmniVoice"
"$VENV/bin/pip" install -q omnivoice==0.2.1 fastapi uvicorn python-multipart soundfile

echo "== Speed test"
"$VENV/bin/python" "$HERE/speed-test.py"

if [ "${1:-}" != "--no-restart" ]; then
  echo "== Restarting the channel so it starts OmniVoice"
  # Detached, so the restart also works when this runs inside the channel's own tmux session (asked by voice)
  setsid bash -c "sleep 2; tmux kill-session -t raybanclaude 2>/dev/null; '$HERE/../update.sh' --start" >/dev/null 2>&1 < /dev/null &
fi
echo "Done. Lyra moves to OmniVoice once it has loaded (within 10 minutes). To undo: rm -rf $VENV and restart the channel."
