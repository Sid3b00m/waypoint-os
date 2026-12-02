from radio_ai_gateway import tones


def test_cw_paris_timing():
    # "PARIS" = 43 units without the trailing word space; at 20 WPM one unit = 60 ms
    x = tones.cw("PARIS", wpm=20, rate=8000)
    assert abs(len(x) / 8000 - 43 * 0.06) < 0.01
