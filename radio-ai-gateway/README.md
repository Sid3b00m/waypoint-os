# radio-ai-gateway

Ask a local AI questions over a two-way radio. You key up and ask, and it answers on the air.

```
 radio speaker/RX audio ──► USB sound card ──► squelch (audio level or COS line)
                                                 │
                         DTMF? ──yes──► command (AI on/off, kill, help, status, ID)
                                                 │ no, and AI is on
                                                 ▼
                         faster-whisper (English STT, offline)
                                                 ▼
                 content policy (profile) ──► LLM: Ollama / OpenAI-compatible / mock
                                                 ▼
               strip markdown, cap length, profanity filter, chunk
                                                 ▼
          Piper TTS (+ voice and/or CW station ID per profile, courtesy tone)
                                                 ▼
     channel-busy check ──► PTT (AIOC / serial RTS-DTR / CM108 GPIO / Pi GPIO / VOX)
                        ──► TX audio, split into periods shorter than the radio's time-out timer
```

* **The main targets are cheap amateur HTs** (Baofeng UV-5R, UV-82, BF-F8HP, UV-K5, Retevis,
  TIDRADIO, Radioddity and others with a Kenwood-style K1 jack) and amateur mobiles (Yaesu, Icom,
  Kenwood). The Motorola XPR 5550e is supported as an optional preset.
* **There are two regulatory profiles:** `profiles/ham.yaml` (FCC Part 97) and `profiles/business.yaml`
  (FCC Part 90 Industrial/Business Pool, such as licensed commercial UHF).
* **Everything runs locally:** STT, TTS and DTMF. The LLM is your Ollama box. AI mode is **off at
  startup** and is turned on by DTMF.
* **It runs without a radio:** `--sim` feeds WAV files in and writes the transmissions out as WAV files.

