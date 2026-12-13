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
