"""Generate test WAVs: spoken questions (Piper, a different voice from the TX voice) and DTMF,
passed through a crude 'FM radio channel' (300-3000 Hz band-pass, hiss while carrier is up,
squelch-tail noise burst at the end) so the squelch/STT path sees something radio-like."""
import argparse
import sys
from pathlib import Path

import numpy as np
from scipy.signal import butter, sosfilt

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from radio_ai_gateway.audio_io import resample, write_wav  # noqa: E402
from radio_ai_gateway.dtmf import generate_dtmf  # noqa: E402

RATE = 48000


def radio_channel(x: np.ndarray, rate=RATE, hiss_db=-42, tail_ms=150, seed=0):
    rng = np.random.default_rng(seed)
    sos = butter(4, [300, 3000], btype="band", fs=rate, output="sos")
    pad = np.zeros(int(0.25 * rate))
    x = np.concatenate([pad, x / (np.max(np.abs(x)) + 1e-9) * 0.5, pad])
    y = sosfilt(sos, x) + rng.normal(0, 10 ** (hiss_db / 20), len(x))
    tail = rng.normal(0, 0.25, int(rate * tail_ms / 1000))  # squelch tail burst
    return np.concatenate([y, sosfilt(sos, tail)]).astype(np.float32)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--voice", default="models/piper/en_US-ryan-medium.onnx")
    ap.add_argument("--out", default="tests/fixtures")
    a = ap.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    # Piper runs as a separate program (GPL-3.0+), same as in the gateway.
    from radio_ai_gateway.speech import TTS
    v = TTS({"engine": "piper", "voice": a.voice, "fallback": "none"})
    qs = {
        "q_water": "How long should I boil water to make it safe to drink?",
        "q_business": "Can you write a price quote for my customer for fifty bags of concrete?",
        "q_fire": "What is the best way to start a camp fire in wet weather?",
    }
    for name, text in qs.items():
        write_wav(out / f"{name}.wav", radio_channel(v.synth(text, RATE)), RATE)
    for name, digits in {"dtmf_ai_on": "*11#", "dtmf_ai_off": "*10#", "dtmf_help": "*0#",
                         "dtmf_kill": "*99#", "dtmf_pin_on": "4821*11#"}.items():
        write_wav(out / f"{name}.wav", radio_channel(resample(generate_dtmf(digits, 16000), 16000, RATE)), RATE)
    print("wrote", sorted(p.name for p in out.glob("*.wav")))


if __name__ == "__main__":
    main()
