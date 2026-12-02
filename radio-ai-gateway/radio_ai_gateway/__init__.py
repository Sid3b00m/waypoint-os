"""radio-ai-gateway: talk to a local AI assistant over a two-way radio.

Pipeline: RX audio -> squelch/COS -> DTMF control + faster-whisper STT -> LLM
(Ollama / OpenAI-compatible / mock) -> radio-safe text -> Piper TTS -> PTT + TX audio.
"""
__version__ = "0.1.0"
