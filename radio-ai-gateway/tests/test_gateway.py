import numpy as np

from radio_ai_gateway.audio_io import SimIO, resample, write_wav
from radio_ai_gateway.dtmf import generate_dtmf
from radio_ai_gateway.gateway import Gateway
from radio_ai_gateway.hw import PTT
from radio_ai_gateway.llm import MockLLM

from conftest import FakeTTS, QueueSTT, speechlike

R = 48000


def wav(tmp_path, name, x):
    p = tmp_path / f"{name}.wav"
    write_wav(p, x, R)
    return str(p)


def dtmf(tmp_path, name, digits):
    return wav(tmp_path, name, resample(generate_dtmf(digits, 16000), 16000, R))


def build(cfg, inputs, stt_texts, llm=None):
    io = SimIO(cfg["audio"], inputs)
    tts = FakeTTS()
    gw = Gateway(cfg, io, PTT({**cfg["ptt"], "method": "none"}), None, QueueSTT(stt_texts), tts, llm or MockLLM({}))
    return gw, io, tts


def kinds(gw, k):
    return [e for e in gw.events if e["event"] == k]


def test_ai_off_by_default_then_on_answer_off(make_cfg, tmp_path):
    cfg = make_cfg("ham")
    inputs = [wav(tmp_path, "q0", speechlike(2)), dtmf(tmp_path, "on", "*11#"),
              wav(tmp_path, "q1", speechlike(2)), dtmf(tmp_path, "off", "*10#")]
    gw, io, tts = build(cfg, inputs, ["how long do I boil water"])
    gw.run()
    assert kinds(gw, "over_ignored")[0]["reason"] == "AI off"
    acts = [e["action"] for e in kinds(gw, "dtmf_command")]
    assert acts == ["ai_on", "ai_off"]
    ans = kinds(gw, "answer")
    assert ans and "rolling boil" in ans[0]["spoken"]
    # ham: every transmission ends with the call sign
    assert all(e["with_id"] for e in kinds(gw, "tx"))
    assert any("Kilo five Tango Sierra Tango" in s for s in tts.spoken)


def test_markdown_never_reaches_tts(make_cfg, tmp_path):
    cfg = make_cfg("ham", ai__start_enabled="true")
    gw, io, tts = build(cfg, [wav(tmp_path, "q", speechlike(2))], ["tell me something odd"])
    gw.run()
    assert not any("*" in s for s in tts.spoken)


def test_long_answer_split_under_time_out_timer(make_cfg, tmp_path):
    cfg = make_cfg("business", ai__start_enabled="true", tx__max_tx_s="8", reply__max_words="200",
                   reply__max_sentences="20", tts__chunk_chars="60")

    class Wordy:
        model = "wordy"

        def chat(self, m):
            return " ".join(f"This is sentence number {i} of a long answer." for i in range(12))

    gw, io, tts = build(cfg, [wav(tmp_path, "q", speechlike(2))], ["explain everything please"], Wordy())
    gw.run()
    txs = [e for e in kinds(gw, "tx") if e["reason"] == "answer"]
    assert len(txs) > 1
    assert all(e["seconds"] <= 8.0 + 0.01 for e in txs)
    assert [e["with_id"] for e in txs][-1] is True and not any(e["with_id"] for e in txs[:-1])


def test_busy_channel_defers_and_aborts(make_cfg, tmp_path):
    cfg = make_cfg("ham", ai__start_enabled="true", tx__busy_wait_max_s="2")
    gw, io, tts = build(cfg, [wav(tmp_path, "q", speechlike(2))], ["what is a bowline knot"])
    io.busy_injector = lambda t: True   # someone else is always on frequency
    gw.run()
    assert kinds(gw, "tx_aborted")
    assert not [e for e in kinds(gw, "tx") if e["reason"] == "answer"]


def test_kill_inhibits_tx_and_pin_required(make_cfg, tmp_path):
    cfg = make_cfg("ham", dtmf__pin="'4821'")
    inputs = [dtmf(tmp_path, "badon", "*11#"), dtmf(tmp_path, "on", "4821*11#"),
              dtmf(tmp_path, "kill", "4821*99#"), wav(tmp_path, "q", speechlike(2))]
    gw, io, tts = build(cfg, inputs, ["what time is sunset"])
    gw.run()
    acts = [e["action"] for e in kinds(gw, "dtmf_command")]
    assert acts == ["bad_pin", "ai_on", "kill"]
    assert gw.killed and not kinds(gw, "answer")
    n_tx = len(kinds(gw, "tx"))
    assert n_tx == 1  # only the AI-on announcement; nothing after the kill


def test_business_ids_on_session_end_not_every_reply(make_cfg, tmp_path):
    cfg = make_cfg("business", ai__start_enabled="true", station__callsign="WQAB123",
                   station__company_name="Acme")
    inputs = [wav(tmp_path, "q1", speechlike(2)), wav(tmp_path, "q2", speechlike(2))]
    gw, io, tts = build(cfg, inputs, ["where is the first aid kit", "what is the fire assembly point"])
    gw.run()
    txs = kinds(gw, "tx")
    answers = [e for e in txs if e["reason"] == "answer"]
    assert answers[0]["with_id"] is True       # first transmission identifies
    assert answers[1]["with_id"] is False      # mid-exchange: no ID needed (15-min rule)
    assert txs[-1]["with_id"] is True and txs[-1]["reason"] in ("end of communication", "shutdown")
    assert any(s == "Acme radio, WQAB123." for s in tts.spoken)
