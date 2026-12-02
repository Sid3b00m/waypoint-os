import pytest

from radio_ai_gateway.compliance import ContentPolicy, IdTimer, id_text
from radio_ai_gateway.config import ConfigError, validate


class Clock:
    def __init__(self):
        self.t = 0.0

    def __call__(self):
        return self.t


def test_profiles_differ_where_the_rules_differ(make_cfg):
    ham, biz = make_cfg("ham"), make_cfg("business")
    assert ham["regulatory"]["id"]["interval_s"] == 600      # 97.119(a)
    assert biz["regulatory"]["id"]["interval_s"] == 900      # 90.425(a)
    assert ham["regulatory"]["content"]["block_business"] is True
    assert biz["regulatory"]["content"]["block_business"] is False
    assert ham["regulatory"]["control"]["require_control_operator"] is True
    assert validate(ham) == [] or all("N0CALL" not in w for w in validate(ham))


def test_ham_rejects_long_id_interval_and_fast_cw(make_cfg):
    with pytest.raises(ConfigError):
        validate(make_cfg("ham", regulatory__id__interval_s=900))
    with pytest.raises(ConfigError):
        validate(make_cfg("ham", regulatory__id__mode="cw", regulatory__id__cw_wpm=25))


def test_business_rejects_30min_and_bad_cw(make_cfg):
    with pytest.raises(ConfigError):
        validate(make_cfg("business", regulatory__id__interval_s=1800))
    with pytest.raises(ConfigError):
        validate(make_cfg("business", regulatory__id__mode="cw", regulatory__id__cw_wpm=15))
    with pytest.raises(ConfigError):
        validate(make_cfg("business", regulatory__id__mode="cw", regulatory__id__cw_freq_hz=2500))


def test_business_frequency_must_be_licensed(make_cfg):
    cfg = make_cfg("business", **{"regulatory__frequency__mhz": "462.125",
                                  "regulatory__frequency__licensed_mhz": "[451.125, 456.125]"})
    with pytest.raises(ConfigError):
        validate(cfg)
    cfg["regulatory"]["frequency"]["mhz"] = 451.125
    validate(cfg)


def test_ham_id_every_transmission(make_cfg):
    clk = Clock()
    t = IdTimer(make_cfg("ham")["regulatory"]["id"], clock=clk)
    assert t.for_transmission().needed


def test_business_id_interval_and_session_end(make_cfg):
    clk = Clock()
    c = make_cfg("business")["regulatory"]["id"]
    t = IdTimer(c, clock=clk)
    assert t.for_transmission().needed          # first transmission IDs
    t.note_tx(included_id=True)
    clk.t = 30
    assert not t.for_transmission().needed
    t.note_tx(included_id=False)
    clk.t = 30 + c["session_idle_s"] + 1
    d = t.periodic()
    assert d.needed and d.reason == "end of communication"
    # continuous activity: interval forces an ID before 15 minutes
    t2 = IdTimer({**c, "on_session_end": False}, clock=clk)
    clk.t = 0
    t2.note_tx(included_id=True)
    for s in range(20, 900, 20):
        clk.t = s
        t2.note_tx(included_id=False)
        if t2.periodic().needed:
            assert s <= 900 - c["margin_s"]
            break
    else:
        pytest.fail("no interval ID within 15 minutes")


def test_id_text(make_cfg):
    assert "Kilo five Tango Sierra Tango" in id_text(make_cfg("ham"))
    biz = make_cfg("business", station__company_name="Acme", station__callsign="WQAB123")
    assert id_text(biz) == "Acme radio, WQAB123."


def test_ham_content_policy(make_cfg):
    p = ContentPolicy(make_cfg("ham"))
    assert not p.screen_question("give me a price quote for my customer").allowed
    assert p.screen_question("how do I tie a bowline").allowed
    assert ContentPolicy(make_cfg("business")).screen_question("price quote for my customer").allowed
