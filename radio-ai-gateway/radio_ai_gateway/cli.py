"""Command line: run / check / devices / say / dtmf tools."""
from __future__ import annotations

import argparse
import logging
import sys

import numpy as np

from . import __version__
from .config import ConfigError, load_config, validate


def _common(p):
    p.add_argument("-c", "--config", help="main YAML config (see config.example.yaml)")
    p.add_argument("--profile", help="override regulatory profile file (profiles/ham.yaml | profiles/business.yaml)")
    p.add_argument("--hardware", help="override hardware preset file (hardware/*.yaml)")
    p.add_argument("--set", action="append", default=[], metavar="KEY=VALUE",
                   help="override any setting, e.g. --set llm.provider=mock --set station.callsign=K5ABC")
    p.add_argument("-v", "--verbose", action="store_true")


def build(cfg, sim_inputs=None):
    from .gateway import Gateway
    from .hw import COS, PTT
    from .llm import make_llm
    from .speech import STT, TTS
    if sim_inputs is not None or cfg["audio"]["backend"] == "sim":
        from .audio_io import SimIO
        inputs = sim_inputs or cfg["audio"]["sim"].get("input_wav") or []
        io = SimIO(cfg["audio"], list(inputs))
        cfg["ptt"]["method"] = "none" if cfg["ptt"]["method"] != "vox" else "vox"
        cfg["squelch"]["source"] = "audio"
        ptt, cos = PTT({**cfg["ptt"], "method": "none"}), None
    else:
        from .audio_io import SoundDeviceIO
        io = SoundDeviceIO(cfg["audio"])
        ptt = PTT(cfg["ptt"])
        shared = ptt._ser if (cfg["squelch"]["source"].startswith("serial_") and ptt._ser is not None) else None
        cos = COS(cfg["squelch"], shared_serial=shared) if cfg["squelch"]["source"] not in ("audio", "none") else None
    return Gateway(cfg, io, ptt, cos, stt=STT(cfg["stt"]), tts=TTS(cfg["tts"]), llm=make_llm(cfg["llm"]))


def main(argv=None):
    ap = argparse.ArgumentParser(prog="radio-ai-gateway", description="AI assistant over two-way radio")
    ap.add_argument("--version", action="version", version=__version__)
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run", help="run the gateway (sound card, or --sim WAV files)")
    _common(r)
    r.add_argument("--sim", nargs="*", metavar="WAV", help="simulate: feed these WAVs as received audio")
    r.add_argument("--ai-on", action="store_true", help="start with AI enabled (default is off)")
    r.add_argument("--max-seconds", type=float)
    c = sub.add_parser("check", help="validate config and probe LLM endpoints")
    _common(c)
    sub.add_parser("devices", help="list sound devices and CM108/AIOC hidraw devices")
    s = sub.add_parser("say", help="render text (+ID) to a WAV exactly as it would be transmitted")
    _common(s)
    s.add_argument("text")
    s.add_argument("-o", "--out", default="say.wav")
    s.add_argument("--id", action="store_true", help="append station ID")
    g = sub.add_parser("gen-dtmf", help="write a DTMF tone sequence WAV")
    g.add_argument("digits")
    g.add_argument("-o", "--out", default="dtmf.wav")
    g.add_argument("--rate", type=int, default=16000)
    d = sub.add_parser("decode-dtmf", help="decode DTMF digits in a WAV")
    d.add_argument("wav")
    pt = sub.add_parser("ptt-test", help="key the transmitter briefly (connected radio, dummy load!)")
    _common(pt)
    pt.add_argument("--seconds", type=float, default=1.0)
    a = ap.parse_args(argv)

    logging.basicConfig(level=logging.DEBUG if getattr(a, "verbose", False) else logging.INFO,
                        format="%(asctime)s %(levelname)s %(name)s: %(message)s")

    if a.cmd == "gen-dtmf":
        from .audio_io import write_wav
        from .dtmf import generate_dtmf
        write_wav(a.out, generate_dtmf(a.digits, rate=a.rate), a.rate)
        print(a.out)
        return 0
    if a.cmd == "decode-dtmf":
        from .audio_io import read_wav, resample
        from .dtmf import GoertzelDecoder
        x, rate = read_wav(a.wav)
        print("".join(GoertzelDecoder(rate=16000).feed(resample(x, rate, 16000))))
        return 0
    if a.cmd == "devices":
        try:
            import sounddevice as sd
            print(sd.query_devices())
        except Exception as e:
            print(f"sounddevice unavailable: {e}")
        from .hw import find_cm108_hidraw
        print("CM108/AIOC hidraw:", find_cm108_hidraw())
        return 0

    cfg = load_config(a.config, a.set, a.profile, a.hardware)
    try:
        warnings = validate(cfg)
    except ConfigError as e:
        print(f"CONFIG ERROR: {e}", file=sys.stderr)
        return 2
    for w in warnings:
        logging.warning(w)

    if a.cmd == "check":
        from .compliance import build_system_prompt, id_text
        print(f"service={cfg['regulatory']['service']} callsign={cfg['station']['callsign']} "
              f"id_mode={cfg['regulatory']['id']['mode']} id_interval={cfg['regulatory']['id']['interval_s']}s")
        print(f"ptt={cfg['ptt']['method']} squelch={cfg['squelch']['source']} hardware={cfg['hardware']}")
        print("ID text:", id_text(cfg))
        print("System prompt:\n" + build_system_prompt(cfg))
        if cfg["llm"]["provider"] != "mock":
            from .llm import HTTPChat
            for url, status in HTTPChat(cfg["llm"]).probe():
                print(f"LLM {url}: {status}")
        return 0
    if a.cmd == "say":
        from .audio_io import write_wav
        from .compliance import id_text
        from .speech import TTS
        from . import tones
        tts = TTS(cfg["tts"])
        rate = int(cfg["audio"]["rate"])
        parts = [tts.synth(a.text, rate)]
        if a.id:
            parts.append(tts.synth(id_text(cfg), rate))
        parts.append(tones.courtesy(cfg["tx"]["courtesy_tone"], rate))
        write_wav(a.out, np.concatenate(parts) * float(cfg["audio"]["tx_gain"]), rate)
        print(a.out)
        return 0
    if a.cmd == "ptt-test":
        import time
        from .hw import PTT
        p = PTT(cfg["ptt"])
        print(f"keying via {cfg['ptt']['method']} for {a.seconds}s")
        p.key()
        time.sleep(a.seconds)
        p.close()
        return 0
    if a.cmd == "run":
        if a.ai_on:
            cfg["ai"]["start_enabled"] = True
        gw = build(cfg, a.sim)
        gw.run(max_seconds=a.max_seconds)
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(main())
