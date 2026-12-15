# Audiobooks – design

## Intent
The user wants to listen to their own book PDFs the way they listen on Audible or Hoopla. Each book is one book, with chapters, a remembered place, −15 s / +15 s, and a play/pause button that turns into play while paused. Claude is involved only once per book: when the book is added, it makes sure the chapters are in the right place and the text reads well aloud, then saves one clean book file. After that, Kokoro reads the book and the app plays it. Claude takes no part in listening.

## Goals
- Add a book in either of two ways:
  - **Phone upload:** share a PDF to Balaur (Files app, Safari download, Mail attachment), and it uploads to the server.
  - **Books folder on the Windows PC:** on "check for new books" (said, or tapped in the tab), the server looks in a shared folder on the user's Windows PC. It takes only PDFs it has not processed before, recognised by a sha256 fingerprint, so a renamed or moved book is not new. It never changes or deletes anything in that folder. The Windows PC is on whenever the user asks for a check. If it cannot be reached, Balaur says so ("I can't reach the books folder on your PC – is it on?").
- **One Claude pass per book.** Claude:
  - finds and orders the chapters and names them;
  - removes what should not be read aloud: page numbers, running headers and footers, repeated title lines, footnote markers, the table of contents as a list, index pages;
  - joins words and paragraphs split across lines and pages.

  The result is one clean book file on the server. Claude does not rewrite, shorten or summarise the author's words.
- **Kokoro reads the book in the background,** chapter by chapter in order, right after the cleanup. Chapter 1 is playable within minutes, and the rest fill in.
- **The player** is its own Audiobooks tab:
  - a library with a cover, taken from the PDF's first page;
  - the chapter list;
  - −15 s, +15 s, and a play/pause button that swaps;
  - a sleep timer and playback speed;
  - lock-screen and Control Center controls;
  - playback through the glasses, AirPods or the speaker like any audio app.
- **The listening place is remembered** on the phone and on the server: per book, the chapter and the second.
- **Stream or download:** a book streams from the server (home Wi-Fi or Tailscale) by default. A Download button per book keeps it on the iPhone for listening without signal.

## Non-goals
- Claude never narrates and never answers questions about the book while it plays: listening does not use Claude.
- No EPUB or other formats in this version, PDF only.
- No DRM-protected PDFs: books the user owns or may use.
- No different voices for characters. One Kokoro voice per book, by default the user's choice in Settings.
- No sync with Audible or Hoopla.

## Anti-goals (a failure even if it works)
- Changing, shortening or "improving" the author's text.
- Tying up the main Balaur session while a book is processed, so the user cannot talk to Balaur.
- Slowing Balaur's spoken answers because Kokoro is busy with a book.
- Touching the user's Windows folder in any way other than reading it.
- Losing the listening place.

## Constraints
- Project rules apply: English everywhere; the TypeScript pattern rules (constants in `lib/constants.ts`, regexes in `lib/patterns.ts` with an example and a regex101 link, no loops or `switch`); input checked against allowlists; no secrets in code; no internal error details sent to the app.
- A whole book does not fit in one Claude pass. Claude works in sections and must keep chapter boundaries consistent across them.
- Claude runs on the user's Claude subscription, so a book costs subscription usage once.
- Kokoro is the server's local OpenAI-compatible TTS that Balaur already uses. Its speed on the photoserver is not measured, and a long book may take hours.
- The server is the Ubuntu photoserver. Claude Code runs there in tmux, with `main` (Sonnet) and `quick` (Haiku) windows.
- The iPhone app is SwiftUI with no unit-test target. It is compiled only in CI.

## Approaches

### The cleanup pass
- **A. A separate background Claude run per book (chosen).** Adding a book starts a headless Claude Code run on the server for that book only. It works through the extracted text section by section, writes the cleaned book, and exits. The main session stays free, and Balaur announces "<title> is ready" (chime) when chapter 1 can be played.
- B. The main Balaur session does it. This is simpler, but Balaur is busy for the whole book.
- C. No Claude, rules only. This is free and fast, but chapters come out wrong on many PDFs, which is exactly what the user wants Claude for.

