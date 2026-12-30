# Balaur – OmniVoice for Lyra on the PC's NVIDIA card (omnivoice-setup.ps1 builds and starts it)
FROM python:3.12-slim
ENV PIP_NO_CACHE_DIR=1 PYTHONUNBUFFERED=1 HF_HOME=/data/hf
RUN apt-get update && apt-get install -y --no-install-recommends libsndfile1 && rm -rf /var/lib/apt/lists/*
# CUDA comes inside the torch wheels; the PC only needs a current NVIDIA driver
RUN pip install torch==2.8.0 torchaudio==2.8.0 --index-url https://download.pytorch.org/whl/cu128
RUN pip install omnivoice==0.2.1 fastapi uvicorn python-multipart soundfile
# Triton builds a small helper with a C compiler the first time a fused GPU kernel runs (the model's RMS norm);
# without one every speech request fails with "Failed to find C compiler". Its own layer, so the torch layers above stay cached.
RUN apt-get update && apt-get install -y --no-install-recommends gcc libc6-dev && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY server.py .
EXPOSE 4124
CMD ["uvicorn", "server:app", "--host", "0.0.0.0", "--port", "4124"]
