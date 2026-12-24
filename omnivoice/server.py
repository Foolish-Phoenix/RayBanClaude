"""
Balaur – OmniVoice on the PC, the voice Lyra reads audiobooks with (docs/AUDIOBOOKS.md).

Answers the same requests the channel sends to Chatterbox, so the server needs no second dialect:
  GET  /voices            → {"voices": [{"name": ...}], "count": n}   (503 while the model loads)
  POST /voices            multipart: voice_name, voice_file (WAV), ref_text (what the clip says)
  POST /v1/audio/speech   JSON: {"input": text, "voice": name, "speed": 0.5–2, "guidance": 1–4, "denoise": bool} → WAV (24 kHz, 16-bit)
  GET  /health            → {"status": "ready" | "loading" | "failed"}
  GET  /voicebank         → {"voices": [{"id": "m07", "gender": "male", "describe": ..., "notes": ...}]}: the voice bank
                            (omni-voice-natural) for a book's cast; each is the voice "bank-<id>"

The model's weights are CC BY-NC (non-commercial): personal listening only.
"""
import io
import json
import logging
import os
import re
import tempfile
import threading

import glob

# Triton (it builds the model's fused RMS-norm kernel) links a helper against "libcuda.so". Under Docker Desktop on
# Windows the driver sits in /usr/lib/wsl, and the folder Triton finds holds only "libcuda.so.1", so the link fails
# ("gcc … -lcuda … returned non-zero exit status 1") and every speech request answers HTTP 500.
LIBCUDA_LINK_DIR = "/tmp/balaur-libcuda"


def point_triton_at_libcuda() -> None:
    if os.environ.get("TRITON_LIBCUDA_PATH"):
        return
    if os.path.exists("/usr/lib/wsl/lib/libcuda.so"):
        os.environ["TRITON_LIBCUDA_PATH"] = "/usr/lib/wsl/lib"
        return
    found = sorted(glob.glob("/usr/lib/wsl/lib/libcuda.so.1*") + glob.glob("/usr/lib/wsl/drivers/*/libcuda.so.1*")
                   + glob.glob("/usr/lib/x86_64-linux-gnu/libcuda.so.1*"))
    if not found:
        return
    os.makedirs(LIBCUDA_LINK_DIR, exist_ok=True)
    link = os.path.join(LIBCUDA_LINK_DIR, "libcuda.so")
    if not os.path.lexists(link):
        os.symlink(found[0], link)
    os.environ["TRITON_LIBCUDA_PATH"] = LIBCUDA_LINK_DIR


point_triton_at_libcuda()

import soundfile as sf  # noqa: E402 (after the libcuda setting, before Triton loads)
import torch  # noqa: E402
from fastapi import FastAPI, File, Form, UploadFile
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel

MODEL_ID = os.environ.get("OMNIVOICE_MODEL", "k2-fsa/OmniVoice")
# A retrained model is a folder under /data/models (omnivoice-setup.ps1 -Model); its name goes into every speech
# answer so the Balaur server only keeps takes from the model it asked for (BOOK_OMNIVOICE_MODEL)
MODELS_DIR = "/data/models/"
MODEL_NAME = os.path.basename(MODEL_ID.rstrip("/")) if MODEL_ID.startswith(MODELS_DIR) else "base"
VOICES_DIR = os.environ.get("OMNIVOICE_VOICES", "/data/voices")
# The voice bank's list (omnivoice-setup.ps1 copies it with the bank's voices, saved as bank-<id>.pt)
BANK_FILE = os.environ.get("OMNIVOICE_BANK", "/data/voicebank.json")
BANK_PREFIX = "bank-"
BANK_FIELDS = ("id", "gender", "describe", "notes")
BANK_ID = re.compile(r"^[mf]\d{2}$")   # "m07", "f12" – not "x7" or "../a"
MAX_BANK_TEXT = 200
MAX_INPUT_CHARS = 3000          # the most text one request takes (the channel sends ~300)
MAX_CLIP_BYTES = 10_000_000     # a 10 s clip at 48 kHz/24-bit is under 3 MB
MAX_REF_TEXT_CHARS = 600
MIN_SPEED, MAX_SPEED = 0.5, 2.0
MIN_GUIDANCE, MAX_GUIDANCE = 1.0, 4.0  # how strictly the text is followed (OmniVoice's default 2; lower reads looser)
# Voice names: lower-case letters, digits, dash and underscore – "lyra-ov" and "lyra_2" match, "Lyra", "../x" and "" do not
VOICE_NAME = re.compile(r"^[a-z0-9][a-z0-9_-]{0,39}$")

log = logging.getLogger("omnivoice")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")

state = {"model": None, "status": "loading"}
prompts: dict = {}              # voice name → VoiceClonePrompt, loaded once
gpu = threading.Lock()          # one generation at a time on the graphics card


def pick_device() -> str:
    """OMNIVOICE_DEVICE, else an NVIDIA card (the PC), an Intel GPU (the Balaur server), else the processor"""
    wanted = os.environ.get("OMNIVOICE_DEVICE", "").strip()
    if wanted in ("cpu", "cuda:0", "xpu"):
        return wanted
    if torch.cuda.is_available():
        return "cuda:0"
    xpu = getattr(torch, "xpu", None)
    return "xpu" if xpu is not None and xpu.is_available() else "cpu"


