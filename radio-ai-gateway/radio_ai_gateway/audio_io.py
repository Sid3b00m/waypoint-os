"""Audio backends: real sound card (sounddevice/PortAudio) and a file-based simulator."""
from __future__ import annotations

import logging
import queue
import time
import wave
from math import gcd
from pathlib import Path

import numpy as np

log = logging.getLogger(__name__)


def resample(x: np.ndarray, src: int, dst: int) -> np.ndarray:
    if src == dst or len(x) == 0:
        return x.astype(np.float32)
    from scipy.signal import resample_poly
    g = gcd(src, dst)
    return resample_poly(x, dst // g, src // g).astype(np.float32)


def read_wav(path: str | Path) -> tuple[np.ndarray, int]:
    with wave.open(str(path), "rb") as w:
        rate, ch, sw = w.getframerate(), w.getnchannels(), w.getsampwidth()
        raw = w.readframes(w.getnframes())
    if sw == 2:
        x = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    elif sw == 4:
        x = np.frombuffer(raw, dtype=np.int32).astype(np.float32) / 2147483648.0
    elif sw == 1:
        x = (np.frombuffer(raw, dtype=np.uint8).astype(np.float32) - 128) / 128.0
    else:
        raise ValueError(f"unsupported sample width {sw}")
    if ch > 1:
        x = x.reshape(-1, ch).mean(axis=1)
    return x, rate


def write_wav(path: str | Path, x: np.ndarray, rate: int):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    pcm = (np.clip(x, -1, 1) * 32767).astype(np.int16)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm.tobytes())


class SoundDeviceIO:
    """Full-duplex sound card I/O. RX blocks arrive via a callback queue."""

    def __init__(self, cfg: dict):
        import sounddevice as sd
        self.sd = sd
        self.rate = int(cfg["rate"])
        self.block = int(self.rate * cfg["block_ms"] / 1000)
        self.q: queue.Queue = queue.Queue(maxsize=2000)
        self.out_dev = cfg.get("output_device")
        self.stream = sd.InputStream(device=cfg.get("input_device"), channels=1, samplerate=self.rate,
                                     blocksize=self.block, dtype="float32", callback=self._cb)
        self.stream.start()

    def _cb(self, indata, frames, t, status):
        if status:
            log.debug("input status: %s", status)
        try:
            self.q.put_nowait(indata[:, 0].copy())
        except queue.Full:
            pass

    def now(self) -> float:
        return time.monotonic()

    def read(self, timeout: float = 1.0):
        try:
            return self.q.get(timeout=timeout)
        except queue.Empty:
            return np.zeros(self.block, dtype=np.float32)

    def flush(self):
        while not self.q.empty():
            self.q.get_nowait()

    def wait(self, seconds: float):
        time.sleep(max(0.0, seconds))

    def play(self, audio: np.ndarray, label: str = ""):
        self.sd.play(audio, self.rate, device=self.out_dev, blocking=True)

    def close(self):
        self.stream.stop()
        self.stream.close()


class SimIO:
    """Simulated radio: RX from WAV files (separated by silence), TX written to WAV files.

    Time is virtual (advances with audio consumed and transmitted) so ID timers and
    timeouts behave as they would on air without waiting in real time.
    """

    def __init__(self, cfg: dict, inputs: list[str]):
        self.rate = int(cfg["rate"])
        self.block = int(self.rate * cfg["block_ms"] / 1000)
        sim = cfg.get("sim", {})
        gap = np.zeros(int(self.rate * float(sim.get("gap_s", 2.0))), dtype=np.float32)
        parts = [gap]
        for p in inputs:
            x, r = read_wav(p)
            parts += [resample(x, r, self.rate), gap]
        parts.append(np.zeros(int(self.rate * float(sim.get("tail_silence_s", 2.0))), dtype=np.float32))
        self.rx = np.concatenate(parts)
        self.pos = 0
        self.t = 0.0
        self.out_dir = Path(sim.get("output_dir", "out/sim"))
        self.out_dir.mkdir(parents=True, exist_ok=True)
        self.tx_count = 0
        self.tx_files: list[Path] = []
        self.busy_injector = None   # tests can force a busy channel

    def now(self) -> float:
        return self.t

    def read(self, timeout: float = 1.0):
        if self.pos >= len(self.rx):
            return None
        b = self.rx[self.pos:self.pos + self.block]
        self.pos += self.block
        self.t += self.block / self.rate
        if len(b) < self.block:
            b = np.pad(b, (0, self.block - len(b)))
        return b

    def flush(self):
        pass

    def wait(self, seconds: float):
        self.t += max(0.0, seconds)

    def play(self, audio: np.ndarray, label: str = ""):
        self.tx_count += 1
        f = self.out_dir / f"tx_{self.tx_count:03d}{('_' + label) if label else ''}.wav"
        write_wav(f, audio, self.rate)
        self.tx_files.append(f)
        self.t += len(audio) / self.rate
        log.info("SIM TX -> %s (%.1f s)", f, len(audio) / self.rate)

    def close(self):
        pass
