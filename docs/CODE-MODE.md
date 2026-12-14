# Code mode

Build small programs by talking to Balaur. Claude Code writes them on the server, keeps a summary, and copies them to your iPhone, where the **Code** tab shows the files and runs them.

## Using it

- **Start a project:** say "Hey Balaur, new code project". Claude asks for a name. You can also tap **+** in the Code tab (this needs the server).
- **Build:** describe what you want ("a tip calculator with big buttons"). Claude works in the project folder on the server.
- **Summary:** after every change, Claude updates `SUMMARY.md` in the project: what it is, how to run it, where it stands, the last change and the next steps.
- **Carry on later:** say "open the tip calc project". Claude picks up from the summary.
- **Keep it off the phone:** say "keep it on the server only". The phone copy is removed and the project stays in the list as "Server only". Say "copy it to my phone" to bring it back.
- **Heads:** Bella builds new things, Atlas fixes and explains code, and Sage gives quick status ("what's in my projects?").

## The Code tab

- The project list shows a badge on each project:
  - **On phone**
  - **Server only**
  - **Too big for the phone** (over 500 files or 25 MB)
  - **Not on the server** (deleted there; your phone copy is kept)
- A project shows its summary, its files (read-only, with line numbers) and **Run**:
  - **Web projects** (`index.html`) run as a page.
  - **Python files** run with Pyodide. It downloads once (about 14 MB, asked first), then works offline. `input()` shows a text field.
- **Ask Claude…** sends a request about that project. **Share** sends the project as a zip.

Other languages can be viewed but not run on the iPhone.

## Conversations

Every project has its own conversation with Claude (Code tab → a project → **Conversation**), laid out like Claude's own apps. Claude talks there instead of answering out loud every time, with five kinds of messages:

| Kind | What it is | Read aloud by default |
|---|---|---|
| Plan | What Claude is about to do, before it starts | no |
| Progress | Steps along the way (folded into "Working… N steps") | no |
| Done | What changed, when the work is finished – also written to the project's `CHANGELOG.md` | **yes** |
| Needs you | A question or decision; Claude waits for your answer | **yes** |
| Problem | Something failed, and why | no |

- **Settings → Code** has a switch per kind. Everything is always shown in the conversation; the switches only decide what is read aloud.
- **Needs you by voice:** the question comes with a chime. Just answer out loud – "yes", "no", one of the offered options, "the second one", or, when there are no options, anything you say. If the answer is unclear Balaur asks "Sorry – which one?" once. The question waits two minutes for a spoken answer; after that, tap an answer in the conversation. The Code tab shows a gold dot while a question waits.
- **Typing or speaking in a conversation:** the text field and the mic at the bottom send straight to that project.
- **Live screen:** "Code: <name> – working…" shows while Claude works on a project (its newest message is a Plan or Progress from the last ten minutes); tap it to open the Code tab.
- **Condensing:** ⋯ → **Condense conversation** (or say "condense the conversation"; Claude also offers it once a conversation passes 300 messages). Claude writes a summary – what was built, decisions, open issues, key files – that replaces the older part; the last 20 messages and every unanswered question stay. The older part is kept in a zipped archive on the server and opens from the summary card with **Show full history** (a copy is then kept on the phone).
- **On the phone:** every conversation is copied to the iPhone (`Balaur Projects/.conversations`), so you can read where you left off even without the server.
- **On the server:** `~/.claude/channels/raybanclaude/code-threads/<project>/` holds `thread.jsonl` and the `archive-*.jsonl.gz` files.

## Where the files are

- **Server:** `~/Balaur Projects/<name>/`. You can change this with `CODE_DIR=/path` in `~/.claude/channels/raybanclaude/.env`. If you do, Claude asks for approval for each file edit there, because the pre-approval in `start.sh` covers `~/Balaur Projects` only.
- **iPhone:** Files app → On My iPhone → Balaur → Balaur Projects. The glasses photos and recordings show there too.

Skipped when copying to the phone: `.git`, `node_modules`, `__pycache__`, `.venv`, dotfiles, symlinks, and files over 2 MB.

## Reaching the projects from a Windows PC (optional)

Balaur does not change the server's sharing settings for you. To open the project folder from Windows, share it with Samba once, yourself:

```bash
sudo apt install samba
sudo smbpasswd -a "$USER"          # pick a password for the share
sudo tee -a /etc/samba/smb.conf > /dev/null <<EOF

[Balaur Projects]
   path = $HOME/Balaur Projects
   valid users = $USER
   read only = no
   hosts allow = 127. 192.168. 100.
   hosts deny = ALL
EOF
sudo systemctl restart smbd
```

`hosts allow` lets in only this machine, the home network (`192.168.`) and Tailscale (`100.`). On Windows, open `\\photoserver\Balaur Projects` in Explorer, or use the server's address, and sign in with your server user name and the password you set above.

From the iPhone you can also use a cable (Finder on a Mac, iTunes/Apple Devices on Windows → File Sharing → Balaur), AirDrop, or the Share button in the Code tab.
