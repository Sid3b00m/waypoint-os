#!/usr/bin/env bash
# Download the Piper TX voice and the faster-whisper model into ./models (one-time, needs internet).
set -euo pipefail
cd "$(dirname "$0")/.."
VOICE="${1:-en_US-lessac-medium}"
WHISPER="${2:-base.en}"
mkdir -p models/piper models/whisper
# Piper lives in its own virtualenv (PIPER_PYTHON); fall back to a python that has it.
PIPER_PY="${PIPER_PYTHON:-python}"
( cd models/piper && "$PIPER_PY" -m piper.download_voices "$VOICE" )
python - <<PY
from faster_whisper import WhisperModel
WhisperModel("$WHISPER", device="cpu", compute_type="int8", download_root="models/whisper")
print("whisper model ready: $WHISPER")
PY
