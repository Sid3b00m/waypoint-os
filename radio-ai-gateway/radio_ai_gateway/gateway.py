"""The gateway state machine: listen -> (DTMF control | STT -> LLM -> TTS) -> ID-compliant TX."""
from __future__ import annotations

import json
import logging
import time
from pathlib import Path

import numpy as np

from . import compliance, textproc, tones
from .audio_io import resample
from .dtmf import DtmfCommands, GoertzelDecoder
from .squelch import Squelch

log = logging.getLogger(__name__)
STT_RATE = 16000


class Gateway:
    def __init__(self, cfg: dict, io, ptt, cos=None, stt=None, tts=None, llm=None):
        self.cfg, self.io, self.ptt, self.cos = cfg, io, ptt, cos
        self.stt, self.tts, self.llm = stt, tts, llm
        self.rate = io.rate
        self.block_s = io.block / io.rate
        self.squelch = Squelch(cfg["squelch"], self.block_s)
        self.dtmf = GoertzelDecoder(rate=STT_RATE)
        d = cfg["dtmf"]
        self.cmds = DtmfCommands(codes={str(k): v for k, v in d["codes"].items()}, pin=str(d.get("pin") or ""),
                                 terminator=d.get("terminator", "#"),
                                 interdigit_timeout_s=float(d["interdigit_timeout_s"]))
        self.idt = compliance.IdTimer(cfg["regulatory"]["id"], clock=io.now)
        self.policy = compliance.ContentPolicy(cfg)
        self.system_prompt = compliance.build_system_prompt(cfg)
        self.ai_enabled = bool(cfg["ai"]["start_enabled"])
        self.killed = False
        self.history: list[dict] = []
        self.last_ai_use = io.now()
        self.last_control = io.now()
        self.events: list[dict] = []   # also used by tests
        self._over: list[np.ndarray] = []
        self._over_digits: list[str] = []
        self._pending_cmds: list[tuple[str, str]] = []
        self._tlog = Path(cfg["logging"]["transcript"]) if cfg["logging"].get("transcript") else None

    # ------------------------------------------------------------------ logging
    def event(self, kind: str, **kw):
        e = {"t": round(self.io.now(), 2), "event": kind, **kw}
        self.events.append(e)
        log.info("%s %s", kind, {k: v for k, v in kw.items()})
        if self._tlog:
            self._tlog.parent.mkdir(parents=True, exist_ok=True)
            with open(self._tlog, "a") as f:
                f.write(json.dumps({"wall": time.strftime("%Y-%m-%dT%H:%M:%S%z"), **e}) + "\n")

    # ------------------------------------------------------------------ main loop
    def run(self, max_seconds: float | None = None):
        start = self.io.now()
        self.event("start", service=self.cfg["regulatory"]["service"], callsign=self.cfg["station"]["callsign"],
                   ai_enabled=self.ai_enabled, ptt=self.cfg["ptt"]["method"], squelch=self.cfg["squelch"]["source"])
        try:
            while True:
                block = self.io.read()
                if block is None:
                    break
                self.step(block)
                if max_seconds and self.io.now() - start > max_seconds:
                    break
        finally:
            self.shutdown()

    def step(self, block: np.ndarray):
        rx = block * float(self.cfg["audio"]["rx_gain"])
        cos = self.cos.read() if self.cos else None
        was_open = self.squelch.is_open
        is_open = self.squelch.update(rx, cos)
        if is_open:
            self._over.append(rx)
            for dgt in self.dtmf.feed(resample(rx, self.rate, STT_RATE)):
                self._over_digits.append(dgt)
                self.event("dtmf_digit", digit=dgt)
                res = self.cmds.push(dgt, now=self.io.now())
                if res:
                    self._pending_cmds.append(res)  # act after the caller unkeys
            max_len = float(self.cfg["squelch"]["max_utterance_s"])
            if len(self._over) * self.block_s > max_len:
                self.event("over_too_long", seconds=max_len)
                self.end_of_over()
        elif was_open:
            self.end_of_over()
        else:
            self.idle_tasks()

    def idle_tasks(self):
        res = self.cmds.flush(now=self.io.now())
        if res:
            self.handle_command(*res)
        now = self.io.now()
        ai = self.cfg["ai"]
        if self.ai_enabled and ai.get("idle_timeout_min") and now - self.last_ai_use > ai["idle_timeout_min"] * 60:
            self.event("ai_auto_off", reason="idle timeout")
            self.set_ai(False, announce="AI assistant timed out and is now off.")
            return
        ctl = self.cfg["regulatory"]["control"]
        if self.ai_enabled and ctl.get("auto_disable_after_min") and \
                now - self.last_control > ctl["auto_disable_after_min"] * 60:
            self.event("ai_auto_off", reason="no control-operator activity")
            self.set_ai(False, announce="AI assistant off. Control operator check-in required.")
            return
        dec = self.idt.periodic()
        if dec.needed and not self.killed:
            self.transmit("", force_id=True, reason=dec.reason, courtesy=False)

    def end_of_over(self):
        over = np.concatenate(self._over) if self._over else np.zeros(0, dtype=np.float32)
        digits = list(self._over_digits)
        self._over, self._over_digits = [], []
        self.dtmf.reset()
        if digits:
            res = self.cmds.end_of_over()
            cmds, self._pending_cmds = self._pending_cmds + ([res] if res else []), []
            for c in cmds:
                self.handle_command(*c)
            return  # DTMF overs are control traffic, never sent to the AI
        trim = int(self.rate * self.cfg["squelch"]["trim_tail_ms"] / 1000)
        if self.cfg["squelch"]["source"] == "audio" or self.cos is None:
            # audio squelch: drop the hang-time silence and the squelch-tail noise before it
            trim += int(self.rate * self.cfg["squelch"]["hang_ms"] / 1000)
        over = over[: max(0, len(over) - trim)]
        dur = len(over) / self.rate
        if dur * 1000 < self.cfg["squelch"]["min_utterance_ms"]:
            self.event("over_ignored", seconds=round(dur, 2), reason="too short")
            return
        if not self.ai_enabled or self.killed:
            self.event("over_ignored", seconds=round(dur, 2), reason="AI off" if not self.ai_enabled else "killed")
            return
        self.answer(over)

    # ------------------------------------------------------------------ AI path
    def answer(self, over: np.ndarray):
        t0 = self.io.now()
        w0 = time.monotonic()
        text = self.stt.transcribe(resample(over, self.rate, STT_RATE))
        stt_s = time.monotonic() - w0
        self.event("heard", text=text, stt_s=round(stt_s, 2))
        if not text or len(text.split()) < 2:
            self.event("over_ignored", reason="no usable speech")
            return
        self.last_ai_use = self.io.now()
        scr = self.policy.screen_question(text)
        if not scr.allowed:
            self.event("question_refused", reason=scr.reason)
            self.transmit(self.cfg["regulatory"]["content"]["refuse_message"], reason="refusal")
            return
        msgs = [{"role": "system", "content": self.system_prompt}] + self.history + \
               [{"role": "user", "content": text}]
        w0 = time.monotonic()
        try:
            raw = self.llm.chat(msgs)
        except Exception as e:
            self.event("llm_error", error=str(e)[:300])
            self.transmit("Sorry, the AI server is not reachable right now.", reason="llm error")
            return
        llm_s = time.monotonic() - w0
        clean = textproc.strip_markdown(raw)
        clean = textproc.limit_length(clean, self.cfg["reply"]["max_words"], self.cfg["reply"]["max_sentences"])
        clean, notes = self.policy.clean_answer(clean)
        self.event("answer", raw=raw[:500], spoken=clean, llm_s=round(llm_s, 2), notes=notes)
        n = int(self.cfg["llm"].get("history_turns", 0)) * 2
        if n:
            self.history = (self.history + [{"role": "user", "content": text},
                                            {"role": "assistant", "content": clean}])[-n:]
        self.transmit(clean, reason="answer")

    # ------------------------------------------------------------------ control
    def set_ai(self, on: bool, announce: str | None = None):
        self.ai_enabled = on
        self.history = []
        now = self.io.now()
        self.last_ai_use = self.last_control = now
        if announce:
            # turning off ends the communication -> always ID (97.119(a) / 90.425(a))
            self.transmit(announce, force_id=not on)

    def handle_command(self, action: str, seq: str):
        self.event("dtmf_command", action=action, seq=seq if not self.cmds.pin else "<pin>" + seq[len(self.cmds.pin):])
        if action in ("bad_pin", "unknown"):
            return  # stay silent for unauthorised / unknown sequences
        self.last_control = self.io.now()
        st = self.cfg["station"]
        if action == "kill":
            self.killed = True
            self.ai_enabled = False
            self.ptt.unkey()
            self.event("killed", note="TX inhibited until unkill code or restart")
        elif action == "unkill":
            self.killed = False
            self.transmit("Transmitter re-enabled. AI assistant is off.", force_id=True)
        elif self.killed:
            self.event("ignored_while_killed", action=action)
        elif action == "ai_on":
            self.set_ai(True, announce=self.on_announcement())
        elif action == "ai_off":
            self.set_ai(False, announce="AI assistant off.")
        elif action == "help":
            self.transmit(self.help_text())
        elif action == "status":
            model = getattr(self.llm, "model", "unknown")
            self.transmit(f"AI assistant is {'on' if self.ai_enabled else 'off'}. Model {model.split(':')[0]}.")
        elif action == "id":
            self.transmit("", force_id=True, reason="requested")

    def on_announcement(self) -> str:
        st, reg = self.cfg["station"], self.cfg["regulatory"]
        parts = []
        if st.get("greeting"):
            parts.append(st["greeting"].format(**st))
        else:
            parts.append(f"AI assistant on.")
        if reg["control"].get("announce_ai"):
            parts.append("You are talking to an automated A I, not a person. Answers may be wrong.")
        parts.append("Key up, ask one short question, then release.")
        return " ".join(parts)

    def help_text(self) -> str:
        names = {"ai_on": "A I on", "ai_off": "A I off", "kill": "transmitter kill", "unkill": "transmitter enable",
                 "help": "help", "status": "status", "id": "station I D"}
        spoken = []
        for code, act in self.cfg["dtmf"]["codes"].items():
            if act in ("kill", "unkill"):
                continue  # don't advertise control-operator codes on air
            spoken.append(f"{' '.join('star' if c == '*' else ('pound' if c == '#' else c) for c in str(code))}, "
                          f"{names.get(act, act)}")
        pin = " after your PIN" if self.cmds.pin else ""
        return "DTMF codes" + pin + ": " + ". ".join(spoken) + "."

    # ------------------------------------------------------------------ transmit
    def channel_clear(self) -> bool:
        tx = self.cfg["tx"]
        need = max(1, int(tx["busy_check_ms"] / 1000 / self.block_s))
        deadline = self.io.now() + float(tx["busy_wait_max_s"])
        self.io.flush()
        clear = 0
        while self.io.now() < deadline:
            b = self.io.read()
            if b is None:
                return True
            cos = self.cos.read() if self.cos else None
            injected = getattr(self.io, "busy_injector", None)
            busy = injected(self.io.now()) if injected else self.squelch.busy_now(b, cos)
            clear = 0 if busy else clear + 1
            if clear >= need:
                return True
        return False

    def build_segments(self, text: str, with_id: bool) -> list[np.ndarray]:
        segs = []
        if text:
            for ch in textproc.chunk_text(text, int(self.cfg["tts"].get("chunk_chars", 220))):
                segs.append(self.tts.synth(ch, self.rate))
        if with_id:
            idc = self.cfg["regulatory"]["id"]
            if idc["mode"] in ("voice", "both"):
                segs.append(self.tts.synth(compliance.id_text(self.cfg), self.rate))
            if idc["mode"] in ("cw", "both"):
                segs.append(tones.silence(0.2, self.rate))
                segs.append(tones.cw(str(self.cfg["station"]["callsign"]), wpm=idc["cw_wpm"],
                                     freq=idc["cw_freq_hz"], rate=self.rate, amp=float(idc["cw_level"])))
        return [s for s in segs if len(s)]

    def plan_periods(self, segs: list[np.ndarray]) -> list[np.ndarray]:
        """Pack segments into TX periods no longer than max_tx_s (time-out timer)."""
        ptt = self.cfg["ptt"]
        overhead = float(ptt["pre_key_s"]) + float(ptt["tail_s"]) + float(ptt.get("vox_lead_s", 0)) + 0.3
        limit = int(self.rate * max(3.0, float(self.cfg["tx"]["max_tx_s"]) - overhead))
        gap = tones.silence(0.25, self.rate)
        periods, cur = [], []
        cur_len = 0
        for s in segs:
            pieces = [s[i:i + limit] for i in range(0, len(s), limit)]
            for p in pieces:
                if cur and cur_len + len(gap) + len(p) > limit:
                    periods.append(np.concatenate(cur))
                    cur, cur_len = [], 0
                if cur:
                    cur.append(gap)
                    cur_len += len(gap)
                cur.append(p)
                cur_len += len(p)
        if cur:
            periods.append(np.concatenate(cur))
        return periods

    def transmit(self, text: str, force_id: bool = False, reason: str = "", courtesy: bool = True):
        if self.killed:
            self.event("tx_suppressed", reason="killed")
            return
        dec = self.idt.for_transmission()
        with_id = force_id or dec.needed
        segs = self.build_segments(text, with_id)
        if not segs:
            return
        periods = self.plan_periods(segs)
        ptt, tx = self.cfg["ptt"], self.cfg["tx"]
        gain = float(self.cfg["audio"]["tx_gain"])
        sent_all, sent = True, 0
        for i, audio in enumerate(periods):
            if not self.channel_clear():
                self.event("tx_aborted", reason="channel busy", period=i + 1, of=len(periods))
                sent_all = False
                break
            last = i == len(periods) - 1
            lead = []
            if ptt["method"] == "vox" and float(ptt.get("vox_lead_s", 0)) > 0:
                f = float(ptt.get("vox_lead_tone_hz", 0))
                n = float(ptt["vox_lead_s"])
                lead.append(tones._tone(f, n, self.rate, 0.15) if f > 0 else tones.silence(n, self.rate))
            tail = [tones.courtesy(tx["courtesy_tone"], self.rate)] if (last and courtesy) else []
            out = np.concatenate(lead + [audio * gain] + [t * gain for t in tail])
            self.ptt.key()
            self.io.wait(float(ptt["pre_key_s"]))
            self.io.play(out, label=(reason or "tx").replace(" ", "-"))
            self.io.wait(float(ptt["tail_s"]))
            self.ptt.unkey()
            sent += 1
            self.event("tx", reason=reason or "reply", period=i + 1, of=len(periods),
                       seconds=round(len(out) / self.rate + float(ptt["pre_key_s"]) + float(ptt["tail_s"]), 2),
                       with_id=with_id and last, text=text[:200] if i == 0 else "")
            if not last:
                self.io.wait(float(tx["chunk_gap_s"]))
        # a forced (e.g. end-of-communication) ID that could not be sent stays pending
        if sent:
            self.idt.note_tx(included_id=with_id and sent_all)
        self.squelch.reset()
        self.dtmf.reset()
        self._over, self._over_digits = [], []

    def shutdown(self):
        try:
            if self.idt.tx_since_id and not self.killed:
                self.transmit("", force_id=True, reason="shutdown", courtesy=False)
        finally:
            self.ptt.unkey()
            self.event("stop")
