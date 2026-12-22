# Audiobooks

The **Balaur Books** app (its own iPhone app since build 47 of the glasses app, which no longer has a Books tab – see the end of this page) plays your PDF, EPUB and MOBI books (also Kindle AZW/AZW3 without DRM) as audiobooks, read by the server's Kokoro voice. No Claude is needed to listen:
Claude reads each new book **once** to find where the chapters start and which pages to leave out, then code cuts the text
(Claude never rewrites the author's words) and Kokoro voices it chapter by chapter.

Runs on the **Linux server** only. On Windows or a Mac the app says "Audiobooks need the Linux server".

## Adding books

- **From the iPhone:** tap **+** in Balaur Books, or open a book anywhere (Files, Mail, Safari) → Share → **Balaur Books**. The app sends it to the
  server; without a connection it waits in the app's upload queue and goes up later.
- **From the PC:** save books in the books folder (`E:\Balaur Books`), then tap **Check for new books** in Balaur Books. The server copies new books (by name) and remembers every book it took by its
  fingerprint (sha256), so a renamed copy or the same book uploaded from the phone is not processed twice. The PC has to
  be on for the check; it is only read, never written.

A book shows up in the library as soon as its first chapter can play (Balaur says "<title> is ready"). The rest is voiced
in the background; Balaur's own answers always come first (book rendering waits while an answer is being voiced). If
Kokoro stops, the chapters done so far stay playable and the book shows "Stopped at chapter N – Retry".

What is read: title and author, dedication, epigraphs, every chapter, appendices (each its own chapter),
acknowledgements, author's note. What is skipped: copyright page, table of contents, index, bibliography, footnotes and
endnotes (and their markers), tables, figure captions, page numbers and running headers.

How long it takes: Claude's pass takes a few minutes per book; Kokoro voices about as fast as the Intel GPU allows –
a 300-page novel can take hours. Chapter 1 is ready long before that.

## Server setup (once)

```bash
sudo apt install poppler-utils smbclient ffmpeg
sudo apt install calibre     # only for EPUB and MOBI books (ebook-convert, ebook-meta)
```

EPUB and MOBI books are turned into plain text by Calibre, so they need no page clean-up; their built-in cover is used.
A Kindle book with DRM cannot be read and stops with "This e-book could not be read". Without Calibre an e-book stops
with "E-books need Calibre on the server" – install it and tap Retry.

Kokoro must be set up as the server voice (dashboard → Voice → local voice server). Books are read by **Lyra**, a narrator of
their own – a soft, close female voice (`af_nicole` at 0.95) that none of the heads uses. Change her voice and speed in the
dashboard (Voice → Lyra, with a Test button) or with `BOOK_VOICE` / `BOOK_SPEED` (Kokoro blends work, e.g.
`af_sky+af_nicole`); a change applies to chapters voiced after it. The player shows "Read by Lyra".

### Lyra with OmniVoice on the PC (her voice since 2026-12-17)

The user chose OmniVoice (k2-fsa, non-autoregressive) over Chatterbox in a side-by-side of the same lines: clearer, with
natural pauses, and no noise tails. Its code is Apache-2.0, its model weights CC BY-NC – personal listening only.
It runs next to Chatterbox on the PC's graphics card, in Docker on E:, on port 4124 (`omnivoice/` in this repository: a small
server that takes the same requests as Chatterbox).

**Setup (once, on the PC, PowerShell as administrator – Docker Desktop must already be set up, see below):**
```
iwr https://raw.githubusercontent.com/Foolish-Phoenix/RayBanClaude/claude/affectionate-mendel-kv55w9/omnivoice-setup.ps1 -OutFile $env:TEMP\omnivoice-setup.ps1
powershell -ExecutionPolicy Bypass -File $env:TEMP\omnivoice-setup.ps1
```
It downloads the three files to `E:\Balaur\omnivoice`, builds and starts the container (restarts with Docker), opens port
4124 to the server only and waits until the model has loaded (first start downloads a few GB into `E:\Balaur\omnivoice\data`).

