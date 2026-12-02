import sys
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from radio_ai_gateway.config import load_config  # noqa: E402


class FakeTTS:
    """1 kHz tone, 60 ms per character - lets gateway tests run without Piper."""
    rate = 22050

    def __init__(self):
        self.spoken = []

    def synth(self, text, out_rate):
        self.spoken.append(text)
        n = int(out_rate * 0.06 * max(1, len(text)))
        t = np.arange(n) / out_rate
        return (0.3 * np.sin(2 * np.pi * 1000 * t)).astype(np.float32)


class QueueSTT:
    def __init__(self, texts):
        self.texts = list(texts)

    def transcribe(self, audio):
        return self.texts.pop(0) if self.texts else ""


@pytest.fixture
def make_cfg(tmp_path):
    def _make(profile="ham", hardware="generic-vox", **sets):
        over = [f"logging.transcript={tmp_path / 'transcript.jsonl'}",
                f"audio.sim.output_dir={tmp_path / 'sim'}", "llm.provider=mock",
                "station.callsign=K5TST", "station.control_operator=K5TST"]
        over += [f"{k.replace('__', '.')}={v}" for k, v in sets.items()]
        return load_config(None, over, profile=str(ROOT / "profiles" / f"{profile}.yaml"),
                           hardware=str(ROOT / "hardware" / f"{hardware}.yaml"))
    return _make


def speechlike(seconds, rate=48000, level=0.2):
    """Amplitude-modulated multi-tone burst - opens audio squelch, contains no DTMF pairs."""
    t = np.arange(int(seconds * rate)) / rate
    x = sum(np.sin(2 * np.pi * f * t) for f in (310, 523, 1110, 2400))
    env = 0.6 + 0.4 * np.sin(2 * np.pi * 4 * t)
    return (level * x * env / 4).astype(np.float32)
