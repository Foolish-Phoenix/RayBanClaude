# Photo editing on the server – short design

## Intent
"Hey Balaur, take a photo, crop it to the sign and make it sharper" → the glasses' photo is edited on the photoserver with
Real-ESRGAN (sharpen/upscale) and ImageMagick (everything else), used together for the best result, and the edited photo
lands in the Gallery as "Made by Balaur".

## Goals / non-goals
- Goal: everyday edits by voice – enhance, crop, rotate, brightness/contrast, sharpen, black and white, blur an area
  (faces, plates), a box or a text label, resize – in one request, with no approval prompt.
- Non-goals: generative edits ("make it a watercolour", "add snow"); editing photos that are not Balaur's.
- Anti-goal: a voice request that can read or write any file on the server (an approved raw `magick` command could).

## Approaches
- **A. A Balaur tool `photo_edit` with a fixed list of steps (chosen, Claude's pick; the user can still say B).** The channel
  checks every step and runs the two programs itself with argument lists (no shell). Safe to pre-approve, testable.
  Limited to the listed steps.
- B. Pre-approve `magick` and `realesrgan-ncnn-vulkan` as shell commands. Most flexible, least code, but the approval
  covers every file on the server and ImageMagick has had bugs with crafted files.
- C. Composio's image tools – needed only for generative edits; costs per image and the photo leaves the server.

## Design (A)
1. **Tool `photo_edit`** (main session only, like request_photo; pre-approved in `start.sh`/`start.ps1`):
   `{ photo?: path, steps: Step[] }` → returns the path of the edited JPEG, which Claude attaches to its reply (`files`),
   so the app saves it to the Gallery ("Made by Balaur", existing behaviour).
   - `photo`: must be inside the inbox (glasses/phone photos) or the edits folder (to edit an edit); default = latest photo.
   - Steps, in order, all values range-checked:
     `enhance` (Real-ESRGAN ×4), `crop {x, y, w, h}` (fractions 0–1 of the image), `rotate {90|180|270}`,
     `brightness {−50…50}`, `contrast {−50…50}`, `sharpen {0…5}`, `grayscale`, `blur_area {x, y, w, h}`,
     `box {x, y, w, h, color}`, `label {text ≤ 60 chars, position: top|bottom}`, `resize {max_px 256…4096}`.
     Colours from a small named list (red, yellow, green, blue, white, black). At most 10 steps.
   - "In tandem" (decided 15 Dec with the user): crops run first, then Real-ESRGAN on the cropped pixels (no shrinking
     before enhancing), then the other ImageMagick steps. Without `enhance` every step runs in one `magick` call (< 1 s)
     and the tool returns the path at once.
   - **Enhance runs in the background:** the tool returns right away; Claude replies "On it – I'll let you know"; when
     the job ends the channel sends the photo itself as a reply with a chime (caption "Edited photo"), or "Sorry – editing
     the photo did not work.".
   - Output: `STATE_DIR/edits/<timestamp>-<random>.jpg`; old edits removed after the history period (30 days).
   - Real-ESRGAN binary from `REALESRGAN_BIN` in `.env` (default `~/realesrgan/realesrgan-ncnn-vulkan`, model
     `realesrgan-x4plus`). Missing or failing → `enhance` falls back to ImageMagick (resize + unsharp) and the tool result
     says so, so Claude can tell the user. Time limit per program run; errors to the client without internal details.
2. **Handbook section PHOTO EDITING**: when to use which step, crop/blur coordinates as fractions read off the photo,
   "One moment…" first for enhance, then "Done – it's in your Gallery." with the file attached.
3. **Routing:** "edit/crop/enhance/sharpen/brighten … photo" goes to the main session (`MAIN_SESSION_TOPIC`), and such a
   request takes a photo when none is attached ("take a photo and …" already does).
4. **Setup doc** (`docs/PHOTO-EDIT.md`): `sudo apt install -y imagemagick mesa-vulkan-drivers vulkan-tools`,
   `vulkaninfo --summary` shows the Intel GPU, download the realesrgan-ncnn-vulkan Ubuntu zip from the Real-ESRGAN
   GitHub releases into `~/realesrgan`, test once on a sample photo.

## Left to the builder (settled)
- Operators: `-crop`, `-rotate`, `-brightness-contrast`, `-sharpen 0xA`, `-colorspace Gray`, `-region … -blur`,
  `-draw rectangle`, `-annotate`, `-resize NxN>`; pixel positions computed in TypeScript from `identify`.
- Timeouts: 60 s per ImageMagick run, 10 min per Real-ESRGAN run.
- The Vulkan device needs the user in the `render` and `video` groups (then a reboot).

## Measured
- Real-ESRGAN on the UHD 630: a 220×220 sample took 12 s, so a full glasses photo takes minutes – hence the background
  job and crop-first.
