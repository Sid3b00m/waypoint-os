from radio_ai_gateway import textproc


def test_strip_markdown_and_think():
    raw = "<think>internal</think>**Boil** water:\n- 1 minute\n- [CDC](https://cdc.gov) says so 😀"
    out = textproc.strip_markdown(raw)
    assert "*" not in out and "think" not in out and "http" not in out and "😀" not in out
    assert "Boil water" in out and "CDC says so" in out


def test_limit_length():
    text = "One two three. Four five six. Seven eight nine. Ten eleven twelve. Thirteen."
    assert textproc.limit_length(text, max_words=7, max_sentences=4) == "One two three. Four five six."
    assert textproc.limit_length("word " * 100, max_words=5).count(" ") == 4


def test_profanity_filter():
    out, n = textproc.filter_profanity("well damn that is a shitty knot")
    assert n == 2 and "damn" not in out and "shitty" not in out


def test_chunking_and_phonetic():
    chunks = textproc.chunk_text("A" * 150 + ". " + "B" * 150 + ".", max_chars=200)
    assert len(chunks) == 2
    assert textproc.phonetic("K5TST") == "Kilo five Tango Sierra Tango"
