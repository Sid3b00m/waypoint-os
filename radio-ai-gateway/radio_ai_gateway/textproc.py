"""Make LLM output safe and short for voice over radio."""
from __future__ import annotations

import re

_DEFAULT_PROFANITY = {
    "fuck", "fucking", "fucker", "shit", "shitty", "bullshit", "bitch", "bastard", "asshole",
    "dick", "cunt", "motherfucker", "damn", "goddamn", "piss", "cock", "pussy", "whore", "slut",
}

_THINK = re.compile(r"<think>.*?</think>", re.S | re.I)
_CODE = re.compile(r"```.*?```", re.S)
_LINK = re.compile(r"\[([^\]]+)\]\([^)]+\)")
_URL = re.compile(r"https?://\S+")
_MD = re.compile(r"[*_`#>|~]+")
_BULLET = re.compile(r"^\s*([-+•]|\d+[.)])\s+", re.M)
_EMOJI = re.compile("[\U0001F000-\U0001FAFF\u2600-\u27BF\uFE0F]")
_SENT = re.compile(r"(?<=[.!?])\s+")

_SPOKEN = {
    "°F": " degrees Fahrenheit", "°C": " degrees Celsius", "°": " degrees", "%": " percent",
    "&": " and ", " w/ ": " with ", "e.g.": "for example", "i.e.": "that is", "approx.": "about",
}


def strip_markdown(text: str) -> str:
    text = _THINK.sub(" ", text)
    text = _CODE.sub(" ", text)
    text = _LINK.sub(r"\1", text)
    text = _URL.sub("a web link", text)
    text = _BULLET.sub("", text)
    text = _MD.sub("", text)
    text = _EMOJI.sub("", text)
    for k, v in _SPOKEN.items():
        text = text.replace(k, v)
    text = re.sub(r"\s*\n+\s*", ". ", text)
    text = re.sub(r"\.\s*\.", ".", text)
    return re.sub(r"\s{2,}", " ", text).strip(" .") + ("." if text.strip() else "")


def limit_length(text: str, max_words: int = 60, max_sentences: int = 4) -> str:
    sents = [s for s in _SENT.split(text) if s.strip()]
    out, words = [], 0
    for s in sents[:max_sentences]:
        n = len(s.split())
        if words + n > max_words:
            if not out:  # one very long sentence: hard cut
                out.append(" ".join(s.split()[:max_words]).rstrip(",;:") + ".")
            break
        out.append(s)
        words += n
    return " ".join(out).strip()


def filter_profanity(text: str, extra: list[str] | None = None, replacement: str = "") -> tuple[str, int]:
    words = _DEFAULT_PROFANITY | {w.lower() for w in (extra or [])}
    count = 0

    def sub(m):
        nonlocal count
        if m.group(0).lower() in words:
            count += 1
            return replacement
        return m.group(0)

    out = re.sub(r"[A-Za-z']+", sub, text)
    return re.sub(r"\s{2,}", " ", out).strip(), count


def contains_any(text: str, phrases: list[str]) -> str | None:
    low = f" {text.lower()} "
    for p in phrases:
        if re.search(r"\b" + re.escape(p.lower()) + r"\b", low):
            return p
    return None


def chunk_text(text: str, max_chars: int = 220) -> list[str]:
    """Split into TTS chunks on sentence boundaries (keeps each Piper call small)."""
    chunks, cur = [], ""
    for s in _SENT.split(text):
        if cur and len(cur) + len(s) + 1 > max_chars:
            chunks.append(cur)
            cur = s
        else:
            cur = f"{cur} {s}".strip()
    if cur:
        chunks.append(cur)
    return chunks


PHONETIC = {
    "A": "Alfa", "B": "Bravo", "C": "Charlie", "D": "Delta", "E": "Echo", "F": "Foxtrot", "G": "Golf",
    "H": "Hotel", "I": "India", "J": "Juliett", "K": "Kilo", "L": "Lima", "M": "Mike", "N": "November",
    "O": "Oscar", "P": "Papa", "Q": "Quebec", "R": "Romeo", "S": "Sierra", "T": "Tango", "U": "Uniform",
    "V": "Victor", "W": "Whiskey", "X": "X-ray", "Y": "Yankee", "Z": "Zulu", "0": "zero", "1": "one",
    "2": "two", "3": "three", "4": "four", "5": "five", "6": "six", "7": "seven", "8": "eight",
    "9": "niner", "/": "stroke",
}


def phonetic(callsign: str) -> str:
    return " ".join(PHONETIC.get(c, c) for c in callsign.upper() if not c.isspace())