This is a clean-room implementation inspired by [ChatRF](https://github.com/zisispolychronidis/ChatRF)
(GPL-3.0), [HamAI](https://github.com/R2DMD/hamai) and
[ak6mj-simplex-voice-ai](https://github.com/bbarclay7/ak6mj-simplex-voice-ai). No code was copied
from them. A reference clone of ChatRF sits in `reference/` (excluded from the package and image,
and it keeps its own GPL-3.0 license). This project is MIT licensed.

**Piper is a separate program.** Piper TTS (`piper-tts`) is GPL-3.0-or-later, so the gateway never
imports it: it runs the `piper` command as a subprocess (like espeak-ng) and reads back a WAV file.
The Docker image installs Piper into its own virtualenv at `/opt/piper` and sets `PIPER_BIN`. If Piper
or the voice is missing, the gateway falls back to espeak-ng (set `tts.fallback: none` to make that an
error instead).

---

## Quick start (no radio)

```bash
python3 -m venv .venv && . .venv/bin/activate
pip install -e .            # or: pip install -r requirements.txt
python3 -m venv .piper && .piper/bin/pip install -r requirements-piper.txt   # Piper, kept separate
export PIPER_BIN=$PWD/.piper/bin/piper PIPER_PYTHON=$PWD/.piper/bin/python
tools/download_models.sh    # Piper en_US-lessac-medium + faster-whisper base.en (one time)
python tools/make_test_audio.py   # test questions (Piper "ryan" voice through a fake FM channel) + DTMF
F=tests/fixtures
radio-ai-gateway run -c config.sim.yaml --sim $F/dtmf_ai_on.wav $F/q_water.wav $F/q_business.wav $F/dtmf_ai_off.wav
ls out/sim/       # tx_001_tx.wav, tx_002_answer.wav, ... exactly what would have been transmitted
python -m pytest  # 30 tests
```

`config.sim.yaml` uses `llm.provider: mock`. To use a real Ollama, add `--set llm.provider=ollama`
(it then uses the endpoints in the config).

## On the air (step by step)

1. Copy `config.example.yaml` to `config.yaml`. Set `profile`, `hardware`, `station.callsign` and a
   `dtmf.pin`.
2. Run `radio-ai-gateway devices` to find the sound card name and check for an AIOC or CM108 hidraw
   device, then put the name in `audio.input_device`/`output_device` (a substring is fine).
3. Run `radio-ai-gateway check -c config.yaml`. It validates the config against the profile rules,
   prints the ID text and the system prompt, and probes the LLM endpoints.
4. **Use a dummy load** and run `radio-ai-gateway ptt-test -c config.yaml --seconds 1` to confirm PTT
   keys and unkeys.
5. Set the levels (see "Setting audio levels"), then run
   `radio-ai-gateway say -c config.yaml "Testing one two three" --id -o t.wav` and listen to it on a
   second radio.
6. Run `radio-ai-gateway run -c config.yaml` (or use the systemd or Docker setup below). From another
   radio, send your PIN plus `*11` to turn AI on, ask a question, then send `*10` to turn it off.

---

## Hardware

### Supported interfaces (choose a preset in `hardware/`)

| Preset | Interface | PTT | Squelch / COS | Notes |
|---|---|---|---|---|
| `baofeng-aioc.yaml` | **AIOC** (All-In-One-Cable). Plugs straight into the K1 jack | virtual serial: DTR=1 and RTS=0 (`aioc`), or CM108 HID (`cm108`) | audio level | Cheapest and tidiest for HTs. Shows up as a USB sound card plus `/dev/ttyACM0` |
| `baofeng-digirig.yaml` | **Digirig Mobile** with the Digirig Baofeng/Kenwood K1 cable | serial RTS (`/dev/ttyUSB0`) | audio level | Solid and widely used |
| `cm108-generic.yaml` | CM108/CM119 interfaces (DMK URI, RA-35/40, RIM, DIY "CM108 mod" fobs) | CM108 GPIO3 via `/dev/hidraw*` | audio level, or a CM108 input (experimental) | Best for mobiles with a data or accessory port |
| `signalink.yaml` | SignaLink USB and other audio-keyed interfaces | interface keys itself on audio | audio level | Sends a lead-in so the first word isn't clipped. Set DLY short |
| `generic-vox.yaml` | **Any sound card plus the radio's own VOX** | VOX (lead-in tone) | audio level | Fallback that needs no PTT wiring |
| `rpi-gpio.yaml` | Raspberry Pi GPIO, a transistor or opto to PTT | libgpiod line | audio level, or a GPIO COS input | |
| `motorola-xpr.yaml` | Motorola XPR 5550e rear 26-pin accessory connector | serial RTS to pin 17 | serial CTS from pin 21 (programmed as channel activity) | Optional. See the Motorola section |

PTT methods: `vox`, `serial_rts`, `serial_dtr`, `aioc`, `cm108`, `rpi_gpio`, `none`.
COS sources: `audio`, `serial_cts`, `serial_dcd`, `serial_dsr`, `cm108`, `gpio`, `always`.

### Kenwood K1 two-pin jack (Baofeng and most amateur HTs)

The K1 connector is a 3.5 mm plug and a 2.5 mm plug at a fixed spacing. On Baofeng and Kenwood-style
HTs, **the 3.5 mm plug normally carries speaker audio out and the 2.5 mm plug carries mic in, with PTT
made by grounding through the mic and sleeve circuit.** Exact pin use varies by model. The UV-K5 also
programs through this jack. **Verify the pinout for your model, or better, buy a ready-made
AIOC or Digirig K1 cable instead of wiring one.**

### Baofeng and cheap-HT quirks (the presets already account for these)

* **No COS output.** HTs don't expose a carrier or squelch line, so the gateway detects squelch from
  audio level. Run the radio with its squelch closed (Baofeng `SQL` 3 to 5) so the line is silent until
  a signal opens it. Then set `squelch.open_threshold_db` and `close_threshold_db` about 6 dB apart,
  above the idle level.
* **Speaker output depends on the volume knob.** Set the volume to about 40%, calibrate, then tape the
  knob. If someone turns it, the squelch thresholds and STT quality change.
* **The TX mic input is very hot.** Start with `audio.tx_gain` at 0.2 to 0.3 and the OS mixer low.
  Over-deviation sounds distorted and splatters onto adjacent channels.
* **The radio needs time before audio starts.** Use `ptt.pre_key_s` of 0.3 to 0.5 s; the Baofeng presets
  use 0.45 s. If the *receiving* radios have battery saver on, they wake late and miss the first
  syllable. Keep pre-key at 0.5 s or more, or turn battery saver off on them.
* **Battery saver (`SAVE`) on the gateway radio** makes it slow to open on incoming signals. Turn it
  **off**.
* **Squelch tail.** The noise burst when the other station unkeys gets trimmed (`trim_tail_ms`).
  Turning on `STE` (squelch tail elimination) on all radios helps too.
* **Time-out timer (`TOT`).** Baofeng's default is 60 s. `tx.max_tx_s` (45 s on HT presets) splits
  long answers into several shorter transmissions with a pause between them, and the ID goes at the
  end of the last one. Always keep it below the radio's TOT.
* **Also turn off** `VOX` (unless you use the VOX preset), `TDR` dual-watch (so it can't transmit on
  the other channel), `ROGER` beep and DTMF side-tone.
* **RF feedback into USB audio.** HTs right next to a computer pick up RF in the USB and audio leads,
  which causes hum, buzz, a locked-up sound card or PTT that won't release. Fixes: clip-on ferrites
  (mix 31) at both ends of the USB and K1 cables, an external antenna away from the computer, low
  power, a short USB cable, and a powered hub. Test on a dummy load first.
* **Low-cost HTs get warm** on long duty cycles. Keep answers short (`reply.max_words`) and use LOW
  power or a mobile for a permanent node.

### Setting audio levels

1. **RX:** have another radio send a steady voice. Run with `-v` and watch the levels in the logs, or
   use `arecord -D plughw:N -f S16_LE -r 48000 -d 5 t.wav`. Aim for speech peaks around -12 dBFS
   with no clipping, and set `squelch.open_threshold_db` about 10 dB above idle.
2. **TX:** run `radio-ai-gateway say "This is a level test" -o t.wav`, play it through the
   gateway, and listen on another radio. Raise `audio.tx_gain` until it's as loud as a normal mic
   user, then back off a little. Check deviation on a service monitor or SDR if you have one (about
   2.5 kHz peak on 12.5 kHz narrowband channels, about 5 kHz on 25 kHz ham FM).

### Amateur mobiles (Yaesu, Icom, Kenwood)

Most have a 6-pin mini-DIN "DATA" port with fixed-level RX audio, TX audio in, PTT and often
**SQL/BUSY (COS)**. With a CM108 interface or Digirig plus a data cable, set `squelch.source` to a hard
COS input if one is available. Set the data port to 1200 baud / 9600 baud fixed level per the radio's
manual.

### Motorola XPR 5550e (optional)

Pin functions below come from Motorola Table 3-1, "Rear Accessory Connector Pin Functions"
(MOTOTRBO mobile installation guide, doc 6816814H01, March 2009). **Verify them against the Motorola
accessory connector documentation for your radio and your CPS programming before you wire anything.**

| Pin | Function | Use |
|---|---|---|
| 14 | Rx Audio, fixed level (about 330 mVrms at 1 kHz deviation, independent of volume; flat or de-emphasized set in CPS) | to sound card input (pad if needed) |
| 11 | Tx Audio, rear mic input (80 mVrms nominal for 60% deviation; 560 Ω AC) | from sound card output through about a 20 to 30 dB pad |
| 12 | Audio ground | audio return |
| 17 | GP5-1 PTT, 5 V GPIO (pulling to ground keys the radio and selects the rear mic) | NPN or opto from serial RTS / CM108 GPIO / Pi GPIO |
| 21 | GP5-3, 5 V GPIO, can be programmed in CPS as Channel Activity | COS via opto to serial CTS / CM108 input |
| 16, 18 | Ground | |

**DMR:** through the accessory port the radio does its own vocoding, so the gateway sees analog audio
on both analog and digital channels. Analog channels are the simplest and are proven. On DMR digital
channels it should still work through the port, but expect extra latency (raise `pre_key_s` to about
0.5 s); this hasn't been verified. If you want to skip the radio entirely (for example a hotspot or
network bridge), that's a different setup: MMDVM plus DVSwitch/Analog_Bridge feeding this gateway's
audio. It isn't part of this project.

---

## DTMF control

Codes are set in `dtmf.codes`. A sequence ends with `#`, an inter-digit timeout (3 s), or an exact
match that can't be the start of a longer code. With `dtmf.pin` set, every code needs the PIN first,
for example `4821*11`. Commands run **after the caller unkeys**, and a DTMF transmission is never sent
to the AI. A wrong PIN or unknown code gets no reply.

| Default code | Action |
|---|---|
| `*11` | AI on (announces that it's an automated AI and gives brief instructions) |
| `*10` | AI off (always followed by a station ID) |
| `*0` | Spoken help (doesn't read out the kill codes) |
| `*2` | Status (AI on or off, model) |
| `*3` | Station ID now |
| `*99` | **Kill.** Transmit is blocked until `*98` or a restart (for the control operator) |
| `*98` | Re-enable transmit (AI stays off) |

AI also turns itself off after `ai.idle_timeout_min` with no questions. In the ham profile it also
turns off after `regulatory.control.auto_disable_after_min` (60) minutes without a valid PIN command
from the control operator.

DTMF decoding uses the built-in Goertzel decoder (pure numpy). `multimon-ng` decodes the same test
tones identically (see Testing). `radio-ai-gateway decode-dtmf file.wav` and `gen-dtmf "*11#"` are
included for bench work.

## LLM

```yaml
llm:
  provider: ollama            # ollama | openai | mock
  endpoints:                  # tried in order, falls over on error/timeout
    - {url: http://127.0.0.1:11434, model: llama3.2:3b}
    - {url: http://ai-box.local:11434, model: llama3.2:3b}   # optional second Ollama
    # - {url: http://host:8000, model: qwen3, provider: openai}  # vLLM / llama.cpp / LM Studio
  think: false                # sends Ollama think:false so qwen3-style models answer straight away
```

Small models (1B to 9B) work well because answers are capped at about 60 words. Pull the model on
the Ollama box first (`ollama pull llama3.2:3b`). The env vars `RAG_OLLAMA_URL` and `RAG_MODEL`
override the endpoints, which is handy in Docker.

## Profiles: what differs

| Setting | `ham` (Part 97) | `business` (Part 90 I/B Pool) |
|---|---|---|
| ID interval | 600 s, sent at about 9 min (`margin_s` 60) | 900 s, sent at about 14 min |
| ID at end of every reply | yes | no. IDs on the first transmission, at the end of the exchange (60 s quiet or AI off), and every 15 min |
| ID format | call sign plain and phonetic: "K5ABC, Kilo Five Alfa Bravo Charlie, automatic AI assistant" | "{company} radio, WQAB123." |
| CW ID limits enforced | ≤ 20 WPM | 20 to 25 WPM, tone 400 to 2000 Hz, level 40% deviation (docs) |
| Business/commercial requests | refused (keyword screen plus system prompt) | allowed, optional `allowed_topics` whitelist |
| Profanity filter | on | on |
| Control operator | required, plus PIN and auto-off after 60 min without a check-in | n/a |
| Frequency check | warns if outside ham bands | **refuses to start** if `frequency.mhz` isn't in `licensed_mhz` |
| Greeting | generic, says it's an automated AI | company greeting, says it's an automated AI |

---

## Legal notes

Not legal advice. Rule text was checked on eCFR (current 47 CFR) on 2026-11-30.

### Ham (FCC Part 97), `profiles/ham.yaml`

* **ID: 47 CFR 97.119(a).** A station "must transmit its assigned call sign on its transmitting channel
  at the end of each communication, and at least every 10 minutes during a communication." The
  profile IDs at the end of every AI reply and at least every 9 minutes, and config validation refuses
  `interval_s > 600`.
* **ID format: 97.119(b).** CW sent by an automatic device must not exceed **20 WPM** (b)(1), which is
  enforced. Phone ID must be in English, and a phonetic alphabet is encouraged (b)(2).
* **Control: 97.109.** Every station needs a control point and a control operator. **Automatic control
  is only allowed for stations specifically designated in Part 97**, such as repeaters (97.205(d),
  "A repeater may be automatically controlled"). The automatically controlled digital station rule
  (97.221) covers only RTTY or data emissions. **A voice AI that answers on simplex isn't a designated
  automatic station, so run it under local or remote control** with a licensed control operator who
  can hear the channel and shut it down (`*99` kill, PIN, auto-off). Don't leave it on the air
  unattended. On a repeater, the repeater may be automatically controlled, but the AI station feeding it
  is a separate station and still needs a control operator.
* **Third-party traffic: 97.115(c).** "No station may transmit third party communications while being
  automatically controlled except a station transmitting a RTTY or data emission." That's another
  reason a control operator must be present, especially if unlicensed people might use the AI.
  (97.115(a) covers third-party rules and international limits.)
* **Prohibited content: 97.113(a).** Nothing for hire or material compensation (2). Nothing in which
  the licensee or control operator has a pecuniary interest, including on behalf of an employer (3).
  No music, obscene or indecent words, or "messages encoded for the purpose of obscuring their
  meaning" (4). Nothing that's regularly available through other radio services (5). The profile
  refuses business-type questions, filters profanity, never encrypts, and tells the model not to
  produce lyrics or commercial content. Keyword screening is a backstop, not a guarantee. The control
  operator is responsible.
* The station announces itself as an automated AI when turned on, and every reply ends with the ID.

### Business (FCC Part 90 Industrial/Business Pool), `profiles/business.yaml`

* **ID: 47 CFR 90.425(a).** "Each station or system shall be identified by the transmission of the
  assigned call sign during each transmission or exchange of transmissions, or **once each 15 minutes
  (30 minutes in the Public Safety Pool)** during periods of continuous operation," by voice in English
  or International Morse. **Business Pool is 15 minutes, not 30**, and validation refuses
  `interval_s > 900`.
* **Automatic CW ID: 90.425(b).** Speed 20 to 25 WPM, tone 1200 ± 800 Hz, and the ID level set to
  40% ± 10% of maximum deviation with all other audio absent. Speed and tone are enforced, and
  `cw_level` is the starting point for setting deviation.
* **Digital (DMR) channels: 90.425(a) and (f)(2).** If voice is scrambled or non-voice, the ID must be
  sent unscrambled in analog (A3E/F3E/G3E) or Morse. Digital ID is allowed only for exclusive-basis
  licensees in 150 to 512 MHz that normally use digital (f)(2). If you're unsure, ID in analog or CW.
* **Licensed frequencies and emission only.** You must hold the Part 90 license for the exact
  frequencies, at the location and station class the gateway uses. A fixed gateway is a **base
  station**, so a mobile-only (MO) authorization doesn't cover it. Since January 1, 2013, Part 90
  stations must use **12.5 kHz narrowband** (90.209(b)(5); analog emission 11K2F3E). List your licensed
  frequencies in `regulatory.frequency.licensed_mhz`. With `frequency.mhz` set, the gateway refuses to
  start on any other frequency.
* **Unattended or automatic operation and interconnect.** Make sure your license and station class
  cover an automatically responding base station. Connecting a land station to the public switched
  telephone network requires an interconnect indication on the license (90.477(a)). A LAN-only LLM
  isn't telephone interconnection, but ask your frequency coordinator or licensing consultant if you
  plan to bridge to phone or internet services.
* **Equipment certification: 47 CFR 90.203(a).** "Each transmitter utilized for operation under this
  part ... must be of a type which has been certified for use under this part." **Most Baofeng and
  other amateur-market radios are not Part 90 certified (or their grant doesn't cover how they're
  sold or configured), and they can't legally be used on business frequencies.** The FCC has acted on
  this. Enforcement Advisory 2018-03 (DA 18-980) says unauthorized VHF/UHF radios may not be marketed
  or used, and many can be set to frequencies or wide bandwidths they aren't authorized for. In 2018
  the FCC cited a Baofeng importer, Amcrest, because UV-5R-series radios with Part 90 grants could
  transmit outside their authorization (ARRL report). Part 90 radios that let the user program
  arbitrary frequencies from the keypad are "generally prohibited." **For business-band deployments,
  use Part 90 certified, narrowband equipment**, such as the Motorola XPR or certified Kenwood, Icom or
  Hytera commercial radios. Check the FCC ID on the radio label at
  https://www.fcc.gov/oet/ea/fccid. Sources:
  [90.203 on eCFR](https://www.ecfr.gov/current/title-47/chapter-I/subchapter-D/part-90/subpart-I/section-90.203),
  [DA 18-980](https://docs.fcc.gov/public/attachments/DA-18-980A1.pdf),
  [ARRL on the Amcrest citation](https://www.arrl.org/news/fcc-cites-baofeng-importer-for-illegally-marketing-unauthorized-rf-devices).
* No amateur-only content restrictions apply here. Keep it professional (the profanity filter stays
  on), and use `allowed_topics` to keep the assistant on work topics.

---

## Deployment

* **systemd:** see `deploy/radio-ai-gateway.service` (install steps are in the header) and
  `deploy/90-radio-ai.rules` (udev rules for CM108/AIOC hidraw and stable `/dev/aioc` and
  `/dev/digirig` names).
* **Docker:** `docker compose up -d`, with `./config/config.yaml`, `./models` and the devices passed
  through (`/dev/snd` plus `/dev/ttyACM0`, `/dev/hidraw*` or `/dev/gpiochip0`). It uses
  `network_mode: host` so it can reach Ollama on the LAN. The image is Python 3.12-slim with
  PortAudio, espeak-ng and multimon-ng. It should build on amd64 and arm64 (Pi 4/5), but the image hasn't been built yet because there was no Docker on the build box.
* **Waypoint OS:** run the same container as a custom app on the Waypoint OS host if the radio
  interface is plugged into that machine. Point `llm.endpoints` at Waypoint's Ollama.
* **Raspberry Pi:** a Pi 4 or 5 handles `tiny.en` or `base.en` STT and Piper medium voices. Use the
  `rpi-gpio` preset or an AIOC or Digirig.

## Testing

* `python -m pytest`: 30 tests. They cover the DTMF decoder (all 16 digits, noise, 8 kHz, no false
  hits on speech or the spoken-question fixture), the command parser (PIN, terminator, timeout,
  prefixes), text cleanup, CW timing, profile validation (ham 10 min / 20 WPM, business 15 min /
  20 to 25 WPM / tone / licensed frequency), ID timers, the content policy, the Ollama and
  OpenAI-compatible clients against a fake HTTP server (request shape, failover, `think` fallback),
  and full gateway runs in sim (AI off by default, on, answer, off; markdown never reaching TTS;
  splitting under the time-out timer with the ID only at the end; busy-channel abort; PIN and kill;
  business ID timing). One test uses the real models end to end and transcribes the transmitted WAV
  back to check that the answer and the phonetic ID can be heard.
* Sim runs write `out/sim/tx_*.wav` and `transcript.jsonl` (every event, heard text, raw and spoken
  answer, TX timings).

## Files

```
radio_ai_gateway/   gateway.py (state machine) compliance.py (ID/policy/prompt) dtmf.py squelch.py
                    speech.py (Whisper/Piper) llm.py hw.py (PTT/COS) audio_io.py (sound card/sim)
                    textproc.py tones.py config.py cli.py
profiles/           ham.yaml business.yaml
hardware/           baofeng-aioc baofeng-digirig cm108-generic signalink generic-vox rpi-gpio motorola-xpr
deploy/             systemd unit, udev rules
tools/              download_models.sh, make_test_audio.py
tests/              pytest suite + fixtures
config.example.yaml config.sim.yaml Dockerfile docker-compose.yml
```
