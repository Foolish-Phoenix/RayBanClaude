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

**Velvet on Qwen3-TTS (2026-12-23):** the user's new narrator is velvet, a voice designed with Qwen3-TTS (no real
person, Apache-2.0 model). On the PC, omni-voice-natural's `setup-training.ps1 -Stage qwen-server` runs her reader
(`balaur/qwen_server.py`, container `balaur-qwen`) on port 4124 in OmniVoice's place, with the same requests. Add
`BOOK_OMNIVOICE_MODEL=qwen-velvet` to the server's `.env` and restart the channel: takes are kept only from that
reader, and names go to it as written (a `qwen-` model gets no bracketed name sounds). Back to Lyra:
`docker stop balaur-qwen; docker start balaur-omnivoice` on the PC and remove the line.
