# Balaur Code Mode – design

Date: 2026-12-13 · Status: draft, waiting for the user's approval

## Why
The user wants to build small programs by talking to Balaur ("Hey Balaur, new code project"), have Claude Code do the work on the photoserver, and then see and run the results on the iPhone. A project should be easy to pick up later, so each one keeps a running summary. The files should also be reachable from a PC.

## Goals
- Start a project by voice or from the app. A new project always asks for a name first.
- Claude works in a real folder on the server, with its normal tools (edit, run, test).
- Each project has a `SUMMARY.md` that Claude keeps up to date while it works: what the project is, how to run it, its current state, the last change and the next steps. "Open <name>" resumes from that summary.
- A copy of each project is saved on the phone **by default**. "Keep it on the server only" turns the copy off for that project.
- A new **Code** tab in the app lists the projects, shows the summary and the files, and runs what an iPhone can run:
  - web projects (HTML/CSS/JS) in a web view;
  - Python through Pyodide (downloaded once, then offline).
- Files can be reached from a PC.

## Non-goals (v1)
- Editing code by hand in the app. Changes go through Claude by voice or text.
- Running anything except web pages and Python on the phone. Other languages are view-only.
- Creating or syncing projects while the server is offline. The phone copy can still be viewed and run offline.
- Sending phone edits back to the server (the sync is one-way: server → phone).
- Git hosting or publishing projects.

## Anti-goals
- Claude reading code aloud. Spoken replies stay short: "Done – it's in the Code tab."
- Phone storage filling up with build junk (`node_modules`, `.git`, virtual environments).
- Code in a project reaching the app's own data or the token. The web view gets no native bridge.

## Approaches
- **A. Server folder plus a phone copy (picked by the user).** Claude Code works in `~/Balaur Projects/<name>/` on the server. After each change, the app pulls the changed files. The Code tab shows and runs the phone copy.
- **B. Phone-only projects.** Claude reads and writes each file over the connection. Rejected: every edit is a round trip, Claude loses its normal tools (running tests, searching), and larger projects get slow and fragile.

## Design

### Server (channel)
- **Project root:** `~/Balaur Projects/` (the home folder on Windows too), overridable with `CODE_DIR` in `.env`.
  - Each project is a folder named after the project.
  - Names are allowlisted: letters, digits, space, `-` and `_`, 1–40 characters, and no leading dot.
- **Per-project files:**
  - `SUMMARY.md` (written by Claude).
  - `.balaur.json` (written by the channel): `{ "phoneCopy": true, "created": "…", "updated": "…" }`.
- **New MCP tool `code_project`** with these actions:
  - `create {name}`: makes the folder, a starter `SUMMARY.md` and `.balaur.json`, sets it as the current project, sends `code_sync` so the project appears in the app right away, and returns its absolute path. It fails if the name is taken.
  - The current project is kept in memory only; after a restart Claude opens it again from the summary.
  - `open {name}`: sets the current project and returns its path and `SUMMARY.md`.
  - `list`: names, the first line of each summary, and last update times.
  - `sync {name?, phone_copy?}`: called after Claude finishes a change. It updates `updated`, optionally sets `phoneCopy`, and sends the app a `code_sync` message.
- **Instructions:** a short block in the instructions plus a "Code mode" section in `handbook.md`. It covers:
  - asking for a name when a project is new;
  - working only inside the project folder;
  - updating `SUMMARY.md` after every change;
  - calling `sync`;
  - one short spoken reply.
- **Heads:** no fourth head. Claude picks Bella when dreaming up or building a new project, Atlas when fixing, debugging or explaining code, and Sage for quick status checks ("what's in my projects?"). A forced head ("Hey Atlas …") still wins. Chosen by the user on 2026-12-13.
- **Routing:** code requests always go to the main session. "code", "project", "app", "script" and "program" join `MAIN_SESSION_TOPIC`. Messages from the Code tab start with `[Code` and join `MAIN_SESSION_MESSAGE`.
- **Manifest:** `code_sync` carries `{ project, phoneCopy, summary, files: [{ path, size, sha256 }] }`.
  - Skipped: `.git`, `node_modules`, `__pycache__`, `.venv`, dotfiles other than `.balaur.json`, and symlinks.
  - Limits: 2 MB per file, 500 files and 25 MB per project. Over a limit, the manifest marks the project "too big for the phone" and lists no files.
