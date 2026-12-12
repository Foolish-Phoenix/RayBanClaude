# Hydra: one assistant, three heads – design

Status: implemented · 2026-12-10 (untested on hardware)

## Intent

Rename the RayBan Claude app to **Hydra** and give it three "heads": three personalities, each with
its own voice and its own kind of work. Claude stays the brain; the heads are how it sounds and
behaves. The point is that an answer *feels* right for the task: a confident expert when you are
fixing a pipe, a calm voice for everyday questions, a playful one when you are making something.

| Head | Personality | Handles | Kokoro voice (speed) | iPhone voice fallback | Color |
|---|---|---|---|---|---|
| **Atlas** | Know-it-all: confident, precise, loves details, explains the why, cites the code or the spec | Specialty work: baking, electrical, plumbing, HVAC, cars, workplace safety, documents | `bm_george` (1.0) | male, lower pitch | gold |
| **Sage** | Calm and collected: short, steady, reassuring, no fuss | General questions and search, surroundings, translation, phone actions (timers, reminders, calls) | `af_heart` (0.95) | female, normal pitch | cyan |
| **Ziggy** | Whimsical: playful, curious, full of ideas, a little silly but still useful | Creating: stories, recipes, names, gift ideas, plans, brainstorming | `am_puck` (1.1) | higher pitch, slightly faster | magenta |

Names, personalities and voices are the defaults agreed in the conversation; voices are changeable
in the dashboard.

## Goals

- Wake word **"Hey Hydra"**: Claude picks the head that fits the question.
- Calling a head by name (**"Hey Atlas" / "Hey Sage" / "Hey Ziggy"**) forces that head; it stays the
  head for the follow-ups of that exchange (the listening window after an answer).
- Each answer is spoken in its head's **Kokoro** voice (local, free) and shown in the app with the
  head's name and color.
- Works in every route: PC via Claude Code (channel), and "No PC" (direct Claude API). In direct mode
  and whenever the server sends no audio, the iPhone voice varies pitch/rate/voice per head.
- App and dashboard are called **Hydra**.

## Non-goals

- Separate Claude conversations per head (rejected approach 3).
- Gateway mode (`server/`) gets no heads for now: it keeps answering in one voice (Sage's).
- ElevenLabs per-head voices: ElevenLabs keeps working as a single voice; per-head is Kokoro only.
  (Easy to add later with the same per-head table.)
- Renaming the GitHub repo, the bundle ID, the `raybanclaude://` pairing scheme, the MCP server name
  `raybanclaude`, or the data folder on the PC.

## Anti-goals (a failure even if it works)

- The wrong head *on purpose* feeling broken: if you said "Hey Sage", Sage must answer, always.
- Personality getting in the way of the answer: Ziggy may be playful, but a safety warning (gas,
  mains electricity) is said plainly; Atlas never pads a short answer to show off.
- Losing the Sideloadly update path (a second app icon instead of an update).
- Longer replies: answers are still read aloud, still 1–3 short sentences by default.

## Constraints

- Bundle ID, URL scheme and keychain items stay, so the update installs over the current app and
  pairing survives.
- Speech recognition is on-device; head names must be easy to recognize and distinct from each other
  ("Hydra" may be heard as "hi dra"/"haidra" → add those variants, as done for "Claude").
- Channel MCP SDK stays on `~1.32`; reply tool changes are additive (new optional `head` field).
- TypeScript rules of the repo (no magic numbers, no loops/switch, regexes in `lib/patterns.ts`).
- Kokoro is reached through the OpenAI-compatible backend built today; Kokoro-FastAPI accepts a
  `speed` field in `/v1/audio/speech`.

## Approaches considered

1. **Claude decides and tags each answer** *(chosen)*. The app sends the question plus the head the
   user named, if any. Claude knows the three personalities, answers in one, and tags the reply with
   its head. The server voices it with that head's Kokoro voice. Understands meaning ("name my
   sourdough starter" → Ziggy), relies on Claude following instructions.
2. App picks the head from keywords before asking: instant and predictable, but fragile on mixed
   questions ("make a pipe-shaped cake").
3. One Claude conversation per head on the server: strict separation, but heads lose shared context
   and it is much more complex.

## The design

### Head definitions
- One table per side, kept in sync by tests on the server side:
  - Server `channel/lib/heads.ts`: id, name, personality prompt, routing guidance, default Kokoro
    voice and speed.
  - App `Models/Head.swift`: id, name, color, wake-word phrases, iPhone voice settings,
    personality prompt (for direct mode).
- Ids are `atlas`, `sage`, `ziggy`. Unknown or missing head → `sage`.

### Picking the head
- App: the wake-word matcher returns *which* phrase matched. "Hey Hydra" → no forced head;
  "Hey Atlas/Sage/Ziggy" → forced head. The microphone button and the glasses double-tap behave like
  "Hey Hydra".
- The forced head stays for follow-ups in the same exchange (auto-listen window); a new "Hey …" resets it.
- Channel: the app's message gets an optional `head`; the server adds `[Head: Sage – requested by
  the user]` to what Claude receives. The server instructions describe the heads and require Claude
  to call `reply` with `head` set, honoring a requested head.
- Direct mode: the same personality block goes into the system prompt; Claude starts its answer with
  a tag (`[atlas]`) that the app strips and uses.
- Modes stay. The 11 specialist modes remain selectable and still add their expert prompt; a
  specialist mode tells Claude to lean Atlas. A new **Baking** mode is added.

### Voices
- Server: `generateTTS(text, head)` picks the head's voice and speed for the OpenAI-compatible
  backend. ElevenLabs and iPhone backends ignore the head (single voice).
- Dashboard *Voice output → Local TTS*: one row per head (voice, speed) plus a **Test** button that
  speaks a sample line in that voice in the browser.
- `.env`: `HEAD_ATLAS_VOICE`, `HEAD_ATLAS_SPEED`, … (defaults from the table).
- App fallback (no server audio): `AVSpeechUtterance` voice/pitch/rate from the head.

### What you see
- Assistant bubbles show the head's name and color; the status chip shows who is speaking.
- Settings: a "Heads" section listing the three heads and their wake words (read-only for now).

### Rename
- App display name, UI text, Info.plist permission texts, dashboard title and texts, Shortcuts
  phrases: "RayBan Claude" → "Hydra". References to Claude as the engine ("Claude Code", "Claude
  subscription", "Claude API key") stay accurate.
- Wake words: "Hey Hydra" (+ variants) and the three head names. "Hey Claude"/"Claudi" are removed.

## Left to the builder

- Exact personality prompt wording (short; tested against a handful of sample questions per head).
- Color values within the existing HUD palette.
- Wake-word mishearing variants for Hydra/Atlas/Sage/Ziggy (collect from on-device tests).
- Whether the Test button streams or downloads the sample.

## How we'll know it works

- `bun test`: heads table, reply with `head` → right voice/speed in the Kokoro request, requested
  head reaches Claude, unknown head falls back to Sage.
- iOS build green; on the phone: "Hey Hydra, how long do I proof bread dough?" → Atlas;
  "Hey Hydra, what's the weather like?" → Sage; "Hey Hydra, make up a bedtime story" → Ziggy;
  "Hey Ziggy, how do I reset a breaker?" → Ziggy (forced) with the safety point said plainly.