### Audio storage
- **A. One audio file per chapter plus a book manifest (chosen).** Chapters become playable as they finish. A download takes the whole set, and the player shows one book with a chapter list.
- B. One audiobook file per book. It is ready only after the whole book is done, so the user could not start after chapter 1.

The user left these choices to me ("yes" to the plan above).

## Decided with the user
- Books come in from the phone (share sheet) or from a folder on the Windows PC, checked on request, with already-processed books remembered.
- Claude makes one pass at upload: chapters in the right place, formatting fixed for reading, saved as a single book file.
- The book is played like Audible or Hoopla: one book, remembered place, −15 s, +15 s, and a play/pause button that swaps.
- Stream by default, with a per-book download.
- The Windows PC is on when a check runs. The books folder is `E:\Balaur Books` on the user's Windows PC (created 2026-12-14), shared read-only as `Balaur Books`.
- **The wake word pauses while a book plays.** The book plays at full quality: the app releases the microphone and uses the music link (`.playback`, `.spokenAudio`) like the clear-voice answers. Controls are the AirPods or glasses (play/pause, a glasses tap), the lock screen and the tab. Pausing or stopping the book brings "Hey Balaur" back right away. While the book plays, Live shows "Wake word paused – book playing". The voice commands that control the book (decision 4 below) therefore work only while the book is paused or stopped, e.g. "Hey Balaur, resume my book".

## Decisions after the builder check (my calls)
1. **Claude returns structure, not text.** For each section, Claude returns chapter starts (title + the first words), the lines to leave out, and the kinds of noise to strip (e.g. "running header 'THE HOBBIT'", "page numbers"). Code applies them to the extracted text. This uses a fraction of the subscription and makes it impossible for Claude to change the author's words. Sonnet, as for the main session. Books are processed one at a time, and while a book's run is going the quick and main sessions are untouched (same subscription, so a very large book still uses usage once).
2. **What is read, like an Audible narration.** Read: title and author, dedication, epigraphs, every chapter, appendices (as their own chapters), and the acknowledgements and author's note. Left out: copyright page, table of contents, index, bibliography, footnote and endnote bodies (the markers too), table contents, figure captions. Footnote bodies are the one real loss; that's my call, as narrations usually skip them.
3. **Adding from the phone without a share extension.** The app declares PDF as a document type, so the share sheet offers "Open in Balaur". A share extension would need an App Group, which sideloading with a free Apple ID may not sign. An upload made while the server can't be reached waits on the phone and goes when it can.
4. **Voice commands without Claude.** "Play my book", "resume <title>", "next chapter" and "check for new books" (said while no book plays) are handled on the iPhone (LocalIntent). Only "check for new books" goes to the server, and it does not use Claude.
5. **Incremental and still playable on failure.** Cleanup and rendering go chapter by chapter, and chapter 1 plays as soon as it is ready. If a later step fails, the chapters done stay playable and the book shows "Stopped at chapter 6 – Retry"; Retry continues from there. A book shows in the library only once its first chapter plays.
6. **Linux server only.** On a Windows channel install the Audiobooks tab says "Audiobooks need the Linux server".

## Left to the builder
- How text is pulled from the PDF (e.g. `pdftotext -layout` from poppler) and how scanned PDFs are detected (little or no text per page). Text recognition (OCR, e.g. `ocrmypdf`/tesseract) is a fallback the setup documents.
- How the Windows share is reached: a read-only mount, or an `smbclient` copy on each check, with the credentials in the server's `.env`. Document the one-time setup.
- How the cleanup run's output is shaped, e.g. chapters as JSON `{title, text}` per section, merged and checked (no empty chapters, text length close to the source), and where book files live (`STATE_DIR/books/<id>/`).
- Audio format and file size (e.g. AAC/m4a at a speech bitrate), and how long text is split for Kokoro.
- The order of rendering, and pausing it while Balaur is speaking an answer.
- The app's playback layer (AVPlayer / AVQueuePlayer, the now-playing info centre, remote commands) and how saved places are synced (a WebSocket message, like the other syncs).
- A book that fails cleanup or rendering shows as such in the library, with a retry. Nothing is half-listed as ready.