**Nothing to change on the server:** the channel looks for OmniVoice on BOOK_TTS_URL's PC, port 4124, at start and every
10 minutes. Once it answers, the channel puts Lyra's clip in (`lyra-ov`: the first two recordings of her Chatterbox clip with
their words, `LYRA_OMNI_CLIP` in `lib/narrator-clip.ts`). Lyra moves to OmniVoice only when the channel starts, so no
chapter changes voice partway: seen at start (OmniVoice on this server is given up to 10 minutes to load), the channel
writes `books/.omnivoice-seen` and from then on reads only with OmniVoice – when the PC is off, a book waits for it instead
of going back to Chatterbox; seen later, it writes `restart-wanted` and `update.sh` restarts the session once the app has
been quiet for two minutes. Requests in `book-redo.json` with `"engine": "omnivoice"` wait for that start and are then
applied once (Trailer Park Elves from tab 18 and all of From Blood and Ash are queued this way).
- `BOOK_OMNIVOICE=off` in `.env` → Chatterbox again (for trying Chatterbox settings); delete `books/.omnivoice-seen` too
  if OmniVoice should only take over when it is next seen.
- `BOOK_OMNIVOICE_URL` → another address; `BOOK_OMNIVOICE_SPEED` (0.5–2) → a faster or slower Lyra;
  `BOOK_OMNIVOICE_GUIDANCE` (1–4, default 1.5 – the user's pick; OmniVoice's own is 2) → how strictly she follows the text.
- With OmniVoice a paragraph is read in one go where it fits (up to 450 characters) and quotes stay in their sentences.
- Whisper, the clean-up and retakes work as with Chatterbox. OmniVoice has no expression sliders, so the quote levels
  are not used (the heteronym respellings still are); her clip sets the tone.
- Both models fit on one card only if it has enough memory (the setup script shows it); if not, stop Chatterbox in Docker
  Desktop.

**Without the PC – OmniVoice on the Balaur server:** `omnivoice/server-setup.sh` installs it into `~/omnivoice` (no sudo;
PyTorch for Intel GPUs when the server has Intel graphics, else for the processor), measures how fast Lyra reads there and
restarts the channel. The channel then starts OmniVoice beside itself on 127.0.0.1:4124 (restarted if it stops; log in
`books/omnivoice.log`, voices in `books/.omnivoice-voices`) and prefers it over the PC. On a processor it is slow: on a
4-core cloud machine about 7 s of work per second of speech (a 30-minute chapter in about 3½ hours), so books are ready
later, but nothing needs the PC. Over SSH:
```
bash ~/raybanclaude/omnivoice/server-setup.sh
```
or ask Balaur to run `nohup bash ~/raybanclaude/omnivoice/server-setup.sh > ~/omnivoice-setup.log 2>&1 &` (it takes a
while and restarts Balaur at the end). To undo: `rm -rf ~/omnivoice` and restart the channel.

