"""LLM clients: Ollama (/api/chat), OpenAI-compatible (/v1/chat/completions), and a mock.

Several endpoints can be listed; they are tried in order (e.g. Ollama on one box, AI box as backup).
"""
from __future__ import annotations

import logging
import os
import time

import requests

log = logging.getLogger(__name__)


class LLMError(RuntimeError):
    pass


class MockLLM:
    """Deterministic offline stand-in for tests and demos."""
    ANSWERS = {
        "water": "Boil water at a rolling boil for one minute, or three minutes above six thousand five "
                 "hundred feet. Let it cool before drinking.",
        "fire": "Start with dry tinder, add pencil-thin kindling, then larger fuel. Leave gaps so air can flow.",
        "weather": "I don't have live weather data offline. Check a NOAA weather radio channel.",
        "knot": "A bowline makes a fixed loop that won't slip and is easy to untie after loading.",
    }

    def __init__(self, cfg: dict):
        self.model = "mock"

    def chat(self, messages: list[dict]) -> str:
        q = messages[-1]["content"].lower()
        for k, v in self.ANSWERS.items():
            if k in q:
                return v
        return f"**Mock answer:** I heard you ask: {messages[-1]['content'].strip()} That is all I know offline."


class HTTPChat:
    def __init__(self, cfg: dict):
        self.cfg = cfg
        self.provider = cfg["provider"]
        self.endpoints = cfg["endpoints"]
        self.timeout = float(cfg.get("timeout_s", 45))
        key_env = cfg.get("api_key_env") or ""
        self.api_key = os.environ.get(key_env, "") if key_env else ""
        self.model = self.endpoints[0]["model"]

    def _ollama(self, ep: dict, messages):
        body = {"model": ep["model"], "messages": messages, "stream": False,
                "options": {"temperature": self.cfg["temperature"], "num_predict": self.cfg["max_tokens"]}}
        if self.cfg.get("think") is not None:
            body["think"] = bool(self.cfg["think"])   # qwen3 etc: skip <think> to save time
        r = requests.post(ep["url"].rstrip("/") + "/api/chat", json=body, timeout=self.timeout)
        if r.status_code == 400 and "think" in r.text:  # older Ollama / model without thinking
            body.pop("think", None)
            r = requests.post(ep["url"].rstrip("/") + "/api/chat", json=body, timeout=self.timeout)
        r.raise_for_status()
        return r.json()["message"]["content"]

    def _openai(self, ep: dict, messages):
        url = ep["url"].rstrip("/")
        if not url.endswith("/v1"):
            url += "/v1"
        headers = {"Authorization": f"Bearer {ep.get('api_key') or self.api_key}"} if (ep.get("api_key") or self.api_key) else {}
        body = {"model": ep["model"], "messages": messages, "temperature": self.cfg["temperature"],
                "max_tokens": self.cfg["max_tokens"]}
        r = requests.post(url + "/chat/completions", json=body, headers=headers, timeout=self.timeout)
        r.raise_for_status()
        return r.json()["choices"][0]["message"]["content"]

    def chat(self, messages: list[dict]) -> str:
        errs = []
        for ep in self.endpoints:
            t0 = time.monotonic()
            try:
                fn = self._ollama if (ep.get("provider") or self.provider) == "ollama" else self._openai
                out = fn(ep, messages)
                self.model = ep["model"]
                log.info("LLM %s %s answered in %.1fs", ep["url"], ep["model"], time.monotonic() - t0)
                return out
            except Exception as e:  # try the next endpoint
                errs.append(f"{ep['url']}: {e}")
                log.warning("LLM endpoint failed: %s: %s", ep["url"], e)
        raise LLMError("; ".join(errs))

    def probe(self) -> list[tuple[str, str]]:
        res = []
        for ep in self.endpoints:
            prov = ep.get("provider") or self.provider
            path = "/api/tags" if prov == "ollama" else "/v1/models"
            try:
                r = requests.get(ep["url"].rstrip("/") + path, timeout=5)
                res.append((ep["url"], f"HTTP {r.status_code}"))
            except Exception as e:
                res.append((ep["url"], f"unreachable ({type(e).__name__})"))
        return res


def make_llm(cfg: dict):
    return MockLLM(cfg) if cfg["provider"] == "mock" else HTTPChat(cfg)
