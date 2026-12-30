"""Balaur – how fast OmniVoice reads on this machine (server-setup.sh runs it once; it also downloads the model)."""
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from server import pick_device  # noqa: E402

import torch  # noqa: E402
from omnivoice import OmniVoice  # noqa: E402

LINE = "Colton undressed and laid down on Agatha's couch, trying to ignore the bickering out in the hot tub."

device = pick_device()
dtype = torch.float16 if device != "cpu" else torch.float32
print(f"Loading OmniVoice on {device} (the first time downloads about 3 GB)…", flush=True)
model = OmniVoice.from_pretrained("k2-fsa/OmniVoice", device_map=device, dtype=dtype)
# Lyra reads from a ~9 s voice clip, which makes each piece slower: time it the same way, with a made-up voice as the clip
REF = "It was a quiet evening on the porch, and the lights across the lake came on one by one."
ref = model.generate(text=REF)[0]
prompt = model.create_voice_clone_prompt(ref_audio=(torch.from_numpy(ref).unsqueeze(0), model.sampling_rate), ref_text=REF)
start = time.time()
audio = model.generate(text=LINE, voice_clone_prompt=prompt)[0]
work = time.time() - start
speech = len(audio) / model.sampling_rate
factor = work / speech
print(f"{speech:.1f} s of speech took {work:.1f} s on {device}: {factor:.1f} s of work per second of speech.")
print(f"A 30-minute chapter would take about {30 * factor / 60:.1f} hours." if factor > 1
      else "Faster than she speaks – a chapter is ready long before it is listened to.")