**A retrained Lyra (relaxed narration):** OmniVoice says every small word fully; the fork
[Foolish-Phoenix/omni-voice-natural](https://github.com/Foolish-Phoenix/omni-voice-natural) trains a LoRA on relaxed
LibriTTS-R readers on the PC (`setup-training.ps1`, see its `balaur/README.md`). Once the user has picked a checkpoint and
merged it (`setup-training.ps1 -Stage merge -Checkpoint N -Name lyra-relaxed`), `omnivoice-setup.ps1 -Model lyra-relaxed`
copies it to `E:\Balaur\omnivoice\data\models` and starts OmniVoice with it; every speech answer then says
`X-Balaur-OmniVoice: denoise,model=lyra-relaxed`. Add `BOOK_OMNIVOICE_MODEL=lyra-relaxed` to the server's `.env`: from then
on the channel keeps only takes from that model (an answer from another model counts as the PC being off – books wait
and retry every 10 min). Chapters read before are re-voiced with a `book-redo.json` request. Back to the original:
delete `E:\Balaur\omnivoice\.env`, run `omnivoice-setup.ps1` again and remove `BOOK_OMNIVOICE_MODEL`.

### Characters in their own voices (the cast, with OmniVoice)

**Off by default (2026-12-21):** jumping between readers broke the flow, so Lyra reads every character; each quote
still gets its pace and every name its sounds. `BOOK_CAST=on` in `.env` brings the cast back.

Lyra narrates; each character with 3 or more lines in the book speaks in a voice of their own from the **voice bank**
(30 real readers, omni-voice-natural `setup-training.ps1 -Stage voicebank`, in `E:\Balaur\lyra-training\voicebank`).
`omnivoice-setup.ps1` copies the bank into OmniVoice (`bank-m07` …) each time it runs; without a bank everyone is read
by Lyra.

- **Who says what, and how fast:** Claude's chapter pass names each quote's speaker and its pace (−2 slow … +2 rushed;
  speed 0.85 … 1.15, quotes only) and describes each character (gender, age, manner). The whole book is labelled before
  its first chapter is voiced; labels from before speakers existed are asked again.
- **Casting:** Claude picks a bank voice per character from the bank's descriptions and the user's notes
  (`voicebank.json` → `notes`; a note with "skip" keeps a voice out). Code checks every pick: the voice exists, its gender
  matches, no voice twice in a book. Characters with fewer lines, an unknown gender, or more characters than voices of
  their gender stay with Lyra.
- **The cast file:** `books/<id>/cast.json` – `{"characters": {"Matthew": {"gender": "m", "age": "elderly", "manner": …,
  "lines": 40, "voice": "m07"}}}`. A voice once given never changes. To change one, edit `voice` (a bank id) and
  re-voice the book with a `book-redo.json` request.
- **Sound:** a character's piece has rumble below 80 Hz filtered out and short fades at both ends (the readers recorded
  at home; their mic pops and cut edges clicked in the test).
- If the PC's OmniVoice has no `/voicebank` yet (an older `server.py`), books wait as if the PC were off – run
  `omnivoice-setup.ps1` again.
- **Even spacing between words:** OmniVoice sometimes leaves a long gap after a word. Every pause in a take is found in
  the sound itself (10 ms steps) – Whisper stretches a word over the pause after it, so its word times rarely show
  where a pause is – and cut down in its middle to what the text allows at the word boundary nearest it: 0.1 s inside
  a phrase, her own pause (up to 0.7 s) at a natural break between word strings, 0.35 s after a comma, semicolon, colon
  or dash, 0.7 s between sentences in a piece. Words that run together stay together, and voice is never cut.
