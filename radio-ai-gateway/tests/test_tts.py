"""Piper runs as a separate program (subprocess), never imported in-process."""
import json
import os
import stat
import sys
import textwrap

import numpy as np
import pytest

from radio_ai_gateway import speech
from radio_ai_gateway.speech import TTS

FAKE_PIPER = textwrap.dedent('''\
    #!{py}
    import sys, wave, struct
    args = sys.argv[1:]
    out = args[args.index("-f") + 1]
    text = sys.stdin.read()
    open(out + ".args", "w").write(" ".join(args) + "\\n" + text)
    with wave.open(out, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(16000)
        w.writeframes(struct.pack("<h", 8000) * 1600)
''')


@pytest.fixture
def fake_piper(tmp_path):
    p = tmp_path / "piper"
    p.write_text(FAKE_PIPER.format(py=sys.executable))
    p.chmod(p.stat().st_mode | stat.S_IEXEC)
    voice = tmp_path / "v.onnx"
    voice.write_bytes(b"x")
    (tmp_path / "v.onnx.json").write_text(json.dumps({"audio": {"sample_rate": 16000}}))
    return p, voice


def test_piper_is_not_imported():
    assert "piper" not in sys.modules
    src = open(speech.__file__).read()
    assert "import piper" not in src and "from piper" not in src


def test_piper_subprocess_synth(fake_piper, tmp_path, monkeypatch):
    piper, voice = fake_piper
    seen = {}
    real_run = speech.subprocess.run

    def spy(cmd, **kw):
        seen["cmd"] = cmd
        return real_run(cmd, **kw)

    monkeypatch.setattr(speech.subprocess, "run", spy)
    t = TTS({"engine": "piper", "voice": str(voice), "piper_bin": str(piper), "length_scale": 1.2})
    assert t.engine == "piper" and t.rate == 16000
    x = t.synth("Radio check.\nOver.", 8000)
    assert len(x) == 800 and np.max(np.abs(x)) > 0.2
    assert seen["cmd"][:3] == [str(piper), "-m", str(voice)]
    assert "--length-scale" in seen["cmd"] and "1.2" in seen["cmd"]


def test_missing_piper_falls_back_to_espeak(tmp_path, monkeypatch):
    voice = tmp_path / "v.onnx"
    voice.write_bytes(b"x")
    monkeypatch.delenv("PIPER_BIN", raising=False)
    monkeypatch.setattr(speech.shutil, "which", lambda name: "/usr/bin/espeak-ng" if "espeak" in name else None)
    t = TTS({"engine": "piper", "voice": str(voice)})
    assert t.engine == "espeak"


def test_missing_voice_without_espeak_raises(tmp_path, monkeypatch):
    monkeypatch.setattr(speech.shutil, "which", lambda name: None)
    with pytest.raises(FileNotFoundError):
        TTS({"engine": "piper", "voice": str(tmp_path / "missing.onnx")})
