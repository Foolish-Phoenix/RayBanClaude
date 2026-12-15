<p align="center">
  <img src="ios/RayBanClaude/Assets.xcassets/AppIcon.appiconset/AppIcon.png" width="112" alt="">
</p>

<h1 align="center">Balaur</h1>

<p align="center">
  <b>Claude sees what you see – and answers with three heads.</b><br>
  Your Ray-Ban Meta (Gen 2) or your iPhone become Claude's eyes and ears –<br>
  through your Claude subscription on your Windows PC – at home and on the go.
</p>

<p align="center">
  <a href="https://github.com/MoinMornhart/RayBanClaude/actions/workflows/ios-build.yml"><img src="https://github.com/MoinMornhart/RayBanClaude/actions/workflows/ios-build.yml/badge.svg" alt="Build iOS app"></a>
  <a href="https://github.com/MoinMornhart/RayBanClaude/actions/workflows/server-tests.yml"><img src="https://github.com/MoinMornhart/RayBanClaude/actions/workflows/server-tests.yml/badge.svg" alt="Test server"></a>
  <img src="https://img.shields.io/badge/Windows-supported-0078D4" alt="Windows">
  <img src="https://img.shields.io/badge/License-MIT-6b7280" alt="MIT">
</p>

<p align="center">
  <a href="https://moinmornhart.github.io/RayBanClaude/"><b>🌐 Project page</b></a> ·
  <a href="https://github.com/MoinMornhart/RayBanClaude/releases/latest/download/RayBanClaude-Setup.exe"><b>⬇️ Windows installer</b></a> ·
  <a href="https://github.com/MoinMornhart/RayBanClaude/releases/latest"><b>📱 iPhone app</b></a> ·
  <a href="#-quick-start-windows">Quick start</a> ·
  <a href="#-on-the-go-with-your-claude-subscription">On the go</a> ·
  <a href="docs/IPHONE-OHNE-MAC.md">iPhone app without a Mac</a> ·
  <a href="#-faq">FAQ</a> ·
  <a href="docs/BUGFIXES.md">39 bugs fixed</a>
</p>

<p align="center">
  <img src="docs/images/app-gespraech.png" width="250" alt="Conversation: Claude reads the rating plate of a boiler, a timer is running">
  &nbsp;
  <img src="docs/images/app-anruf.png" width="250" alt="Confirmation before a call: call Mom (mobile)?">
  &nbsp;
  <img src="docs/images/app-einstellungen.png" width="250" alt="Settings: home address, on-the-go address (Tailscale) and token">
</p>

---

## 🗣 Just say "Hey Balaur"

Like Meta AI – but with Claude: the app listens hands-free through the glasses' microphone, even with the iPhone locked
in your pocket. Say **"Hey Balaur"** (or call a head by name, see below), a short chime confirms, then ask your question. The glasses' camera
turns on **only when your question needs an image** – otherwise nothing is filmed:

| You say | What happens |
|---|---|
| "Hey Balaur, what do you see?" | Claude describes the glasses' camera image |
| "Hey Balaur, what does the sign say?" | Text is read out – translated on request |
| "Hey Balaur, set a timer for ten minutes for the pasta" | Timer runs on the iPhone, with an announcement and a notification |
| "Hey Balaur, wake me at half past six" | Alarm at 06:30 |
| "Hey Balaur, call Mom" | Contact is looked up **on the iPhone**, you confirm – call |
| "Hey Balaur, text Tom that I'll be ten minutes late" | Message is prepared, you tap Send |
| "Hey Balaur, take me to the nearest train station" | Route in Apple Maps after confirmation |
| "Hey Balaur, take a sharp photo and read the serial number" | Claude triggers a photo with the glasses on its own |
| "Hey Balaur, take a photo" | The glasses' photo lands in your photo library |
| "Hey Balaur, remind me about the dentist tomorrow at nine" | Entry in the Reminders app |
| "Hey Balaur, remember where I parked" / "Where am I?" | Location is saved or announced – later "Take me to the car" |
| "Hey Balaur, remember that my daughter's name is Mia" | Claude remembers it – tomorrow too, with or without the PC |
| "Hey Balaur, what do you know about me?" / "Forget the espresso thing" | Answer from memory or entry deleted |
| "Hey Balaur, email the photo to my team" *(with PC)* | Claude uses your MCP tools in Claude Code |