- **Natural breaks:** before a chapter is voiced with OmniVoice, Claude (the book model) marks where a reader pauses
  without punctuation – between clauses, before a long prepositional phrase – as word pairs per paragraph ("couch
  trying"); code keeps only pairs that stand in their paragraph with nothing but a space between and saves them in
  `chapters/NNN.breaks.json` (asked once; Claude unreachable → no breaks, asked again next time). They are marked in
  the text Whisper checks ("couch| trying"), never in what the voice reads.
- **Another reader for a book:** a redo request with `"readBy": "<character>"` has the book read, from that tab on,
  in the voice the cast gave that character (`cast.json`; "Colton" also finds "Colton Reed") – narration and every
  quote. No voice for them in the cast → Lyra reads as before. The app then shows "Read by Colton's voice".
- **Voice samples:** a request with `"sample": {"title", "from", "text"}` and `"readBy"` makes a one-chapter book of
  the text (up to 20,000 characters), borrows the cast of the book `from` names and has it read by that character's
  voice – through the same clean-up as any chapter. It waits while that book or its cast is missing.
- **Names said the same way throughout:** once the cast is set, Claude gives each character's name its sounds as CMU
  dictionary phonemes (`books/<id>/names.json`, e.g. `{"Agatha": "AE1 G AH0 TH AH0"}`; names that are ordinary words are
  left out). Code checks them, never changes a saved one, and sends the name to OmniVoice as `[AE1 G AH0 TH AH0]`
  (a possessive gets its ending, `[… Z]`); Whisper still checks the take against the plain name. To fix a name, edit
  its sounds and re-voice the chapters with a `book-redo.json` request (`toTab` limits it to some tabs).

### Lyra with Chatterbox on the PC (expressive, needs an NVIDIA graphics card)

Chatterbox reads with far more feeling than Kokoro ("Whoa!" sounds like "Whoa!"). It runs on the Windows PC's graphics
card; the server only sends it the text, one chunk at a time, and keeps hosting the books for the app. Kokoro stays the
heads' voice. Without `BOOK_TTS_URL` books use Kokoro as before.

**Quick way:** steps 1 and 2 are done by `chatterbox-setup.ps1` in this repository – in PowerShell as administrator:
```
iwr https://raw.githubusercontent.com/Foolish-Phoenix/RayBanClaude/claude/affectionate-mendel-kv55w9/chatterbox-setup.ps1 -OutFile $env:TEMP\chatterbox-setup.ps1
powershell -ExecutionPolicy Bypass -File $env:TEMP\chatterbox-setup.ps1
```
Keep everything on E: – in Docker Desktop set Settings > Resources > Advanced > Disk image location to `E:\Docker` first (the script warns if Docker's disk is still on C:). It stops once after installing Docker Desktop (restart, open Docker Desktop, run it again) and ends by playing a test line.

1. On the PC: install Docker Desktop (WSL 2 backend; NVIDIA GPU support comes with a current NVIDIA driver). Then in
   PowerShell:
   ```
   git clone https://github.com/travisvn/chatterbox-tts-api
   cd chatterbox-tts-api
   copy .env.example .env
   docker compose -f docker/docker-compose.uv.gpu.yml up -d
   ```
   It listens on port 4123 and downloads the model on first start (a few GB). In `.env` there, `USE_MULTILINGUAL_MODEL=false`
   keeps the English model.
2. Let only the server in (PowerShell as administrator):
   ```
   New-NetFirewallRule -DisplayName "Chatterbox for Balaur" -Direction Inbound -Protocol TCP -LocalPort 4123 -RemoteAddress 192.168.1.190 -Action Allow
   ```
3. Give Lyra her voice – a 10–30 s sample of a real human reader works best. A clone of a Kokoro voice keeps
   Kokoro's robotic edge, and a heavily compressed source (64 kbps MP3) makes the inhales sound metallic. Lyra uses
   25 s of Alison Balsom's audio description of Shakespeare's Globe (VocalEyes, CC BY-SA 4.0, Wikimedia Commons),
   from 2:38, made on the PC inside the container (PowerShell):
   ```
   Invoke-WebRequest -UserAgent "BalaurVoiceSetup/1.0" -Uri "https://commons.wikimedia.org/wiki/Special:FilePath/Alison_Balsom,_audio_description_of_Shakespeare%27s_Globe_Theatre_Auditorium.ogg" -OutFile E:\Balaur\balsom.ogg
   docker cp E:\Balaur\balsom.ogg chatterbox-tts-api-uv-gpu:/tmp/balsom.ogg
   docker exec chatterbox-tts-api-uv-gpu /app/.venv/bin/python -c "import soundfile as sf; d,sr=sf.read('/tmp/balsom.ogg'); sf.write('/tmp/lyra.wav', d[int(158*sr):int(183*sr)], sr)"
   docker cp chatterbox-tts-api-uv-gpu:/tmp/lyra.wav E:\Balaur\lyra-alison.wav
   curl.exe -F "voice_file=@E:\Balaur\lyra-alison.wav" -F voice_name=lyra http://localhost:4123/voices
   ```
   To replace her later, `curl.exe -X DELETE http://localhost:4123/voices/lyra` first. A cloned real voice is for
   your own listening only. The older way – a sample made on the server from Kokoro:
   ```
   set -a; . ~/.claude/channels/raybanclaude/.env; set +a
   curl -s "$OPENAI_TTS_URL" -H 'Content-Type: application/json' -o /tmp/lyra.mp3 -d '{"model":"kokoro","voice":"af_nicole","speed":0.95,"response_format":"mp3","input":"Settle in, and get comfortable. Tonight we are going somewhere far away, to a little town at the edge of the woods, where the lights stay on late and nobody is quite who they seem. Whoa, you might say, that sounds like trouble. And you would be right. Let us begin."}'
   curl -s -F voice_file=@/tmp/lyra.mp3 -F voice_name=lyra http://192.168.1.85:4123/voices
   ```
   Any clear recording of a voice you like works the same way (MP3, WAV, FLAC, M4A or OGG, up to 10 MB).
4. Add to the server's `.env`, then restart the channel:
   ```
   BOOK_TTS_URL=http://192.168.1.85:4123/v1/audio/speech
   BOOK_TTS_VOICE=lyra
   # optional: BOOK_EXPRESSION=0.6 (0.25–2, livelier above 0.5) · BOOK_PACE=0.4 (0–1, lower is slower and more deliberate)
   ```
   Dashboard → Voice → Lyra → Test plays her Chatterbox voice.

**Lyra's voice clip (since 2026-12-17):** the channel builds Lyra's sample itself and puts it into Chatterbox's library
as `lyra-b` – no file to copy to the PC. It fetches three recordings of one studio narrator (Meta's Expresso set,
speaker ex02, 48 kHz; CC BY-NC 4.0, so for personal listening only) from Hugging Face's dataset service
(`datasets-server.huggingface.co`), checks their sha256, cuts them to 10 s with ffmpeg (7 s of book narration, then
two plain lines with ordinary inflection – Chatterbox hears a sample's first 6 s for the style and 10 s for the sound) and uploads the result
(`lib/narrator-clip.ts`). This happens at channel start, before any chapter is voiced; while the PC is off it is tried
again every 10 minutes, and until it works books keep `BOOK_TTS_VOICE`. `BOOK_NARRATOR_CLIP=off` in the `.env` keeps
`BOOK_TTS_VOICE`. The clip is never committed or published. Lyra reads at Chatterbox's usual temperature 0.8 – at 0.6
she sounded monotone.

**Expressive reading:** before a chapter is voiced, Claude (Haiku, on your subscription) rates each spoken line from
0 (flat, whispered) to 3 (shouting, shocked) and tells apart words spelled alike ("a tear" / "tear it", "I read" now /
yesterday, "lead" the metal / to lead). Chatterbox reads quiet lines calmer and loud lines livelier, narration stays
steady; the words are respelled for the voice only (Kokoro gets those too). The answers are kept per chapter
(`chapters/NNN.labels.json`); without them a chapter is read plainly.

**Lyra's ear (Whisper on the server, recommended with Chatterbox):** Chatterbox sometimes adds noises – whispers, breaths,
a "fart" – before, between and after the sentences it reads. With Whisper installed on the server, every take is
listened to: if words are missing or cut off it is read again; otherwise only Lyra's words are kept and everything
before the first word, between sentences and after the last word goes silent (pauses inside a sentence stay). It runs
on the server's processor (about 1 s per 3 s of speech, so a chapter takes about a third longer to voice) and needs
about 1 GB of memory. Install once on the server:

```bash
python3 -m venv ~/whisper && ~/whisper/bin/pip install faster-whisper
```

The model (small.en, about 500 MB) downloads on first use; until it is ready, takes are checked by sound alone. The
channel finds `~/whisper/bin/python` by itself (`BOOK_WHISPER_PYTHON` for another place, `BOOK_WHISPER=off` to turn it
off; `BOOK_WHISPER_MODEL` for another model). If Whisper fails 3 times it stays off until the channel restarts.

If the PC is off or asleep, a book stops with "Lyra's voice on the PC can't be reached" and carries on by itself within
10 minutes of the PC answering again (chapters already voiced stay). Chapters voiced before the switch keep the Kokoro
voice; a book in progress changes voice at its next chapter.

Add to `~/.claude/channels/raybanclaude/.env`:

```
BOOKS_SHARE=//192.168.1.85/Balaur Books
BOOKS_SMB_USER=<the Microsoft account email you sign in to Windows with>
BOOKS_SMB_PASSWORD=<its password – not the Windows PIN>
# optional:
# BOOK_VOICE=af_nicole
# BOOK_SPEED=0.95
# BOOK_TTS_URL=http://192.168.1.85:4123/v1/audio/speech   (Chatterbox on the PC, see above)
# BOOK_TTS_VOICE=lyra
# RAYBANCLAUDE_BOOK_MODEL=sonnet
```

Use the PC's IP address if its name does not resolve from the server (`ipconfig` on the PC shows it). The password lives
only in this file; the server hands it to `smbclient` through a temporary file (mode 600) that is deleted after each check.

Test the share from the server:

```bash
smbclient '//192.168.1.85/Balaur Books' -U '<email>' -c ls
```

### Sharing the folder on Windows

1. Right-click the books folder (not the whole drive) → Properties → Sharing → **Advanced Sharing**.
2. Tick **Share this folder**, name it `Balaur Books`.
3. **Permissions**: remove *Everyone*, add your own account with **Read** only.
4. OK, OK. The network should be set to *Private* so the PC answers on the home network.

## Scanned books

A PDF without a text layer (a scan) stops with "No text in this PDF – it needs OCR". Make it readable on the server first
and add the new file:

```bash
sudo apt install ocrmypdf
ocrmypdf in.pdf out.pdf
```

## Where things are

The cover is page 1 of the PDF only when page 1 is a full-page picture; otherwise the server fetches the book's cover from
Open Library (openlibrary.org) by the title and author Claude read from the title page – nothing else is sent.

`~/.claude/channels/raybanclaude/books/<id>/` holds `book.json` (title, chapters, position), `source.pdf`, `cover.jpg`,
`chapters/NNN.txt` and `audio/NNN.mp3`. Deleting a book in the app removes the folder; its fingerprint stays, so the
folder check does not bring it back. The app streams chapters by default and can download a book for offline listening.

## Balaur Books (the separate audiobook app)

Balaur Books is its own iPhone app (private repository `balaur-books`). It talks to this channel's book service but
never through the glasses app's connection:

- **Its own key:** the channel makes `~/.claude/channels/raybanclaude/.books-token` on start (`BALAUR_BOOKS_TOKEN`
  overrides). It opens only `/books/…` (covers, chapter audio, uploads) and the WebSocket `/books/ws`; every other
  route answers 403 and does not count as a failed guess.
- **Its own socket:** `/books/ws` takes `books_list`, `books_check`, `book_position`, `book_retry`, `book_delete` and
  `ping` only. Book news (`books`, `book_update`, voice problems) goes to both apps; replies, photos and phone
  actions never reach Balaur Books, and it does not count as the glasses app being connected.
- **Pairing:** dashboard card "Balaur Books", or on the headless server
  `cd ~/raybanclaude/channel && bun scripts/books-pair.ts` – a QR code in the terminal with
  `balaurbooks://pair?host=…&port=…&token=…&remote=<Tailscale>`.

Claude can also see the books: the tool `books_list` (read-only) answers "what books do I have?" in both sessions.
