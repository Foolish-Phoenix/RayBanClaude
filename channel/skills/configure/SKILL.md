---
name: raybanclaude-configure
description: Set up the RayBan Claude channel – pairing with the iPhone, optional voice output (ElevenLabs or a local TTS server) and port
---

# Set up the RayBan Claude channel

The channel stores its settings in `~/.claude/channels/raybanclaude/`
(Windows: `%USERPROFILE%\.claude\channels\raybanclaude\`).

## Pairing (recommended)

1. Start Claude Code with the channel:
   `claude --dangerously-load-development-channels server:raybanclaude`
2. Open the dashboard: <http://localhost:18790>
3. Scan the QR code with the iPhone camera → “Open in RayBan Claude” → confirm.

Phone and PC must be on the same Wi-Fi. On Windows, allow the firewall prompt for
**private networks** on first start.

## Optional settings (`.env` in the folder above)

```
# More natural voice (paid; without a key the iPhone speaks for free)
ELEVENLABS_API_KEY=<your-elevenlabs-key>

# Voice (default: Charlotte)
ELEVENLABS_VOICE_ID=XB0fDUnXU5powFXDhCwa

# Which voice speaks: iphone | elevenlabs | openai (default: elevenlabs if a key is set, otherwise iphone)
TTS_BACKEND=openai

# Free local voice: any OpenAI-compatible /v1/audio/speech server, e.g. Kokoro-FastAPI
#   docker run -d -p 8880:8880 ghcr.io/remsky/kokoro-fastapi-cpu
OPENAI_TTS_URL=http://localhost:8880/v1/audio/speech
OPENAI_TTS_MODEL=kokoro

# Balaur's heads: Kokoro voice and speed (0.5–2) per head (defaults shown)
HEAD_ATLAS_VOICE=bm_george
HEAD_ATLAS_SPEED=1
HEAD_SAGE_VOICE=af_heart
HEAD_SAGE_SPEED=0.95
HEAD_BELLA_VOICE=af_bella
HEAD_BELLA_SPEED=1.05

# Different port (default 18790)
RAYBANCLAUDE_PORT=18790

# Open the dashboard on every start (1) or never open it (RAYBANCLAUDE_NO_BROWSER=1)
RAYBANCLAUDE_OPEN_DASHBOARD=0
```

All voice settings (iPhone, ElevenLabs, local TTS with a voice per head) can also be set directly in the dashboard under *Voice output*.

## Reset the token

Delete the `.channel-token` file in the folder above and restart Claude – then
scan the QR code again.
