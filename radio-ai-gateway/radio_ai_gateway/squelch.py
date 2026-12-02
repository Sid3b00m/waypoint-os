"""Audio-level squelch (for HTs with no COS line) combined with optional hardware COS.

Run the radio with its own squelch closed (e.g. Baofeng SQL 3-5): the line is then
near-silent until a signal opens it, and this detector follows that with an attack
time (ignores clicks) and a hang time (bridges pauses between words / squelch tail).
"""
from __future__ import annotations

import numpy as np


def dbfs(block: np.ndarray) -> float:
    rms = float(np.sqrt(np.mean(np.square(block)))) if len(block) else 0.0
    return 20 * np.log10(max(rms, 1e-9))


class Squelch:
    def __init__(self, cfg: dict, block_s: float):
        self.open_db = float(cfg["open_threshold_db"])
        self.close_db = float(cfg["close_threshold_db"])
        self.attack_blocks = max(1, int(round(cfg["attack_ms"] / 1000 / block_s)))
        self.hang_blocks = max(1, int(round(cfg["hang_ms"] / 1000 / block_s)))
        self.is_open = False
        self._above = 0
        self._below = 0
        self.level_db = -120.0

    def reset(self):
        self.is_open, self._above, self._below = False, 0, 0

    def update(self, block: np.ndarray, cos: bool | None = None) -> bool:
        """Returns current open/closed state. If `cos` is given it wins (hardware COS)."""
        self.level_db = dbfs(block)
        if cos is not None:
            if cos:
                self._below = 0
                self.is_open = True
            elif self.is_open:
                self._below += 1
                if self._below >= max(1, self.hang_blocks // 3):  # short hang for hard COS
                    self.is_open = False
            return self.is_open
        if not self.is_open:
            self._above = self._above + 1 if self.level_db >= self.open_db else 0
            if self._above >= self.attack_blocks:
                self.is_open, self._below = True, 0
        else:
            self._below = self._below + 1 if self.level_db < self.close_db else 0
            if self._below >= self.hang_blocks:
                self.is_open, self._above = False, 0
        return self.is_open

    def busy_now(self, block: np.ndarray, cos: bool | None = None) -> bool:
        """Instantaneous busy test for channel-clear checks (no attack/hang)."""
        if cos is not None:
            return cos
        return dbfs(block) >= self.open_db
