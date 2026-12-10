"""Speech-to-text (faster-whisper) and text-to-speech (Piper, espeak fallback).

Piper (GPL-3.0+) is never imported here: it runs as a separate program (the `piper` command
from the piper-tts package, installed in its own virtualenv in the Docker image) and hands back
a WAV file. espeak-ng is used the same way. This keeps the gateway's own code MIT.
"""
from __future__ import annotations

import json
import logging
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

import numpy as np

from .audio_io import read_wav, resample

log = logging.getLogger(__name__)

# Whisper likes to "hear" these in noise / squelch tails
HALLUCINATIONS = {"", "you", "thank you", "thanks for watching", "thank you for watching", "bye",
                  "okay", "so", "uh", "um", "hmm", "the end", "subtitles by the amara.org community"}


class STT:
    def __init__(self, cfg: dict):
        self.cfg = cfg
        self.engine = cfg["engine"]
        self.model = None
        if self.engine == "faster-whisper":
            from faster_whisper import WhisperModel
            kw = dict(device=cfg["device"], compute_type=cfg["compute_type"], download_root=cfg.get("model_dir"))
            try:  # offline first (field use, no internet), then download
                self.model = WhisperModel(cfg["model"], local_files_only=True, **kw)
            except Exception:
                self.model = WhisperModel(cfg["model"], **kw)
        elif self.engine != "mock":
            raise ValueError(f"unknown stt.engine {self.engine}")

    def transcribe(self, audio16k: np.ndarray) -> str:
        if self.engine == "mock":
            return self.cfg.get("mock_text", "")
        segs, info = self.model.transcribe(
            audio16k, language=self.cfg.get("language", "en"), beam_size=int(self.cfg.get("beam_size", 1)),
            vad_filter=True, initial_prompt=self.cfg.get("initial_prompt") or None,
            condition_on_previous_text=False)
        keep = []
        for s in segs:
            if s.no_speech_prob > 0.6 and s.avg_logprob < -1.0:
                continue
            keep.append(s.text.strip())
        text = " ".join(keep).strip()
        if text.lower().strip(" .!?,") in HALLUCINATIONS:
            return ""
        return text


def find_piper(cfg: dict) -> str | None:
    """The piper command: tts.piper_bin, $PIPER_BIN, or `piper` on PATH."""
    for cand in (cfg.get("piper_bin"), os.environ.get("PIPER_BIN")):
        if cand and Path(cand).exists():
            return str(cand)
    return shutil.which("piper")


def voice_sample_rate(voice: Path, default: int = 22050) -> int:
    """Sample rate from the voice's .onnx.json config (Piper writes WAVs at this rate)."""
    for cfg_path in (Path(str(voice) + ".json"), voice.with_suffix(".json")):
        try:
            return int(json.loads(cfg_path.read_text())["audio"]["sample_rate"])
        except (OSError, KeyError, ValueError, TypeError):
            continue
    return default


class TTS:
    def __init__(self, cfg: dict):
        self.cfg = cfg
        self.engine = cfg["engine"]
        self.voice = None
        if self.engine == "piper":
            path = Path(cfg["voice"])
            piper = find_piper(cfg)
            problem = None
            if not path.exists():
                problem = f"Piper voice not found: {path} (see README: download a voice)"
            elif not piper:
                problem = "piper command not found (install piper-tts, or set tts.piper_bin / PIPER_BIN)"
            if problem:
                espeak = shutil.which("espeak-ng") or shutil.which("espeak")
                if not espeak or cfg.get("fallback") == "none":
                    if not path.exists():
                        raise FileNotFoundError(problem)
                    raise RuntimeError(problem)
                log.warning("%s; falling back to espeak-ng", problem)
                self.engine = "espeak"
            else:
                self.bin = piper
                self.voice = str(path)
                self.rate = voice_sample_rate(path)
                self.length_scale = float(cfg.get("length_scale", 1.0))
        if self.engine == "espeak":
            self.bin = shutil.which("espeak-ng") or shutil.which("espeak")
            if not self.bin:
                raise RuntimeError("espeak-ng not installed")
            self.rate = 22050
        elif self.engine != "piper":
            raise ValueError(f"unknown tts.engine {self.engine}")

    def _piper(self, text: str, wav: str) -> None:
        # One utterance per call: newlines would make piper split it, so flatten them.
        line = " ".join(text.split())
        subprocess.run([self.bin, "-m", self.voice, "-f", wav, "--length-scale", str(self.length_scale)],
                       input=line + "\n", text=True, check=True, capture_output=True,
                       timeout=float(self.cfg.get("timeout_s", 120)))

    def synth(self, text: str, out_rate: int) -> np.ndarray:
        if not text.strip():
            return np.zeros(0, dtype=np.float32)
        with tempfile.NamedTemporaryFile(suffix=".wav") as f:
            if self.engine == "piper":
                self._piper(text, f.name)
            else:
                subprocess.run([self.bin, "-w", f.name, "-s", "160", text], check=True, capture_output=True)
            x, r = read_wav(f.name)
        return resample(x, r, out_rate)