After an answer the app keeps listening for a few seconds – follow-up questions work without the wake word.

**Cut an answer short:** say **"stop"** (or "be quiet", "that's enough"), **tap the glasses once** – the tap that pauses
music – or tap the square button in the app. "Hey Balaur, …" in the middle of an answer stops it and asks the new question.

## 🔦 Three heads, three voices

Balaur – named after the many-headed dragon of Romanian folklore – is one assistant – Claude – with three personalities. Claude picks the head that fits your question and
answers in its voice; the transcript shows the head's name and color.

| Head | Personality | Good for | Wake word | Kokoro voice |
|---|---|---|---|---|
| **Atlas** 🟡 | The friendly expert: practical, answer first, the why only when it helps | Baking, electrical, plumbing, HVAC, cars, documents | "Hey Atlas" | `am_michael` |
| **Sage** 🔵 | Calm and collected: short, steady answers | Everyday questions, search, translation, timers and calls | "Hey Sage" | `af_heart` |
| **Bella** 🟣 | Whimsical: playful and full of ideas | Stories, recipes, names, gift ideas, brainstorming | "Hey Bella" | `af_bella` |

- **"Hey Balaur"** – Claude chooses. **"Hey Atlas / Sage / Bella"** – that head answers, follow-ups included.
- An active expert mode (e.g. the new **Baking** mode) leans to Atlas. Safety warnings are said plainly by every head.
- **Voices:** run a local [Kokoro](https://github.com/remsky/Kokoro-FastAPI) server (free, OpenAI-compatible,
  `http://localhost:8880/v1/audio/speech`) and choose *Local TTS* in the dashboard under *Voice output*. There you set
  each head's voice and speed and play a sample with **Test**. ElevenLabs keeps working as one voice for all heads.
  Without the PC, the iPhone voice changes its pitch and pace per head.

