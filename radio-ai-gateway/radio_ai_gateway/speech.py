"""Speech-to-text (faster-whisper) and text-to-speech (Piper, espeak fallback)."""
from __future__ import annotations

import logging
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


class TTS:
    def __init__(self, cfg: dict):
        self.cfg = cfg
        self.engine = cfg["engine"]
        self.voice = None
        if self.engine == "piper":
            from piper import PiperVoice
            path = Path(cfg["voice"])
            if not path.exists():
                raise FileNotFoundError(f"Piper voice not found: {path} (see README: download a voice)")
            self.voice = PiperVoice.load(str(path))
            self.rate = self.voice.config.sample_rate
            try:
                from piper import SynthesisConfig
                self.syn = SynthesisConfig(length_scale=float(cfg.get("length_scale", 1.0)))
            except ImportError:
                self.syn = None
        elif self.engine == "espeak":
            self.bin = shutil.which("espeak-ng") or shutil.which("espeak")
            if not self.bin:
                raise RuntimeError("espeak-ng not installed")
            self.rate = 22050
        else:
            raise ValueError(f"unknown tts.engine {self.engine}")

    def synth(self, text: str, out_rate: int) -> np.ndarray:
        if not text.strip():
            return np.zeros(0, dtype=np.float32)
        if self.engine == "piper":
            parts = []
            for chunk in self.voice.synthesize(text, syn_config=self.syn):
                parts.append(chunk.audio_float_array.astype(np.float32))
            x = np.concatenate(parts) if parts else np.zeros(0, dtype=np.float32)
            return resample(x, self.rate, out_rate)
        with tempfile.NamedTemporaryFile(suffix=".wav") as f:
            subprocess.run([self.bin, "-w", f.name, "-s", "160", text], check=True, capture_output=True)
            x, r = read_wav(f.name)
        return resample(x, r, out_rate)
