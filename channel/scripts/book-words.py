#!/usr/bin/env python3
"""Lyra's ear: Whisper (faster-whisper, small.en on the processor) says which words it hears in a take, and when.

Started once by the channel (lib/book-ear.ts) and kept running, so the model loads once. Reads one JSON request per
line on stdin, {"id": 1, "wav": "/path/take.wav"}, and answers one per line on stdout,
{"id": 1, "words": [{"word": "Colton.", "start": 1.5, "end": 1.82}]}, or {"id": 1, "error": "..."}.
Prints {"ready": true} once the model is loaded. Install: python3 -m venv ~/whisper && ~/whisper/bin/pip install faster-whisper
"""
import json
import os
import subprocess
import sys

import numpy as np
from faster_whisper import WhisperModel

SAMPLE_RATE = 16000
MODEL = os.environ.get("BOOK_WHISPER_MODEL", "small.en")


def samples(path):
    # ffmpeg decodes; faster-whisper's own decoder fails on some installs (PyAV metadata error)
    raw = subprocess.run(
        ["ffmpeg", "-nostdin", "-v", "error", "-i", path, "-ac", "1", "-ar", str(SAMPLE_RATE), "-f", "f32le", "-"],
        check=True, capture_output=True,
    ).stdout
    return np.frombuffer(raw, np.float32)


def words(model, path):
    segments, _ = model.transcribe(
        samples(path), language="en", beam_size=5, word_timestamps=True,
        condition_on_previous_text=False, vad_filter=False,
    )
    return [
        {"word": w.word.strip(), "start": round(w.start, 3), "end": round(w.end, 3)}
        for s in segments for w in (s.words or [])
    ]


def main():
    model = WhisperModel(MODEL, device="cpu", compute_type="int8")
    print(json.dumps({"ready": True}), flush=True)
    for line in sys.stdin:
        try:
            req = json.loads(line)
        except ValueError:
            continue
        try:
            out = {"id": req["id"], "words": words(model, str(req["wav"]))}
        except Exception as e:  # one bad take must not stop the ear
            out = {"id": req.get("id"), "error": type(e).__name__}
        print(json.dumps(out), flush=True)


if __name__ == "__main__":
    main()
