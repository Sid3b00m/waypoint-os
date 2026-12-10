# waypoint-zim-helper (GPL-3.0)

A small, separate program that reads ZIM files (offline Wikipedia and other Kiwix content) with
[libzim](https://github.com/openzim/libzim) through [`@openzim/libzim`](https://github.com/openzim/node-libzim),
both licensed GPL. It is kept apart from the Apache-2.0 Command Center on purpose: the Command Center
runs it as a child process and reads JSON from its stdout, and never loads libzim into its own process.
A corrupt ZIM that makes libzim abort now only stops this helper, not the Command Center.

License: **GPL-3.0-only** (see [LICENSE](LICENSE)). Source: this folder of
https://github.com/Sid3b00m/waypoint-os.

## Interface

```
node zim-helper.mjs metadata <file.zim>
node zim-helper.mjs articles <file.zim> [--resume-at N] [--skip-articles N] [--limit N]
```

- `metadata` prints one JSON object: `uuid`, `metadata` (Title, Name, Description, Language, Creator,
  Publisher, Flavour, Tags, Date when present), `articleCount`, `mediaCount`, `filesize` (bytes) and
  `illustration` (`{ mimetype, data }` base64, preferring 48x48) or `null`.
- `articles` prints newline-delimited JSON: an `archive` header, one `article` line per HTML entry
  (`path`, `title`, `html`), then `end` with `direntsConsumed` (the resume cursor) and `articlesReturned`.
- Errors print `{ "type": "error", "code", "message" }` and exit with status 2. Codes: `usage`,
  `not_found`, `invalid_zim`, `cursor_past_end`, `read_failed`.

The Command Center finds the helper at `$ZIM_HELPER_PATH`, `./zim-helper/zim-helper.mjs` (the Docker
image puts it at `/app/zim-helper`), or `../zim-helper/zim-helper.mjs` (a dev checkout).

## Build and test

```
npm ci          # builds the libzim native module (needs python3, make, g++)
npm test        # uses install/wikipedia_en_100_mini_2026-01.zim from this repo
```
