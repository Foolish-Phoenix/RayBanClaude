# Photo editing on the server

"Hey Balaur, brighten that", "crop to the sign", "blur the faces", "enhance the label" – Claude edits the last
glasses or iPhone photo on the server and the result lands in the app's Gallery ("Made by Balaur").

- **Quick edits** (crop, rotate, brightness, contrast, sharpen, grayscale, blur an area, draw a box, add a label,
  resize) use ImageMagick and take under a second.
- **Enhance** uses Real-ESRGAN (4× larger and sharper). It takes minutes on a small GPU, so it runs in the
  background: Balaur says "On it", you carry on, and the photo arrives with a chime. Ask for one part
  ("enhance the sign") and Claude crops first, which is much faster.

Only photos Balaur took or edited can be edited. Edits are kept 30 days in the state folder (`edits/`).

## Setup (Ubuntu)

Run each command on its own:

```bash
sudo apt install -y imagemagick
sudo apt install -y mesa-vulkan-drivers vulkan-tools
sudo usermod -aG render,video $USER
sudo reboot
```

After the reboot, `vulkaninfo --summary` should list your GPU (e.g. "Intel(R) UHD Graphics 630"), not only
`llvmpipe`.

Real-ESRGAN (ncnn/Vulkan build, models included):

```bash
mkdir -p ~/realesrgan && cd ~/realesrgan
wget https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-ubuntu.zip
unzip realesrgan-ncnn-vulkan-20220424-ubuntu.zip
chmod +x realesrgan-ncnn-vulkan
```

Test it:

```bash
./realesrgan-ncnn-vulkan -i input.jpg -o out.png -n realesrgan-x4plus -s 4 -g 0
```

## Settings (`.env` in the state folder, optional)

| Variable | Default | Meaning |
|---|---|---|
| `REALESRGAN_BIN` | `~/realesrgan/realesrgan-ncnn-vulkan` | Real-ESRGAN program; its `models` folder must sit next to it |
| `MAGICK_BIN` | found by itself | ImageMagick 7 `magick` program, if it is not on the PATH |

ImageMagick 6 (Ubuntu's apt package: `convert` and `identify`) and ImageMagick 7 (`magick`) both work; the channel
picks whichever is installed. Without Real-ESRGAN, enhance falls back to ImageMagick (resize + unsharp) – softer,
but it works.
