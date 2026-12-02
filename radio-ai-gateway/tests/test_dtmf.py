import numpy as np

from radio_ai_gateway.dtmf import DIGIT_FREQS, DtmfCommands, GoertzelDecoder, generate_dtmf


def test_all_16_digits_decode():
    digits = "".join(DIGIT_FREQS)
    assert GoertzelDecoder(16000).feed(generate_dtmf(digits, 16000)) == list(digits)


def test_decodes_with_noise_and_8k_rate():
    rng = np.random.default_rng(1)
    x = generate_dtmf("*1234#", 8000, amplitude=0.2)
    x = x + rng.normal(0, 0.02, len(x)).astype(np.float32)
    assert "".join(GoertzelDecoder(8000).feed(x)) == "*1234#"


def test_repeated_digit_needs_gap():
    assert "".join(GoertzelDecoder(16000).feed(generate_dtmf("11", 16000))) == "11"


def test_no_false_digits_from_speech_or_single_tone():
    t = np.arange(16000 * 2) / 16000
    speech = (0.2 * (np.sin(2 * np.pi * 310 * t) + np.sin(2 * np.pi * 1110 * t) * np.sin(2 * np.pi * 3 * t)))
    single = 0.3 * np.sin(2 * np.pi * 1000 * t)
    d = GoertzelDecoder(16000)
    assert d.feed(speech.astype(np.float32)) == []
    assert d.feed(single.astype(np.float32)) == []


def test_no_false_digits_in_spoken_question_fixture():
    from pathlib import Path
    from radio_ai_gateway.audio_io import read_wav, resample
    p = Path(__file__).parent / "fixtures" / "q_water.wav"
    if not p.exists():
        import pytest
        pytest.skip("fixtures not generated")
    x, r = read_wav(p)
    assert GoertzelDecoder(16000).feed(resample(x, r, 16000)) == []


def test_command_parser_terminator_and_immediate_match():
    c = DtmfCommands({"*11": "ai_on", "*1": "x", "*0": "help"})
    # "*1" is a prefix of "*11" -> must wait for '#'
    assert [c.push(d, now=0) for d in "*1"] == [None, None]
    assert c.push("#", now=0.1) == ("x", "*1")
    # "*0" is unambiguous -> completes without '#'
    assert [c.push(d, now=1) for d in "*0"][-1] == ("help", "*0")


def test_command_parser_pin_and_timeout():
    c = DtmfCommands({"*11": "ai_on"}, pin="4821", interdigit_timeout_s=3)
    out = [c.push(d, now=0) for d in "4821*11"]
    assert out[-1] == ("ai_on", "4821*11")
    # wrong PIN
    for d in "1111*11":
        r = c.push(d, now=10)
    assert c.push("#", now=10) == ("bad_pin", "1111*11")
    # stale digits are dropped after the inter-digit timeout
    c.push("4", now=20)
    assert c.flush(now=24) == ("bad_pin", "4")


def test_generator_cross_checked_with_multimon_ng(tmp_path):
    import shutil
    import subprocess
    import pytest
    from radio_ai_gateway.audio_io import resample
    if not shutil.which("multimon-ng"):
        pytest.skip("multimon-ng not installed")
    x = resample(generate_dtmf("4821*11#", 16000), 16000, 22050)
    raw = (np.clip(x, -1, 1) * 32767).astype("<i2").tobytes()
    out = subprocess.run(["multimon-ng", "-q", "-a", "DTMF", "-t", "raw", "-"], input=raw,
                         capture_output=True).stdout.decode()
    assert "".join(l.split()[-1] for l in out.splitlines() if l.startswith("DTMF")) == "4821*11#"