def load_model() -> None:
    try:
        from omnivoice import OmniVoice
        device = pick_device()
        dtype = torch.float16 if device != "cpu" else torch.float32
        state["model"] = OmniVoice.from_pretrained(MODEL_ID, device_map=device, dtype=dtype)
        state["status"] = "ready"
        log.info("OmniVoice ready on %s", device)
    except Exception:  # noqa: BLE001 – logged here, clients only see "failed"
        log.exception("OmniVoice failed to load")
        state["status"] = "failed"


def voice_path(name: str) -> str:
    return os.path.join(VOICES_DIR, f"{name}.pt")


def saved_voices() -> list:
    os.makedirs(VOICES_DIR, exist_ok=True)
    names = [f[:-3] for f in os.listdir(VOICES_DIR) if f.endswith(".pt")]
    return sorted(n for n in names if VOICE_NAME.match(n))


def bank_voices(bank_file: str = BANK_FILE, voices_dir: str = VOICES_DIR) -> list:
    """The bank's voices that are really installed (bank-<id>.pt beside Lyra's), with only what the cast needs"""
    try:
        with open(bank_file, encoding="utf-8") as fh:
            voices = json.load(fh).get("voices", [])
    except (OSError, ValueError, AttributeError):
        return []
    found = []
    for v in voices if isinstance(voices, list) else []:
        vid = v.get("id") if isinstance(v, dict) else None
        if not isinstance(vid, str) or not BANK_ID.match(vid):
            continue
        if not os.path.exists(os.path.join(voices_dir, f"{BANK_PREFIX}{vid}.pt")):
            continue
        found.append({k: str(v.get(k, ""))[:MAX_BANK_TEXT] for k in BANK_FIELDS})
    return found


def OmniVoiceGenerationConfig(**kwargs):
    from omnivoice.models.omnivoice import OmniVoiceGenerationConfig as Config
    return Config(**kwargs)


def prompt_for(name: str):
    if name not in prompts:
        from omnivoice.models.omnivoice import VoiceClonePrompt
        prompts[name] = VoiceClonePrompt.load(voice_path(name))
    return prompts[name]


def error(status: int, message: str) -> JSONResponse:
    return JSONResponse({"error": message}, status_code=status)


app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


@app.on_event("startup")
def start_loading() -> None:
    threading.Thread(target=load_model, daemon=True).start()


@app.get("/health")
def health():
    return {"status": state["status"]}


@app.get("/voices")
def voices():
    if state["status"] != "ready":
        return error(503, "The voice model is not ready yet")
    names = saved_voices()
    return {"voices": [{"name": n} for n in names], "count": len(names)}


@app.get("/voicebank")
def voicebank():
    return {"voices": bank_voices()}


@app.post("/voices")
async def add_voice(voice_name: str = Form(...), voice_file: UploadFile = File(...), ref_text: str = Form("")):
    if state["status"] != "ready":
        return error(503, "The voice model is not ready yet")
    if not VOICE_NAME.match(voice_name):
        return error(400, "Invalid voice name")
    text = ref_text.strip()
    if not text or len(text) > MAX_REF_TEXT_CHARS:
        return error(400, "ref_text must say what the clip says")
    data = await voice_file.read(MAX_CLIP_BYTES + 1)
    if not data or len(data) > MAX_CLIP_BYTES:
        return error(400, "The clip is empty or too large")
    with tempfile.NamedTemporaryFile(suffix=".wav") as clip:
        clip.write(data)
        clip.flush()
        try:
            with gpu:
                prompt = state["model"].create_voice_clone_prompt(ref_audio=clip.name, ref_text=text)
        except Exception:  # noqa: BLE001
            log.exception("Could not make a voice from the clip")
            return error(400, "Could not make a voice from this clip")
    os.makedirs(VOICES_DIR, exist_ok=True)
    prompt.save(voice_path(voice_name))
    prompts[voice_name] = prompt
    log.info("Voice %s saved", voice_name)
    return {"name": voice_name}


class Speech(BaseModel):
    input: str
    voice: str
    speed: float | None = None
    guidance: float | None = None
    denoise: bool | None = None  # the model's "cleaner speech" token; off reads less over-enunciated


@app.post("/v1/audio/speech")
def speech(req: Speech):
    if state["status"] != "ready":
        return error(503, "The voice model is not ready yet")
    text = req.input.strip()
    if not text or len(text) > MAX_INPUT_CHARS:
        return error(400, "input must be 1–3000 characters")
    if not VOICE_NAME.match(req.voice) or req.voice not in saved_voices():
        return error(404, "Unknown voice")
    speed = req.speed if req.speed is not None and MIN_SPEED <= req.speed <= MAX_SPEED else None
    guidance = req.guidance if req.guidance is not None and MIN_GUIDANCE <= req.guidance <= MAX_GUIDANCE else None
    settings = {**({"guidance_scale": guidance} if guidance is not None else {}),
                **({"denoise": req.denoise} if req.denoise is not None else {})}
    config = OmniVoiceGenerationConfig(**settings) if settings else None
    try:
        with gpu:
            audio = state["model"].generate(text=text, voice_clone_prompt=prompt_for(req.voice), speed=speed,
                                            generation_config=config)[0]
    except Exception:  # noqa: BLE001
        log.exception("Generation failed")
        return error(500, "Generation failed")
    out = io.BytesIO()
    sf.write(out, audio, state["model"].sampling_rate, format="WAV", subtype="PCM_16")
    # tells the Balaur server this version applies the denoise setting (an older one would read over-enunciated)
    # and which model read it
    return Response(out.getvalue(), media_type="audio/wav",
                    headers={"X-Balaur-OmniVoice": f"denoise,model={MODEL_NAME}"})
