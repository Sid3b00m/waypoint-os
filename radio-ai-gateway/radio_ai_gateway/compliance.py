"""Regulatory behaviour for the ham (Part 97) and business (Part 90) profiles.

Station ID logic, content policy and the radio-specific system prompt live here so the
gateway loop stays rule-agnostic. Intervals come from config and are validated in
config.validate() against 47 CFR 97.119(a) (10 min) and 90.425(a) (15 min).
"""
from __future__ import annotations

import time
from dataclasses import dataclass

from . import textproc


@dataclass
class IdDecision:
    needed: bool
    reason: str = ""


class IdTimer:
    """Tracks when the station last identified and when it must next.

    * every_transmission: ID at the end of every AI transmission.
    * interval: never let more than (interval_s - margin_s) pass between IDs while active.
    * on_session_end: ID once when the exchange ends (AI turned off, or quiet for session_idle_s)
      if the station has transmitted since its last ID.
    """

    def __init__(self, cfg: dict, clock=time.monotonic):
        self.c = cfg
        self.clock = clock
        self.last_id: float | None = None
        self.last_tx: float | None = None
        self.tx_since_id = False

    @property
    def limit(self) -> float:
        return max(30.0, float(self.c["interval_s"]) - float(self.c["margin_s"]))

    def note_tx(self, included_id: bool):
        now = self.clock()
        self.last_tx = now
        if included_id:
            self.last_id = now
            self.tx_since_id = False
        else:
            self.tx_since_id = True

    def for_transmission(self) -> IdDecision:
        """Should the transmission we are about to send end with an ID?"""
        now = self.clock()
        if self.c.get("every_transmission"):
            return IdDecision(True, "end of exchange")
        if self.last_id is None:
            return IdDecision(True, "first transmission")
        if now - self.last_id >= self.limit - 60:  # will be due within a minute anyway
            return IdDecision(True, "interval")
        return IdDecision(False)

    def periodic(self) -> IdDecision:
        """Called from the idle loop: interval or session-end ID with no AI reply pending."""
        if not self.tx_since_id or self.last_tx is None:
            return IdDecision(False)
        now = self.clock()
        if self.last_id is not None and now - self.last_id >= self.limit:
            return IdDecision(True, "interval")
        if self.last_id is None and now - self.last_tx >= self.limit:
            return IdDecision(True, "interval")
        if self.c.get("on_session_end") and now - self.last_tx >= float(self.c["session_idle_s"]):
            return IdDecision(True, "end of communication")
        return IdDecision(False)


def id_text(cfg: dict) -> str:
    st, idc = cfg["station"], cfg["regulatory"]["id"]
    call = str(st["callsign"]).upper()
    spoken = textproc.phonetic(call) if idc.get("phonetic") else call
    tmpl = idc.get("voice_template") or "{callsign}."
    return tmpl.format(callsign=spoken, callsign_plain=call, company=st.get("company_name", ""),
                       assistant=st.get("assistant_name", ""), operator=st.get("control_operator", ""))


def build_system_prompt(cfg: dict) -> str:
    st, reg, rep = cfg["station"], cfg["regulatory"], cfg["reply"]
    base = (
        f"You are {st.get('assistant_name') or 'a radio assistant'}, answering questions spoken over a "
        f"two-way radio. Your reply is converted to speech and transmitted, so: answer in at most "
        f"{rep['max_sentences']} short sentences and {rep['max_words']} words; plain spoken English only; "
        "no markdown, lists, headings, emoji, URLs or code; spell out numbers and units naturally; "
        "if you are unsure, say so briefly. Never claim to be a human. "
        "The speech-to-text may contain errors; if the question is unclear, ask the caller to repeat it."
    )
    parts = [base]
    if reg.get("system_prompt"):
        parts.append(reg["system_prompt"].format(**{k: v for k, v in st.items()}))
    topics = reg["content"].get("allowed_topics") or []
    if topics:
        parts.append("Only help with these topics: " + ", ".join(topics) +
                     ". Politely decline anything else in one sentence.")
    if cfg["llm"].get("system_prompt_extra"):
        parts.append(cfg["llm"]["system_prompt_extra"])
    return "\n".join(parts)


@dataclass
class Screen:
    allowed: bool
    reason: str = ""


class ContentPolicy:
    def __init__(self, cfg: dict):
        self.c = cfg["regulatory"]["content"]

    def screen_question(self, text: str) -> Screen:
        if self.c.get("block_business"):
            hit = textproc.contains_any(text, self.c.get("business_phrases") or [])
            if hit:
                return Screen(False, f"business/pecuniary content ('{hit}')")
        return Screen(True)

    def clean_answer(self, text: str) -> tuple[str, list[str]]:
        notes = []
        if self.c.get("profanity_filter"):
            text, n = textproc.filter_profanity(text, self.c.get("extra_profanity"))
            if n:
                notes.append(f"removed {n} profane word(s)")
        if self.c.get("block_business"):
            hit = textproc.contains_any(text, self.c.get("business_phrases") or [])
            if hit:
                notes.append(f"answer blocked: business content ('{hit}')")
                return self.c["refuse_message"], notes
        return text, notes
