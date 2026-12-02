"""Configuration: defaults <- regulatory profile <- hardware preset <- main config <- CLI overrides."""
from __future__ import annotations

import copy
import os
from pathlib import Path

import yaml

DEFAULTS: dict = {
    "profile": "profiles/ham.yaml",
    "hardware": "hardware/generic-vox.yaml",
    "station": {
        "callsign": "N0CALL",
        "control_operator": "",
        "assistant_name": "radio assistant",
        "company_name": "",
        "greeting": "",
    },
    "regulatory": {
        "service": "ham",
        "id": {
            "mode": "voice",            # voice | cw | both
            "interval_s": 600,
            "margin_s": 60,             # ID this long before the legal limit
            "every_transmission": True,
            "on_session_end": True,
            "session_idle_s": 120,      # quiet this long = end of the exchange/communication
            "phonetic": True,
            "cw_wpm": 20,
            "cw_freq_hz": 1000,
            "cw_level": 0.4,
            "voice_template": "{callsign}.",
        },
        "content": {
            "block_business": False,
            "business_phrases": [],
            "profanity_filter": True,
            "extra_profanity": [],
            "allowed_topics": [],
            "refuse_message": "Sorry, I can't help with that on this channel.",
        },
        "control": {
            "require_control_operator": False,
            "auto_disable_after_min": 0,
            "announce_ai": True,
        },
        "frequency": {
            "mhz": None,
            "licensed_mhz": [],
            "emission": "",
            "allowed_bands_mhz": [],
            "enforce": False,
        },
        "system_prompt": "",
    },
    "audio": {
        "backend": "sounddevice",       # sounddevice | sim
        "input_device": None,
        "output_device": None,
        "rate": 48000,
        "block_ms": 20,
        "rx_gain": 1.0,
        "tx_gain": 0.5,
        "sim": {"input_wav": [], "output_dir": "out/sim", "tail_silence_s": 2.0},
    },
    "squelch": {
        "source": "audio",              # audio | serial_cts | serial_dcd | serial_dsr | cm108 | gpio | always
        "open_threshold_db": -38.0,
        "close_threshold_db": -44.0,
        "attack_ms": 60,
        "hang_ms": 900,
        "min_utterance_ms": 700,
        "max_utterance_s": 30,
        "trim_tail_ms": 250,
        "invert": False,
        "serial_port": None,
        "cm108_device": "auto",
        "cm108_input_bit": 0,
        "gpio_chip": "gpiochip0",
        "gpio_pin": 27,
    },
    "ptt": {
        "method": "vox",                # vox | serial_rts | serial_dtr | aioc | cm108 | rpi_gpio | none
        "serial_port": None,
        "invert": False,
        "cm108_device": "auto",
        "cm108_gpio": 3,
        "gpio_chip": "gpiochip0",
        "gpio_pin": 17,
        "pre_key_s": 0.4,
        "tail_s": 0.25,
        "vox_lead_s": 0.0,
        "vox_lead_tone_hz": 0,
    },
    "tx": {
        "max_tx_s": 45,
        "chunk_gap_s": 1.5,
        "busy_check_ms": 600,
        "busy_wait_max_s": 15,
        "courtesy_tone": "beep",
        "tx_lockout_after_kill": True,
    },
    "dtmf": {
        "backend": "goertzel",          # goertzel | multimon
        "pin": "",
        "terminator": "#",
        "interdigit_timeout_s": 3.0,
        "codes": {
            "*11": "ai_on", "*10": "ai_off", "*99": "kill", "*98": "unkill",
            "*0": "help", "*2": "status", "*3": "id",
        },
    },
    "ai": {"start_enabled": False, "idle_timeout_min": 15},
    "stt": {
        "engine": "faster-whisper",     # faster-whisper | mock
        "model": "base.en",
        "device": "cpu",
        "compute_type": "int8",
        "model_dir": "models/whisper",
        "language": "en",
        "beam_size": 1,
        "initial_prompt": "Amateur radio. Callsigns, over, roger, copy.",
        "mock_text": "",
    },
    "llm": {
        "provider": "ollama",           # ollama | openai | mock
        "endpoints": [
            {"url": "http://127.0.0.1:11434", "model": "llama3.2:3b"},
        ],
        "timeout_s": 45,
        "temperature": 0.4,
        "max_tokens": 160,
        "history_turns": 3,
        "api_key_env": "OPENAI_API_KEY",
        "think": False,
        "system_prompt_extra": "",
    },
    "reply": {"max_words": 60, "max_sentences": 4},
    "tts": {
        "engine": "piper",              # piper | espeak
        "voice": "models/piper/en_US-lessac-medium.onnx",
        "length_scale": 1.0,
        "chunk_chars": 220,
    },
    "logging": {"level": "INFO", "transcript": "logs/transcript.jsonl"},
}