- **File download:** `GET /code/<project>/<path>`, token-protected like the rest of the app API.
  - The path is resolved with `realpath` and must stay inside that project.
  - It is refused when `phoneCopy` is false.
- **App requests:** the app sends `{type:"code_list"}` and gets `{type:"code_projects", …}` back, a manifest per project. This catches up on everything the phone missed while away.

### iPhone app
- **Storage:** `Documents/Balaur Projects/<name>/`.
  - `UIFileSharingEnabled` and `LSSupportsOpeningDocumentsInPlace` make the Documents folder show in the Files app ("On My iPhone → Balaur"). Glasses photos and recordings show there too.
- **`CodeStore` (new service):**
  - On `code_sync` / `code_projects`, it compares each manifest with the local copy by sha256, downloads the changed files, deletes files that the server no longer lists, and writes the summary.
  - Projects with `phoneCopy: false` are listed with a "Server only" badge and no files.
  - Downloads happen on Wi‑Fi or Tailscale, the same as photos.
- **Code tab (fifth tab, between Memory and Settings):**
  - **List:** name, the first line of the summary, "updated 5 min ago", and a badge (On phone / Server only / Too big for the phone).
  - **"New project":** asks for a name, then sends "[Code] New project: <name>". It is disabled while the server is offline.
  - **Project screen:** the summary on top (rendered Markdown), a file tree, and a read-only file viewer (monospace with line numbers; images shown as images).
    - "Run" for web projects.
    - "Run" for Python files.
    - "Ask Claude…", which sends "[Code: <name>] <text>".
    - Share (the folder as a zip, through the iOS share sheet).
- **Running web projects:**
  - When the project has `index.html`, a full-screen `WKWebView` loads it with `loadFileURL(_:allowingReadAccessTo:)` scoped to the project folder.
  - There is no script message handler and no app bridge.
  - Pages may reach the internet, as they would in Safari.
- **Running Python:**
  - A bundled runner page (HTML plus JS) loads Pyodide in a `WKWebView` and runs the chosen `.py` file with the project files mounted.
  - stdout and stderr go to an on-screen console.
  - `input()` shows a prompt.
  - Pyodide is downloaded from its official CDN the first time and cached in Application Support, after a "Download Python (about 10 MB)?" confirmation. After that, it runs offline.

### PC access
- The phone copy is in the Files app, so a cable (Finder or iTunes on Windows), AirDrop or the share sheet can move it.
- The server folder is a normal folder on the photoserver. Reaching it from a Windows PC needs a Samba share. Setting that up is a documented optional step in `docs/` (a short `smb.conf` block, home network and Tailscale only). It is not done automatically, because it changes the server.

## Left to the builder
- Rendering Markdown and laying out the file tree (built-in `AttributedString(markdown:)` is fine).
- The exact Pyodide version (pin it) and the runner page's look.
- How to zip for sharing.
- Wording of the starter `SUMMARY.md` template and of the handbook section.
- Tests: channel unit tests for name validation, manifest building (skips and limits), path containment, and the `code_project` actions; an e2e test for `create` → `sync` → download. The Swift code is checked by the CI build.

## My calls (please check)
1. The server folder is `~/Balaur Projects/`, not inside the repo.
2. Creating a project needs the server. Offline, the Code tab is view-and-run only.
3. Sync is one-way: server → phone.
4. Web pages that run in the Code tab may use the internet.
5. The PC share (Samba) is a documented manual step, not automatic.
6. Code requests always go to the main session, never the quick Haiku session.
