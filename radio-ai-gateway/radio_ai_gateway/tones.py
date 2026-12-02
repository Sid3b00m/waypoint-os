"""Tone generators: CW (Morse) ID, courtesy tone, VOX lead-in."""
from __future__ import annotations

import numpy as np

MORSE = {
    "A": ".-", "B": "-...", "C": "-.-.", "D": "-..", "E": ".", "F": "..-.", "G": "--.", "H": "....",
    "I": "..", "J": ".---", "K": "-.-", "L": ".-..", "M": "--", "N": "-.", "O": "---", "P": ".--.",
    "Q": "--.-", "R": ".-.", "S": "...", "T": "-", "U": "..-", "V": "...-", "W": ".--", "X": "-..-",
    "Y": "-.--", "Z": "--..", "0": "-----", "1": ".----", "2": "..---", "3": "...--", "4": "....-",
    "5": ".....", "6": "-....", "7": "--...", "8": "---..", "9": "----.", "/": "-..-.", "?": "..--..",
    ".": ".-.-.-", ",": "--..--", "=": "-...-",
}


def _tone(freq, dur, rate, amp, ramp_ms=5.0):
    n = int(rate * dur)
    t = np.arange(n) / rate
    x = amp * np.sin(2 * np.pi * freq * t)
    r = min(int(rate * ramp_ms / 1000), n // 2)
    if r:
        env = np.ones(n)
        env[:r] = np.linspace(0, 1, r)
        env[-r:] = np.linspace(1, 0, r)
        x *= env
    return x.astype(np.float32)


def cw(text: str, wpm: float = 20, freq: float = 1000, rate: int = 22050, amp: float = 0.4) -> np.ndarray:
    """PARIS timing: dot = 1.2 / wpm seconds."""
    dot = 1.2 / wpm
    sil = lambda units: np.zeros(int(rate * dot * units), dtype=np.float32)
    out = []
    for wi, word in enumerate(text.upper().split()):
        if wi:
            out.append(sil(7))
        for ci, ch in enumerate(word):
            if ci:
                out.append(sil(3))
            code = MORSE.get(ch)
            if not code:
                continue
            for ei, el in enumerate(code):
                if ei:
                    out.append(sil(1))
                out.append(_tone(freq, dot * (1 if el == "." else 3), rate, amp))
    return np.concatenate(out) if out else np.zeros(0, dtype=np.float32)


def courtesy(kind: str = "beep", rate: int = 22050, amp: float = 0.3) -> np.ndarray:
    if kind == "none":
        return np.zeros(0, dtype=np.float32)
    if kind == "two-tone":
        return np.concatenate([_tone(880, 0.08, rate, amp), _tone(660, 0.08, rate, amp)])
    return _tone(1000, 0.12, rate, amp)


def silence(seconds: float, rate: int) -> np.ndarray:
    return np.zeros(int(rate * seconds), dtype=np.float32)
