"""End to end with the real models: Piper-voiced question WAV -> squelch -> faster-whisper ->
mock LLM -> Piper TTS -> TX WAV, then a loopback transcription of what we 'transmitted'.
Skipped when the models / fixtures are not present (run tools/make_test_audio.py first)."""
from pathlib import Path

import pytest

from radio_ai_gateway.audio_io import read_wav, resample
from radio_ai_gateway.cli import build

ROOT = Path(__file__).resolve().parents[1]
FIX = ROOT / "tests" / "fixtures"
VOICE = ROOT / "models" / "piper" / "en_US-lessac-medium.onnx"

pytestmark = pytest.mark.skipif(not (VOICE.exists() and (FIX / "q_water.wav").exists()),
                                reason="Piper voice or fixtures missing")


def test_real_stt_tts_pipeline_with_loopback(make_cfg, tmp_path):
    cfg = make_cfg("ham", stt__model_dir=str(ROOT / "models" / "whisper"), tts__voice=str(VOICE))
    gw = build(cfg, [str(FIX / "dtmf_ai_on.wav"), str(FIX / "q_water.wav"), str(FIX / "q_business.wav")])
    gw.run()
    heard = [e["text"].lower() for e in gw.events if e["event"] == "heard"]
    assert any("boil" in h and "water" in h for h in heard), heard
    assert any(e["event"] == "question_refused" for e in gw.events)
    answer_wav = next(f for f in gw.io.tx_files if "answer" in f.name)
    x, r = read_wav(answer_wav)
    segs, _ = gw.stt.model.transcribe(resample(x, r, 16000), language="en")
    said = " ".join(s.text for s in segs).lower()
    assert "boil" in said
    assert "tango" in said and "sierra" in said   # phonetic ID K5TST is audible at the end
