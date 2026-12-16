# Audiobooks

The **Books** tab plays your PDF, EPUB and MOBI books (also Kindle AZW/AZW3 without DRM) as audiobooks, read by the server's Kokoro voice. No Claude is needed to listen:
Claude reads each new book **once** to find where the chapters start and which pages to leave out, then code cuts the text
(Claude never rewrites the author's words) and Kokoro voices it chapter by chapter.

Runs on the **Linux server** only. On Windows or a Mac the tab says "Audiobooks need the Linux server".

## Adding books

- **From the iPhone:** tap **+** in the Books tab, or open a book anywhere (Files, Mail, Safari) → Share → **Open in Balaur**. The app sends it to the
  server; without a connection it waits in the app's upload queue and goes up later.
- **From the PC:** save books in the books folder (`E:\Balaur Books`), then tap **Check for new books** in the Books tab or
  say "Hey Balaur, check for new books". The server copies new books (by name) and remembers every book it took by its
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

Add to `~/.claude/channels/raybanclaude/.env`:

```
BOOKS_SHARE=//192.168.1.85/Balaur Books
BOOKS_SMB_USER=<the Microsoft account email you sign in to Windows with>
BOOKS_SMB_PASSWORD=<its password – not the Windows PIN>
# optional:
# BOOK_VOICE=af_nicole
# BOOK_SPEED=0.95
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
