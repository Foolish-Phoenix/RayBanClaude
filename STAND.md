# Status: RayBan Claude (handover 2026-10-24)

## What it is
Turns Philip's Ray-Ban Meta (Gen 2) or the iPhone into Claude's eyes and ears – "like Meta AI, but with Claude". The iPhone app (wake word "Hey Claude"/"Claudi") talks over Wi-Fi or Tailscale to Claude Code (Claude subscription) on the Windows PC; without a PC, as a fallback, directly via the Claude API. A copy of `mrdulasolutions/visionclaude`, renamed to RayBan Claude and tailored to Ray-Ban Meta Gen 2.

## Goal
- The glasses should feel like Meta AI, but with Claude.
- Camera only on request – no continuous filming; a photo only when the question needs one.
- The glasses take priority for camera, microphone and speakers; the iPhone only steps in.

## Current state
On `main` (version **2.1.0**, 24.10.; v2.0.0 from 19.10. is the latest published release):
- **iOS app** (SwiftUI, Meta DAT SDK 1.0.1, English UI): hands-free wake word even with the iPhone locked, camera only on request, glasses take priority over iPhone/other headsets, phone actions (timer, alarm, reminders, photos, location; call/message/navigation always with confirmation), memory, 11 expert modes, QR pairing, direct mode with API key only as a fallback. Builds in GitHub Actions; `.ipa` without a Mac via Sideloadly (`docs/IPHONE-OHNE-MAC.md`).
- **On the go via the Claude subscription:** the app reaches the PC via Tailscale over mobile data too.
- **Channel server** (`channel/`, Bun, MCP channel for Claude Code) with dashboard at `http://localhost:18790` (local only), conversation history and memory copy on the PC, bridge to the Claude desktop app (tool "glasses").
- **Gateway server** (`server/`, Node/TS) for operation without confirmations; by default only read-only MCP tools.
- **Windows installer** `RayBanClaude-Setup.exe` (Inno Setup, release with checksum): installs Bun + Claude Code, firewall only for home Wi-Fi and Tailscale, link with the Claude app; plus `setup.cmd`/`start.cmd`.
- **Project page** (GitHub Pages, `docs/index.html`, strict CSP) and dashboard in Jarvis look; 39 bugs fixed in `docs/BUGFIXES.md`.

