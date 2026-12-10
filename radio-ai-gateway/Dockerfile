# Radio AI gateway container. Needs the USB sound card + serial/hidraw device passed through.
FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
      libportaudio2 libsndfile1 alsa-utils espeak-ng multimon-ng \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt requirements-piper.txt pyproject.toml README.md ./
# Piper TTS (GPL-3.0+) goes into its own virtualenv and is called as the separate `piper`
# program; the MIT gateway code never imports it.
RUN python -m venv /opt/piper && /opt/piper/bin/pip install --no-cache-dir -r requirements-piper.txt
ENV PIPER_BIN=/opt/piper/bin/piper PIPER_PYTHON=/opt/piper/bin/python
COPY radio_ai_gateway ./radio_ai_gateway
RUN pip install --no-cache-dir -r requirements.txt && pip install --no-cache-dir --no-deps -e .
COPY profiles ./profiles
COPY hardware ./hardware
COPY tools ./tools
COPY config.example.yaml config.sim.yaml ./
# Models are mounted at /app/models (run tools/download_models.sh once on the host), or baked in:
#   docker build --build-arg BAKE_MODELS=1 .
ARG BAKE_MODELS=0
RUN if [ "$BAKE_MODELS" = "1" ]; then tools/download_models.sh; fi
ENV PYTHONUNBUFFERED=1
ENTRYPOINT ["radio-ai-gateway"]
CMD ["run", "-c", "/app/config/config.yaml"]
