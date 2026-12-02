"""Radio-interface hardware: PTT outputs and COS (carrier/squelch) inputs.

PTT methods
  vox         no keying line; the radio's VOX keys on our audio (optionally a lead-in tone)
  serial_rts  USB-serial RTS line (Digirig, SignaLink-style DIY, FTDI/CP2102 + transistor)
  serial_dtr  USB-serial DTR line
  aioc        AIOC virtual serial port: DTR=1 & RTS=0 keys PTT1 (AIOC defaults)
  cm108       CM108/CM119 USB sound card GPIO via /dev/hidraw* (AIOC also emulates this)
  rpi_gpio    Raspberry Pi / libgpiod line driving a transistor or opto
  none        never key (receive-only testing)

COS sources: audio (handled in squelch.py), serial_cts / serial_dcd / serial_dsr, cm108, gpio, always.
"""
from __future__ import annotations

import glob
import logging
import os
import time

log = logging.getLogger(__name__)

CM108_IDS = {("0d8c", None), ("1209", "7388")}  # C-Media family, AIOC


def find_cm108_hidraw() -> str | None:
    for dev in sorted(glob.glob("/sys/class/hidraw/hidraw*")):
        try:
            uevent = open(os.path.join(dev, "device", "uevent")).read().lower()
        except OSError:
            continue
        for line in uevent.splitlines():
            if line.startswith("hid_id="):
                _, vid, pid = line.split("=")[1].split(":")
                vid, pid = vid[-4:], pid[-4:]
                if any(vid == v and (p is None or pid == p) for v, p in CM108_IDS):
                    return "/dev/" + os.path.basename(dev)
    return None


class PTT:
    def __init__(self, cfg: dict):
        self.cfg = cfg
        self.method = cfg["method"]
        self.keyed = False
        self._ser = None
        self._fd = None
        self._line = None
        inv = bool(cfg.get("invert"))
        self._inv = inv
        if self.method in ("serial_rts", "serial_dtr", "aioc"):
            import serial  # pyserial
            port = cfg.get("serial_port") or "/dev/ttyACM0"
            self._ser = serial.Serial()
            self._ser.port = port
            self._ser.rts = False ^ inv if self.method != "aioc" else False
            self._ser.dtr = False ^ inv if self.method != "aioc" else False
            self._ser.open()
            self._set(False)
        elif self.method == "cm108":
            dev = cfg.get("cm108_device") or "auto"
            if dev == "auto":
                dev = find_cm108_hidraw()
                if not dev:
                    raise RuntimeError("cm108 PTT: no CM108/AIOC hidraw device found")
            self._fd = os.open(dev, os.O_WRONLY)
            self._mask = 1 << (int(cfg.get("cm108_gpio", 3)) - 1)
            self._set(False)
        elif self.method == "rpi_gpio":
            import gpiod  # libgpiod v2 python bindings
            from gpiod.line import Direction, Value
            self._Value = Value
            self._req = gpiod.request_lines(
                "/dev/" + cfg.get("gpio_chip", "gpiochip0"), consumer="radio-ai-gateway",
                config={int(cfg["gpio_pin"]): gpiod.LineSettings(direction=Direction.OUTPUT,
                                                                 output_value=Value.ACTIVE if inv else Value.INACTIVE)})
            self._line = int(cfg["gpio_pin"])
        elif self.method not in ("vox", "none"):
            raise ValueError(f"unknown ptt.method {self.method}")

    def _set(self, on: bool):
        if self.method == "serial_rts":
            self._ser.rts = on ^ self._inv
        elif self.method == "serial_dtr":
            self._ser.dtr = on ^ self._inv
        elif self.method == "aioc":
            self._ser.dtr = on
            self._ser.rts = False
        elif self.method == "cm108":
            # HID output report: [report id, 0, GPIO direction mask, GPIO data, 0] (same layout Direwolf uses)
            state = self._mask if (on ^ self._inv) else 0
            os.write(self._fd, bytes([0, 0, self._mask, state, 0]))
        elif self.method == "rpi_gpio":
            v = self._Value.ACTIVE if (on ^ self._inv) else self._Value.INACTIVE
            self._req.set_value(self._line, v)

    def key(self):
        if not self.keyed:
            self._set(True)
            self.keyed = True
            log.debug("PTT keyed (%s)", self.method)

    def unkey(self):
        if self.keyed:
            self._set(False)
            self.keyed = False
            log.debug("PTT released")

    def close(self):
        try:
            self.unkey()
            if self.method in ("serial_rts", "serial_dtr", "aioc"):
                self._set(False)
        finally:
            if self._ser:
                self._ser.close()
            if self._fd is not None:
                os.close(self._fd)


class COS:
    """External carrier-operated squelch input. Returns None when the source is audio-based."""

    def __init__(self, cfg: dict, shared_serial=None):
        self.src = cfg["source"]
        self.inv = bool(cfg.get("invert"))
        self._ser = shared_serial
        self._fd = None
        if self.src.startswith("serial_") and self._ser is None:
            import serial
            self._ser = serial.Serial(cfg.get("serial_port") or "/dev/ttyUSB0")
        elif self.src == "cm108":
            dev = cfg.get("cm108_device") or "auto"
            dev = find_cm108_hidraw() if dev == "auto" else dev
            if not dev:
                raise RuntimeError("cm108 COS: no hidraw device found")
            self._fd = os.open(dev, os.O_RDONLY | os.O_NONBLOCK)
            self._bit = 1 << int(cfg.get("cm108_input_bit", 0))
            self._state = False
        elif self.src == "gpio":
            import gpiod
            from gpiod.line import Direction
            self._pin = int(cfg["gpio_pin"])
            self._req = gpiod.request_lines("/dev/" + cfg.get("gpio_chip", "gpiochip0"),
                                            consumer="radio-ai-gateway-cos",
                                            config={self._pin: gpiod.LineSettings(direction=Direction.INPUT)})

    def read(self) -> bool | None:
        if self.src in ("audio", "none"):
            return None
        if self.src == "always":
            v = True
        elif self.src == "serial_cts":
            v = self._ser.cts
        elif self.src == "serial_dcd":
            v = self._ser.cd
        elif self.src == "serial_dsr":
            v = self._ser.dsr
        elif self.src == "cm108":
            try:
                data = os.read(self._fd, 4)
                if data:
                    self._state = bool(data[0] & self._bit)
            except BlockingIOError:
                pass
            v = self._state
        elif self.src == "gpio":
            v = self._req.get_value(self._pin).value == 1
        else:
            raise ValueError(f"unknown squelch.source {self.src}")
        return bool(v) ^ self.inv