def deep_merge(base: dict, over: dict) -> dict:
    out = copy.deepcopy(base)
    for k, v in (over or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = deep_merge(out[k], v)
        else:
            out[k] = copy.deepcopy(v)
    return out


def _load(path: Path) -> dict:
    with open(path) as f:
        return yaml.safe_load(f) or {}


def _resolve(ref: str, base_dir: Path) -> Path:
    p = Path(ref)
    if p.is_absolute():
        return p
    for cand in (base_dir / p, Path.cwd() / p, Path(__file__).resolve().parent.parent / p):
        if cand.exists():
            return cand
    raise FileNotFoundError(f"cannot find {ref} (looked in {base_dir}, cwd, package root)")


def set_dotted(cfg: dict, dotted: str, value):
    keys = dotted.split(".")
    d = cfg
    for k in keys[:-1]:
        d = d.setdefault(k, {})
    d[keys[-1]] = yaml.safe_load(value) if isinstance(value, str) else value


def load_config(path: str | None = None, overrides: list[str] | None = None,
                profile: str | None = None, hardware: str | None = None) -> dict:
    user: dict = {}
    base_dir = Path.cwd()
    if path:
        p = Path(path)
        user = _load(p)
        base_dir = p.resolve().parent
    prof_ref = profile or user.get("profile") or DEFAULTS["profile"]
    hw_ref = hardware or user.get("hardware") or DEFAULTS["hardware"]
    cfg = deep_merge(DEFAULTS, _load(_resolve(prof_ref, base_dir)))
    cfg = deep_merge(cfg, _load(_resolve(hw_ref, base_dir)))
    cfg = deep_merge(cfg, user)
    cfg["profile"], cfg["hardware"] = prof_ref, hw_ref
    for o in overrides or []:
        k, _, v = o.partition("=")
        set_dotted(cfg, k.strip(), v)
    # environment overrides for containers
    if os.environ.get("RAG_OLLAMA_URL"):
        cfg["llm"]["endpoints"] = [{"url": os.environ["RAG_OLLAMA_URL"],
                                    "model": os.environ.get("RAG_MODEL", cfg["llm"]["endpoints"][0]["model"])}]
    if os.environ.get("RAG_CALLSIGN"):
        cfg["station"]["callsign"] = os.environ["RAG_CALLSIGN"]
    return cfg


class ConfigError(ValueError):
    pass


def validate(cfg: dict) -> list[str]:
    """Return warnings; raise ConfigError for settings that would break the selected rules."""
    warn: list[str] = []
    reg = cfg["regulatory"]
    svc = reg["service"]
    idc = reg["id"]
    call = str(cfg["station"]["callsign"]).strip().upper()
    if not call or call == "N0CALL":
        warn.append("station.callsign is still N0CALL - set your licensed callsign before transmitting")
    if idc["mode"] not in ("voice", "cw", "both"):
        raise ConfigError("regulatory.id.mode must be voice, cw or both")
    if svc == "ham":
        if idc["interval_s"] > 600:
            raise ConfigError("ham: 47 CFR 97.119(a) requires ID at least every 10 minutes (interval_s <= 600)")
        if idc["mode"] in ("cw", "both") and idc["cw_wpm"] > 20:
            raise ConfigError("ham: automatic CW ID must not exceed 20 WPM (47 CFR 97.119(b)(1))")
        if reg["control"]["require_control_operator"] and not cfg["station"].get("control_operator"):
            warn.append("ham: set station.control_operator - a licensed control operator must be in charge (97.109)")
    elif svc == "business":
        if idc["interval_s"] > 900:
            raise ConfigError("business: 47 CFR 90.425(a) requires ID once each 15 minutes during continuous "
                              "operation (30 min applies only to the Public Safety Pool)")
        if idc["mode"] in ("cw", "both"):
            if not 20 <= idc["cw_wpm"] <= 25:
                raise ConfigError("business: automatic CW ID must be 20-25 WPM (47 CFR 90.425(b)(2))")
            if not 400 <= idc["cw_freq_hz"] <= 2000:
                raise ConfigError("business: CW ID tone must be 1200 +/- 800 Hz (47 CFR 90.425(b)(3))")
        f = reg["frequency"]
        if not f.get("licensed_mhz"):
            warn.append("business: list your licensed frequencies in regulatory.frequency.licensed_mhz")
    else:
        raise ConfigError("regulatory.service must be 'ham' or 'business'")
    f = reg["frequency"]
    mhz = f.get("mhz")
    if mhz is not None:
        ok = True
        if f.get("licensed_mhz"):
            ok = any(abs(float(mhz) - float(x)) < 0.0001 for x in f["licensed_mhz"])
        elif f.get("allowed_bands_mhz"):
            ok = any(lo <= float(mhz) <= hi for lo, hi in f["allowed_bands_mhz"])
        if not ok:
            msg = f"frequency {mhz} MHz is not in the licensed/allowed list for the {svc} profile"
            if f.get("enforce"):
                raise ConfigError(msg)
            warn.append(msg)
    if cfg["tx"]["max_tx_s"] > 170:
        warn.append("tx.max_tx_s is long; most HTs have a TOT of 60-180 s - keep it below the radio's TOT")
    if cfg["ptt"]["method"] == "vox" and cfg["ptt"]["pre_key_s"] < 0.2:
        warn.append("VOX PTT: use pre_key_s/vox_lead_s >= 0.3 s or the first syllable gets clipped")
    return warn