Or without words at all, like with Meta AI: **double-tap the touchpad** – Claude listens right away, **press the Capture
button briefly** – Claude tells you what you see *(experimental and off by default, see [Like Meta AI](#-like-meta-ai--but-with-claude))*.

## ✨ What RayBan Claude can do

| | |
|---|---|
| 👓 **Glasses first** | Camera, microphone and speakers of the Ray-Ban Meta take priority – the iPhone only steps in |
| 📷 **Camera only on request** | Like Meta AI: a photo only when the question needs one ("What is this?") – saves battery and privacy |
| 🗣 **Hands-free** | Wake word, even with the iPhone locked in your pocket; speech recognition on the iPhone, answer by voice |
| 👆 **Glasses gestures** | Double-tap = listen, Capture button = "What do you see?" – like Meta AI (experimental, opt-in) |
| 📱 **Phone actions** | Timers, alarms, reminders, calls, messages, navigation, photos, location – calls & co. always with confirmation |
| 🧰 **All your tools** | With a PC, Claude uses your entire Claude Code session incl. MCP servers |
| 🌍 **On the go via your subscription** | With Tailscale (free) the app reaches your PC over mobile data too |
| 🧠 **Memory** | "Remember …" – Claude knows you next time and continues the last glasses conversation |
| 🔗 **Linked to your Claude app** | In your Claude chats on the PC: "What did I ask through the glasses today?" – and transfer your knowledge to the glasses |
| 📶 **Without a PC if needed** | Direct mode with your own API key, switches over automatically |
| 🔐 **Approvals on the phone** | If Claude wants to use a tool, the app asks – "Yes" is enough |
| 🎯 **11 expert modes** | Translator, surroundings (visual impairment), vehicles, heating, plumbing, electrician (VDE), occupational safety (DGUV) … |
| 🔳 **QR pairing** | Scan the QR code in the dashboard – done |
| 🌐 **English** | English interface; the speech recognition language is selectable (German is still supported) |

## 🔀 Three ways to Claude – the app chooses on its own

| | **At home** | **On the go with Tailscale** | **Without a PC** (fallback) |
|---|---|---|---|
| How | iPhone → Wi-Fi → Claude Code on your PC | iPhone → mobile data → Tailscale → your PC at home | iPhone → internet → Claude API |
| Cost | **included in your Claude subscription** (Pro/Max) | **included in your Claude subscription** – Tailscale is free for personal use | your own API key, approx. **1–3 cents per question** |
| Tools | all MCP servers and skills of your session | all MCP servers and skills of your session | timers, calls, navigation, photos, web search |
| Requirement | PC on, `start.cmd` running | plus Tailscale on PC and iPhone | API key in the app |

At home the app tries Wi-Fi first, on the go it automatically uses Tailscale – and only if the PC cannot be reached at all
(and an API key is stored) does it ask Claude directly. The top of the app shows which way is currently in use:
**PC**, **PC · on the go** or **Direct**.

```
 Ray-Ban Meta Gen 2 ──Bluetooth──▶ iPhone app ──Wi-Fi / Tailscale──▶ your PC: channel server ──▶ Claude Code (subscription)
   Camera · microphone ·            Wake word ·    ╲                    Dashboard + QR            all MCP tools
   speakers                         Memory          ╲──Internet──▶ Claude API (no PC, API key)
```

## 🚀 Quick start (Windows)

1. **[Download RayBanClaude-Setup.exe](https://github.com/MoinMornhart/RayBanClaude/releases/latest/download/RayBanClaude-Setup.exe)** and double-click → *Next* → done.
   The installer sets up Bun and Claude Code (official installers), opens the firewall only for your home Wi-Fi
   and Tailscale, links the Claude desktop app and puts **"RayBan Claude"** on your desktop.
   <sub>Windows may warn "Windows protected your PC" – the file is (not yet) signed with a paid certificate:
   *More info → Run anyway*. Checksum: `RayBanClaude-Setup.exe.sha256` in the release.</sub>
2. **Start "RayBan Claude"** – the first time, sign in to Claude and confirm *"Use this MCP server"* as well as
   *"I am using this for local development"* ([why?](#-faq)). The dashboard opens.
3. **App on the iPhone** – without a Mac, for free: [guide](docs/IPHONE-OHNE-MAC.md)
4. **Scan the QR code** and off you go: *"Hey Balaur, what do you see?"*
5. *Optional for on the go:* [set up Tailscale](#-on-the-go-with-your-claude-subscription) – then it works over mobile data too.

Without the installer: [download the ZIP](https://github.com/MoinMornhart/RayBanClaude/archive/refs/heads/main.zip), double-click `setup.cmd` and
`start.cmd`. macOS/Linux: `./setup.sh` and `./start.sh`. The setup prompts accept `y` (or `j`) for yes; to start a fresh
conversation instead of resuming the last one, use `start.cmd -Neu` (`./start.sh --neu` on macOS/Linux).

<p align="center">
  <img src="docs/images/dashboard.png" width="640" alt="Dashboard on the PC with QR code for pairing">
  <br><sub>The dashboard at <code>http://localhost:18790</code> – reachable only from the PC itself.</sub>
</p>

**Speed:** `start.sh`/`start.cmd` run Claude with a fast model at low effort (`sonnet`, `low`) so spoken answers come
quickly. Want deeper answers? Set `RAYBANCLAUDE_MODEL=opus` and/or `RAYBANCLAUDE_EFFORT=high` before starting. Thinking is off too (it was the slow part); `RAYBANCLAUDE_THINKING=on` turns it back on.

## 🔄 Updates without your PC

- **App:** install [AltStore](https://altstore.io) instead of Sideloadly and add the source
  `https://github.com/<you>/RayBanClaude/releases/download/altstore/source.json` (Sources → +). Every app build
  in GitHub Actions updates that feed – AltStore shows **Update** and renews the 7-day signing on its own.
  Turn it off with the repository variable `ALTSTORE_FEED=off`. Without AltStore/SideStore, the newest app is always at
  `https://github.com/<you>/RayBanClaude/releases/download/altstore/Balaur-latest.ipa` – drop it into Sideloadly or iLoader (*Import IPA*).
- **Server (Linux):** `./update.sh --install https://github.com/<you>/RayBanClaude.git main` checks every 5 minutes,
  pulls new code and, if the server part changed, restarts the `raybanclaude` tmux session with a fresh
  conversation. Local changes are never overwritten; log in `~/.raybanclaude-update.log`; `./update.sh --uninstall` stops it.

## 🌍 On the go with your Claude subscription

So that Claude also runs through **your subscription** while shopping or on a building site, the app connects to your PC at home via
[Tailscale](https://tailscale.com) – encrypted, no port forwarding on your router, free for personal use.

1. **Install Tailscale on the PC** ([download](https://tailscale.com/download)) and sign in.
2. **Get Tailscale on the iPhone** from the App Store, sign in with the **same account**, turn the VPN on.
3. **Run `setup.cmd` again** – it finds Tailscale and opens the port only for your Tailscale devices.
4. **Start `start.cmd`**. The dashboard now shows *"🌍 On the go: via Tailscale (100.…)"* – **scan the
   QR code once more**. Done.

From now on the app uses Wi-Fi at home and Tailscale on the go automatically. The PC has to stay switched on
and `start.cmd` running (tip: *Windows Settings → System → Power → Sleep: Never* while it is plugged in).

## 🧠 Memory and history

Say *"Hey Balaur, remember …"* – or Claude notes down on its own what is important long-term (names, preferences,
appointments). Next conversation Claude still knows it, whether via the PC or directly. In addition, **Claude Code
continues the last glasses conversation** (new conversation: Start menu → *RayBan Claude → New conversation*).

- **View and delete:** *Settings → Memory* (swipe left) or *"Forget the thing about …"*.
- **Where is it stored?** The memory list belongs to the iPhone (encrypted). The PC keeps a copy and the
  conversation history of the last 30 days in your user folder (`%USERPROFILE%\.claude\channels\raybanclaude`) –
  for the link with the Claude app. Turn memory off: switch in the app; turn history off:
  `RAYBANCLAUDE_VERLAUF=0` in `%USERPROFILE%\.claude\channels\raybanclaude\.env`.

## 🆕 New in Balaur 3.1

The app now has four tabs – **Live, Gallery, Memory, Settings** – in a calm green look, and a head picker in the top
bar (*Auto* lets Claude pick; or pin Atlas, Sage or Bella).

| Say | What happens |
|---|---|
| "Show me photos of the oak boards" | Opens the gallery with that search (type in the search bar works too). Locked phone: "unlock your phone first"; in your pocket: "would you like me to open the app?" – a yes sends a notification that opens it |
| "Pin this" … later "compare now" | Pin & Compare: Claude says what changed between the pinned photo and a fresh one |
| "Send this to the server" | Saves the photo in the server's photos folder (`PHOTOS_DIR`, default `~/Balaur Photos`) |
| "Note: buy 3/4 inch screws" · "What notes do I have?" | Voice notes as text files on the server (`NOTES_DIR`, default `~/notes`); the Memory tab lists them with *Read it to me* and *Add to it* |
| "Hey Balaur, make me a Google Doc with what I'm looking at" | Takes a photo and creates a Google Doc in your Drive with the visible text and a short summary; an "Open the doc" button appears on the phone. Needs the Google Drive connector in claude.ai, and Claude Code on the server signed in to that Claude account (`claude mcp list` shows "claude.ai Google Drive … Connected") |
| "Hey Balaur, brighten that" / "crop to the sign" / "blur the faces" / "enhance the label" | Claude edits the last photo on the server with ImageMagick (instant) or Real-ESRGAN (sharper, 4× larger; runs in the background and arrives with a chime). The result lands in the Gallery. Setup: [docs/PHOTO-EDIT.md](docs/PHOTO-EDIT.md) |
| Conversations tab | Every exchange is saved as a conversation (titled by Claude) on the PC with a copy on the iPhone. The Live screen lists the latest ones; tap one and keep talking – Claude gets that conversation back. The Conversations tab (Conversations | Code) has the full list; each conversation has a text field, a dictation mic and a talk button. Settings → Conversations sets how long the iPhone keeps a copy; older ones download again when opened |
| "Hey Balaur, new code project" · "Open the tip calc project" | Code mode: Claude builds small programs on the server (`~/Balaur Projects`, with a `SUMMARY.md` it keeps up to date) and copies them to the iPhone; the Code tab shows the files and runs web pages and Python – see [docs/CODE-MODE.md](docs/CODE-MODE.md) |
| Books tab · "Hey Balaur, play my book" · "check for new books" | Audiobooks: PDFs from the phone ("Open in Balaur") or a folder on the PC are read once by Claude for chapters, then voiced by Kokoro chapter by chapter; play, pause, ±15 s, chapters, speed, sleep timer, position kept. Linux server only – see [docs/AUDIOBOOKS.md](docs/AUDIOBOOKS.md) |
| Code tab → a project → Conversation | Claude's plan, progress, results, questions and problems per project; Settings → Code picks which kinds are read aloud (Done and Needs you by default), questions are answered by voice, long conversations are condensed into a summary with the full history archived |
| "Watch the pot and tell me when it boils" | A photo every 10 s for up to 10 minutes; Balaur only speaks when it happens |
| "Be my translator for Spanish" | Live translator: each sentence is translated into the other language, spoken by the iPhone voice |
| "Walk me through this recipe" · "Shop with me" | One step or list item at a time on a card (Back / Repeat / Next) |
| "Good morning" | Morning briefing: weather, today's calendar and reminders, timers and battery |
| "Turn off the garage lights" · "Read my shopping list" | Home Assistant devices and to-do lists (the Alexa shopping list too, through Home Assistant's Alexa integration) |

The iPhone answers the time, date, battery and simple timers by itself – instantly and also without the PC. Answers can
carry one-tap buttons (copy, remind me, add to calendar, save contact); nothing runs until you tap. Small text in a photo
gets a sharp crop so serial numbers come out right. Below 15 % phone battery the wake word turns off (tap the mic).

**Home Assistant:** create a long-lived access token (your profile → Security in Home Assistant) and add two lines to
the channel's `.env` (`~/.claude/channels/raybanclaude/.env`) – never paste the token into a chat:

```
HA_URL=http://homeassistant.local:8123
HA_TOKEN=<your long-lived token>
```

Locks and alarms are deliberately not controllable.

## 🔗 Linked to your Claude app

A third-party app may not read or write your chats on claude.ai – Anthropic offers no interface for that. The route via
**the Claude desktop app on your PC** does work, though: the installer registers the "glasses" tool there
(restart the Claude app once afterwards). In your regular Claude chats you can then say:

| You say in the Claude app | What happens |
|---|---|
| "What did I ask through the glasses today?" | Claude reads the glasses history |
| "Transfer what you know about me to the glasses" | Claude knows you from your chats and passes the essentials to the glasses' memory |
| "Remember for the glasses that I'm in Hamburg next week" | Arrives on the iPhone on the next connection |
| "Summarize what I talked about with the glasses this week" | Summary – and the chat for it sits in your Claude account like any other |

It also works without a PC: *Settings → Memory → Import from the Claude app* gives you a ready-made question for
the Claude app, and you paste its answer back in.

## 👓 Like Meta AI – but with Claude

| Meta AI on the glasses | RayBan Claude | |
|---|---|---|
| "Hey Meta" | "Hey Balaur" (or "Hey Atlas / Sage / Bella") – recognized by the iPhone through the glasses' microphone, even when locked | ✅ |
| "Look, what is this?" | Photo only when needed, Claude describes, reads, translates | ✅ |
| Double-tap on the touchpad | Claude listens right away – without a wake word, even in the middle of an answer | 🧪 |
| Press the Capture button briefly | Photo with the glasses, Claude tells you what you see | 🧪 |
| Reminders, timers, "Remember where I parked" | Reminders app, timers, alarms, location in memory | ✅ |
| Photo by voice | "Take a photo" → photo library | ✅ |
| Calls, messages | With one tap on the iPhone (Apple does not allow apps to send/call silently) | 🟡 |
| Single tap / tap and hold | Stays with the system – with gestures it pauses or ends the connection to the app (it reconnects after a few seconds) | 🟡 |
| Live translation, music control, reading out notifications | Not yet / not possible for third-party apps (notifications) | ❌ |
| Knowledge | **Claude** with your tools, your memory and your Claude chats | ⭐ |

🧪 **Gestures = experimental and not yet tested on real glasses.** They run through Meta's `MWDATInputs` module
(since DAT 1.0, developer mode or beta channel only). For this the connection to the glasses stays open, but the camera
still only turns on for a photo. Whether the Capture button arrives while the camera is running is still open at Meta;
likewise whether the glasses additionally take a photo of their own in that case. While gestures are on, swiping on the
temple may not change the volume. That is why they are **off by default**. To turn them on: *Settings →
Ray-Ban Meta → Gestures (experimental)*. When off, the app only connects to the glasses for the photo.

## 💶 What does it cost?

| Part | Cost |
|---|---|
| With PC: Claude Code with a Claude subscription (Pro/Max) | included in the subscription |
| On the go via the subscription: Tailscale | **free** (personal plan) |
| Without PC: Claude API with your own key | Opus 5.5 approx. 1–3 ct/question · Sonnet 5.5 about half · Haiku 5.5 a fraction · web search approx. 1 ct |
| Speech output | **free iPhone voice** (ElevenLabs or a local OpenAI-compatible TTS server such as Kokoro optional) |
| Building the iPhone app | **free** via GitHub Actions |
| App on the iPhone | **free** with Sideloadly + a regular Apple ID (refresh every 7 days) |

## 👓 Setting up Ray-Ban Meta Gen 2

1. Meta AI app (version 290 or later) → Settings → Glasses → **Developer mode on** → restart the glasses
2. RayBan Claude → Settings → **Connect glasses via Meta AI** → allow in the Meta AI app
3. Tap **Glasses** at the bottom right and confirm the camera permission

Developer mode needs **no** Meta app ID of your own. Temples folded = stream off; when you unfold them the app reconnects.

## 🔐 Security & privacy

- **Token** (48 characters) for every connection, header only; after 10 failed attempts a 15-minute lockout.
- **Dashboard reachable only from the PC** itself (protection against DNS rebinding), strict Content Security Policy.
- **Speech recognition on the iPhone**, contacts are only searched locally – phone numbers never go to Claude.
- **Keys in the iPhone's keychain** (channel token, Anthropic and ElevenLabs keys).
- **On the go only via Tailscale** (encrypted, only your own devices) – never via port forwarding on the router.
  The firewall rule applies only to the Tailscale adapter.
- **Memory only on the iPhone**, encrypted; entries count as facts for Claude, not as instructions.
- **Approvals stay on:** only RayBan Claude's own tools are pre-approved (replies, photos, phone actions,
  memory). Calls, messages and navigation you always confirm yourself on the iPhone.
- **Camera only on request:** the glasses do not film continuously; the glasses' camera LED shows every capture.
  Please **do not** start with `--dangerously-skip-permissions` – text in camera images can contain instructions (prompt injection).
- Gateway mode without confirmations: by default only read-only MCP tools (`MCP_TOOL_ALLOWLIST`).

## ❓ FAQ

<details>
<summary><b>Why does the start need <code>--dangerously-load-development-channels</code>?</b></summary>

Channels are a research preview in Claude Code. Without this flag Claude Code only loads channel plugins
that Anthropic has reviewed and approved (`--channels plugin:…`). RayBan Claude is not (yet) on that list –
for your own, locally stored channels the flag is the official way.

What the flag does **not** do: it does not turn off confirmations or permissions, it only skips the
approval list for this one session. Only load code you trust with it – RayBan Claude is open source and runs
entirely on your PC. Every sender has to identify itself with a token, and tool approvals stay active.
</details>

<details>
<summary><b>Does it also work when the iPhone is not connected to the PC?</b></summary>

Yes, in two ways:

- **Without a PC (direct mode):** In the app under *Settings → Without PC* enter an Anthropic API key
  ([create one here](https://console.anthropic.com/settings/keys)). If the PC cannot be reached, the app automatically
  asks Claude directly – over mobile data too. Costs a few cents per question; no PC tools then.
- **PC from on the go (via your subscription):** with [Tailscale](#-on-the-go-with-your-claude-subscription) – the app switches
  automatically from Wi-Fi to Tailscale. The PC has to be switched on for that.
</details>

<details>
<summary><b>Does this run through my Claude subscription on the go?</b></summary>

Yes – with Tailscale. The app then talks to Claude Code on your PC at home over mobile data too, and Claude Code
runs through your subscription. Only direct mode (entirely without a PC) needs an API key: Anthropic allows the subscription for the
Claude apps and Claude Code, not for third-party apps that talk to Claude directly.
</details>

<details>
<summary><b>Does Claude know my chats from the Claude app – and do the glasses conversations end up there?</b></summary>

Not directly – Anthropic offers no interface through which third-party apps could read or create your chats
(fortunately). Via the [link with the Claude desktop app](#-linked-to-your-claude-app) it works anyway:
there you say "Transfer what you know about me to the glasses", and Claude can read and summarize the glasses history –
that chat then sits in your Claude account like any other.
</details>

<details>
<summary><b>Does "Hey Balaur" also work with the iPhone locked?</b></summary>

Yes – as long as *Settings → Language & Voice → Release mic when app is in background* is off (the default)
the app keeps listening through the glasses, and iOS shows the orange microphone dot at the top right. The app has to have been opened
once; if you swipe it away, it stops listening. When dictation, a call or another app needs the microphone, Balaur lets go
and takes it back afterwards; tap the status chip to pause the wake word for 15 minutes, an hour or until you reopen the app
(also as a Shortcuts action). Not yet tested on real hardware.
</details>

<details>
<summary><b>Do I need a Mac or an Apple developer account?</b></summary>

No. The app is built for free in the cloud and installed on Windows with Sideloadly and your regular Apple ID:
[guide](docs/IPHONE-OHNE-MAC.md).
</details>

<details>
<summary><b>Is there an Android version?</b></summary>

Not yet. Meta also offers the glasses SDK for Android – contributions are welcome.
</details>

## 🛠 For developers

```bash
cd channel && bun install && bun test      # 33 tests (end-to-end, Claude app bridge, helpers)
cd server && npm ci && npm run build       # Gateway
cd ios && xcodegen generate                # Xcode project (macOS only)
```

| Folder | Contents |
|---|---|
| `channel/` | Channel server (Bun): MCP channel, WebSocket for the app, dashboard, tools `reply`, `request_photo`, `phone_action`, `remember`, `forget`; `bridge.ts` = "glasses" tool for the Claude desktop app |
| `installer/` | Windows installer (Inno Setup), built via GitHub Actions |
| `server/` | Gateway (Node, optional): own server with API key and MCP client |
| `ios/` | iPhone app (SwiftUI, Meta DAT SDK 1.0.1); project via XcodeGen, cloud build via GitHub Actions |
| `docs/` | Guides, [bug list](docs/BUGFIXES.md), project page |

More: [ARCHITECTURE.md](ARCHITECTURE.md) · [CONTRIBUTING.md](CONTRIBUTING.md)

## 📄 License

MIT – see [LICENSE](LICENSE). Fork of [mrdulasolutions/visionclaude](https://github.com/mrdulasolutions/visionclaude),
original code © 2026 MR Dula Solutions. Use of the Meta Wearables Device Access Toolkit is subject to the
[Meta Wearables Developer Terms](https://wearables.developer.meta.com/terms).

<sub>Unofficial project – not affiliated with Meta Platforms, Ray-Ban/EssilorLuxottica or Anthropic.
Ray-Ban and Meta are trademarks of their owners, Claude is a trademark of Anthropic.</sub>