New in 2.1.0 (from the branches of 20.10., merged into `main` on 24.10.):
- **iPhone app in Jarvis look** (from `claude/zealous-pascal-dfcf80`): HUD colors (midnight blue, cyan, gold) centrally in `HUDStyle.swift`, reactor rings around the microphone button (still with "Reduce Motion"). Visuals only, controls unchanged.
- **Glasses gestures** (from `claude/reverent-moore-d93bfa`, Meta's experimental module `MWDATInputs`): double-tap on the touchpad = Claude listens right away, Capture button short press = photo + "What do you see?", Back = cancel. With gestures the glasses session stays open, the camera is added per photo and turns off again 15 s later. Switch *Settings → Ray-Ban Meta → Gestures (experimental)*, **off by default** – then as before: session only for the photo.
- Both branches merged (conflict in `SettingsView.swift` resolved), iOS build green without warnings, simulator smoke test green.

## Done recently
- 2026-12-11: **Balaur 3.1 (build 25), committed locally, NOT pushed yet – waiting for the user's go.** App: green design from the preview canvas (HUD palette recolored, radius 14), four tabs (Live/Gallery/Memory/Settings), head picker (Auto/Atlas/Sage/Bella, `chosenHead`), mic badge. Gallery: caption/labels/OCR index (`index.json`, Apple Vision via `PhotoAnalyzer`), search bar + voice search (locked → "unlock first", background → offers a notification that opens `raybanclaude://gallery?q=`), Pin & Compare, "send to server". Local commands without the PC (`LocalIntent`: time, date, battery, timers, photo for later). Watch & alert (photo every 10 s, max 60), live translator (recognizer/voice alternate), morning briefing (`BriefingCollector`: calendar, reminders, timers, battery), one-tap answer buttons (`ReplyActionRunner`), guide card, small-text crop, chime, battery guard (≤15 % → tap to talk). Glasses off → wake word off so AirPods audio is left alone. Server: voice notes (`lib/notes.ts`), Home Assistant + Alexa lists (`lib/homeassistant.ts`, `HA_URL`/`HA_TOKEN`), reply extras, photo saving, editable head names/personalities, `update.sh` answers the dev-channels prompt. Swift is uncompiled (no Mac here) – the first CI run after the push is the compile check.
- 2026-12-11: **Renamed Hecate → Balaur** (build 24): the many-headed dragon of Romanian folklore. Wake words "Hey Balaur" (also said "Bay Lore"; mishearings like "bal or", "balor", "valor"), short forms "Hey Bal" and "Hey Lore" – all let Claude pick the head; "Hey Atlas/Sage/Bella" unchanged. Download link now `Balaur-latest.ipa` (old `Hecate-*` files are removed from the `altstore` release); the AltStore identifier stays `…hecate` so AltStore sees the same app. History entries below keep the old names.
- 2026-12-11: **Build 23** (branch `claude/affectionate-mendel-kv55w9`): voice in two parts – the channel voices the first sentence(s) (`lib/speech.ts`, ≥ 40 chars) and sends the rest as a `type: audio` message while it plays; only for apps that send `audio_chunks: true` (older apps get the whole audio as before). Glasses photos: 0.3 s instead of 1.5 s exposure wait, dark shots retried after 0.7 s. Gesture menu (Settings → Ray-Ban Meta, with gestures on): double tap and capture button each pick listen / describe / translate into a chosen language / read text aloud / photo to the gallery only (`GestureAction`). Gallery of every glasses photo (`GalleryStore`, Documents/Glasses Photos; photo icon in the top bar: share, save to Photos, delete). The 👓 photo diagnostics are now a switch (off by default). `update.sh` adds an `@reboot` entry that starts the tmux session after a restart, and keeps a stopped pane open (`remain-on-exit`) so its error stays visible. All untested on hardware.
- 2026-12-11: **First hardware test of glasses photos** (builds 18–22): photos failed until **developer mode was turned on in the Meta AI app** – without it the glasses end the device session within 0.7 s (registration still works). Now a glasses photo arrives (~2.3 s camera start + 1.5 s exposure wait). Build 22 shows a diagnostic `👓` line per photo in the transcript (`RayBanManager.lastCaptureReport` + timed trace) – remove once photos are reliable. Also: thinking off on the server, "Hector" as a Hecate mishearing, "what am I looking at" attaches a photo right away, `Hecate-latest.ipa` fixed download link.
- 2026-12-11: **Faster answers:** `start.sh`/`start.ps1` start Claude Code with `--model sonnet --effort low` and thinking off (`no-thinking.json`; back on with `RAYBANCLAUDE_THINKING=on`) (override with `RAYBANCLAUDE_MODEL` / `RAYBANCLAUDE_EFFORT`); Claude's thinking was the slow part. A long resumed conversation slows every answer too – `./start.sh --neu` (and `update.sh` restarts) start fresh.
- 2026-12-11: **Remote updates:** AltStore source feed (job `altstore` in `ios-build.yml` + `.github/scripts/altstore_source.py`; every build of this repo uploads `Hecate-<version>-<build>.ipa` and `source.json` to the prerelease `altstore`; off with repo variable `ALTSTORE_FEED=off`) and `update.sh` for the Linux server (cron every 5 min, fast-forward only, restarts the tmux session `raybanclaude` with `./start.sh --neu` only when `channel/` changed). The project's "no update function" rule is about the app itself – neither adds one.
- 2026-12-11: **Stop an answer early** (build 17, branch `claude/affectionate-mendel-kv55w9`): while an answer plays the app listens for "stop"/"be quiet"/"that's enough" (ignored if the answer itself contains the phrase – its own voice) or the wake word ("Hey Hecate, …" interrupts and asks the new question); a single tap on the glasses (media pause/play command via `RemoteStopControl`) stops it too. Settings → voice: "Say stop …" (needs the wake word) and "Tap the glasses …", both on. Untested on hardware – especially whether Ray-Ban Meta passes the tap on during a voice connection, and whether the app hears its own voice through the glasses.
- 2026-12-10: **Hecate 3.0.0** (build 14, branch `claude/affectionate-mendel-kv55w9`): app renamed to Hecate; three heads – Atlas (know-it-all, gold), Sage (calm, default, cyan), Bella (whimsical, magenta). Claude picks the head per answer (`reply` tool `head` field; direct mode via a `[atlas]` tag); "Hey Atlas/Sage/Bella" forces a head for the exchange, "Hey Hecate" lets Claude pick. Per-head Kokoro voice/speed in the dashboard with a Test button; iPhone voice varies pitch/rate/gender per head; Baking mode; head name and color in the transcript and status chip. Spec `docs/superpowers/specs/2026-12-10-hydra-heads-design.md`, plan `docs/superpowers/plans/2026-12-10-hydra-heads.md`. Renamed from "Hydra" to Hecate (Greek three-faced goddess of crossroads) on 2026-12-11, build 16, and the whimsical head from Ziggy to Bella (Kokoro voice af_bella, 1.05); wake word accepts split mishearings such as "heck a tee". iOS build green (Xcode 26.6, 0 warnings); macos-15 cannot build the app (Xcode 26.3 is too old for the DAT SDK).
- 2026-12-10: Wake word shares the microphone (branch `claude/affectionate-mendel-kv55w9`, build 13): gives the mic up on interruptions (dictation, calls, Siri, other apps) and takes it back with backoff instead of re-grabbing it after 0.3 s; "Pause wake word" (15 min / 1 h / until reopened) on the status chip, in Settings and as Shortcuts actions; "Release mic when app is in background" (the old "keep listening when locked" switch, shown inverted); handles media-services resets. Channel: optional local OpenAI-compatible TTS (e.g. Kokoro) next to iPhone voice and ElevenLabs, selectable in the dashboard. Untested on hardware.
- 2026-10-24: Version 2.1.0 on `main`: iPhone app in Jarvis look + glasses gestures (off by default); handover from the local chats (18.–20.10.) incorporated.
- 2026-10-24: Cloud start hook (Philip's skills in cloud sessions).
- 2026-10-20: Gestures (double-tap, Capture button) and iPhone app in Jarvis look built on separate branches, builds green.
- 2026-10-19: Release v2.0.0. Project page + dashboard in Jarvis look; installer fix; "like Meta AI" (camera on request, pocket mode); glasses take priority; link with the Claude app; on the go via the subscription (Tailscale) + memory; wake word, phone actions, direct mode; security check.
- 2026-10-18: Import as RayBan Claude, security holes fixed, Windows support, Meta DAT 1.0.1, German.

## Open / next steps
- **Hecate on the device:** check that the on-device recognizer hears "Hey Atlas/Sage/Bella/Hecate" (add mishearing variants in `WakeWord.swift` if not), tune the Kokoro voices and speeds per head in the dashboard, and check that Claude picks sensible heads.
- **None of this has been tested on real hardware (glasses + iPhone)** – the most important open point; background listening is also untested.
- Test gestures on real glasses (Settings → Ray-Ban Meta → Gestures): Does the Capture button arrive while the camera is running? Do the glasses additionally take a photo of their own? Does the open session block Meta AI? Then decide whether they should be on by default.
- Publish release v2.1.0 on GitHub (not possible from the cloud session – `gh` has no login there); the workflows then attach Setup.exe and .ipa themselves.
- Add new screenshots in Jarvis look to the README (`docs/images/app-*.png`, 600 px wide) and the project page (embedded, 520 px): they are available as the artifact `ios-screenshots` in the workflow "iOS screenshots"; the download from the cloud failed because of the network allowlist (`*.blob.core.windows.net`).
- Delete the old branches `claude/reverent-moore-d93bfa` and `claude/zealous-pascal-dfcf80` (after Philip's OK).
- Issue #1 (VibeWorks): update dependencies, among others `@anthropic-ai/sdk` 0.135 → 1.3 (major).
- Idea: token protection on foreign Wi-Fi networks – mutual verification without a plain-text token (on Wi-Fi the app only sends the token to the stored home address).
- Known limits: memory leak in the Meta DAT SDK on Gen 2 (~4 MB/min, Meta issue #324) → restart the app in long sessions; Wi-Fi connection HTTP only (with token); prompt injection via camera images cannot be fully avoided.
- Not possible / not yet: tap and hold on the temple (Meta does not release the gesture), live translation, music, reading out notifications; Android app missing.
- The installer is not signed with a paid certificate (SmartScreen warning).

## Important info
- Tests/build: `cd channel && bun test` · `cd server && npm run build` · iOS via `ios-build.yml` (XcodeGen from `ios/project.yml`).
- Other workflows: `server-tests.yml`, `windows-installer.yml`, `ios-screenshots.yml`, `vibeworks-check.yml`.
- Start: `start.cmd` (Claude Code with `--dangerously-load-development-channels`, NOT with `--dangerously-skip-permissions`).
- Port channel/dashboard: 18790. Data on the PC: `%USERPROFILE%\.claude\channels\raybanclaude` (history 30 days, `.env`).
- Keep the MCP SDK in the channel on `~1.32` (newer ones may negotiate protocol 2026-07-28 → no channel).
- TypeScript rules from the plugin *typescript-patterns-enforcer*; regexes in `channel/lib/patterns.ts`.
- Secrets only in `.env` / `ios/Secrets.xcconfig` (both ignored).
- Sideloadly: sign in with the Apple ID (= email address); a team ID is not needed.

## Philip's requirements
- Repo **public** (github.com/MoinMornhart/RayBanClaude), MIT license.
- **No update function** planned.
- Everything in English (replies, comments, app interface, docs).

This file is kept up to date while working: after every larger step adjust "Current state" and "Open".
