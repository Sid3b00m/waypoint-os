"""DTMF decoding (Goertzel), tone generation, and command-sequence parsing.

The decoder is pure numpy so it runs anywhere (Pi, container, sim mode).
multimon-ng can be used instead via `dtmf.backend: multimon` (see multimon.py).
"""
from __future__ import annotations

import time
from dataclasses import dataclass, field

import numpy as np

LOW = (697.0, 770.0, 852.0, 941.0)
HIGH = (1209.0, 1336.0, 1477.0, 1633.0)
KEYS = (
    ("1", "2", "3", "A"),
    ("4", "5", "6", "B"),
    ("7", "8", "9", "C"),
    ("*", "0", "#", "D"),
)
DIGIT_FREQS = {KEYS[r][c]: (LOW[r], HIGH[c]) for r in range(4) for c in range(4)}


def _powers(block: np.ndarray, freqs, rate: int) -> np.ndarray:
    # Vectorised Goertzel-equivalent: magnitude of single DFT bins.
    n = len(block)
    t = np.arange(n)
    out = []
    for f in freqs:
        k = int(0.5 + n * f / rate)
        ph = np.exp(-2j * np.pi * k * t / n)
        out.append(abs(np.dot(block, ph)) ** 2)
    return np.array(out)


class GoertzelDecoder:
    """Streaming DTMF decoder.

    Feed float32 mono audio (any rate >= 8 kHz). Emits each key once per press,
    requiring `min_on_blocks` consecutive valid blocks and a gap between repeats.
    """

    def __init__(self, rate: int = 16000, block_ms: float = 25.0, min_on_blocks: int = 2,
                 min_off_blocks: int = 1, rel_threshold: float = 0.35, max_twist_db: float = 8.0,
                 min_rms: float = 0.005):
        self.rate = rate
        self.n = max(64, int(rate * block_ms / 1000))
        self.min_on = min_on_blocks
        self.min_off = min_off_blocks
        self.rel_threshold = rel_threshold
        self.max_twist = 10 ** (max_twist_db / 10)
        self.min_rms = min_rms
        self._buf = np.zeros(0, dtype=np.float32)
        self._cand = None
        self._cand_count = 0
        self._off_count = 99
        self._emitted = None

    def reset(self):
        self._buf = np.zeros(0, dtype=np.float32)
        self._cand, self._cand_count, self._off_count, self._emitted = None, 0, 99, None

    def classify(self, block: np.ndarray) -> str | None:
        if np.sqrt(np.mean(block ** 2)) < self.min_rms:
            return None
        lo = _powers(block, LOW, self.rate)
        hi = _powers(block, HIGH, self.rate)
        li, hi_i = int(np.argmax(lo)), int(np.argmax(hi))
        lp, hp = lo[li], hi[hi_i]
        # each tone must dominate the other tones in its group
        if np.sort(lo)[-2] > lp * 0.25 or np.sort(hi)[-2] > hp * 0.25:
            return None
        # twist check
        if lp > hp * self.max_twist or hp > lp * self.max_twist:
            return None
        # the two tones must carry a decent share of total block energy
        total = np.dot(block, block) * len(block) / 2.0
        if total <= 0 or (lp + hp) / total < self.rel_threshold:
            return None
        return KEYS[li][hi_i]

    def feed(self, audio: np.ndarray) -> list[str]:
        out: list[str] = []
        self._buf = np.concatenate([self._buf, audio.astype(np.float32)])
        while len(self._buf) >= self.n:
            block, self._buf = self._buf[: self.n], self._buf[self.n:]
            d = self.classify(block)
            if d is None:
                self._off_count += 1
                self._cand, self._cand_count = None, 0
                if self._off_count >= self.min_off:
                    self._emitted = None
                continue
            if d == self._cand:
                self._cand_count += 1
            else:
                self._cand, self._cand_count = d, 1
            if self._cand_count >= self.min_on and self._emitted != d:
                out.append(d)
                self._emitted = d
                self._off_count = 0
        return out


def generate_dtmf(digits: str, rate: int = 16000, on_ms: int = 100, off_ms: int = 80,
                  amplitude: float = 0.35) -> np.ndarray:
    parts = []
    on = np.arange(int(rate * on_ms / 1000)) / rate
    gap = np.zeros(int(rate * off_ms / 1000), dtype=np.float32)
    for d in digits:
        f1, f2 = DIGIT_FREQS[d.upper()]
        tone = amplitude * 0.5 * (np.sin(2 * np.pi * f1 * on) + np.sin(2 * np.pi * f2 * on))
        parts += [tone.astype(np.float32), gap]
    return np.concatenate(parts) if parts else np.zeros(0, dtype=np.float32)


@dataclass
class DtmfCommands:
    """Maps DTMF sequences to actions. Sequences end with '#' or an inter-digit timeout."""
    codes: dict[str, str]                 # sequence -> action name
    pin: str = ""                         # optional prefix required before every code
    terminator: str = "#"
    interdigit_timeout_s: float = 3.0
    _buf: str = field(default="", init=False)
    _last: float = field(default=0.0, init=False)

    def push(self, digit: str, now: float | None = None) -> tuple[str, str] | None:
        """Push a digit; returns (action, sequence) when a sequence completes."""
        now = time.monotonic() if now is None else now
        if self._buf and now - self._last > self.interdigit_timeout_s:
            self._buf = ""
        self._last = now
        if digit == self.terminator:
            seq, self._buf = self._buf, ""
            return self._match(seq)
        self._buf += digit
        # complete immediately on an exact match that is not a prefix of a longer code
        fulls = [self._full(c) for c in self.codes]
        if self._buf in fulls and not any(f != self._buf and f.startswith(self._buf) for f in fulls):
            seq, self._buf = self._buf, ""
            return self._match(seq)
        return None

    def flush(self, now: float | None = None) -> tuple[str, str] | None:
        """Call periodically / at end of an over: completes a pending sequence on timeout."""
        now = time.monotonic() if now is None else now
        if self._buf and now - self._last > self.interdigit_timeout_s:
            seq, self._buf = self._buf, ""
            return self._match(seq)
        return None

    def end_of_over(self) -> tuple[str, str] | None:
        seq, self._buf = self._buf, ""
        return self._match(seq) if seq else None

    def _full(self, code: str) -> str:
        return f"{self.pin}{code}"

    def _strip(self, seq: str) -> str | None:
        if self.pin:
            return seq[len(self.pin):] if seq.startswith(self.pin) else None
        return seq

    def _match(self, seq: str, exact_only: bool = False):
        if not seq:
            return None  # e.g. the '#' after a code that already matched
        body = self._strip(seq)
        if body is None:
            return None if exact_only else ("bad_pin", seq)
        if body in self.codes:
            return (self.codes[body], seq)
        return None if exact_only else (("unknown", seq) if seq else None)
