# Release Notes

Waypoint OS releases are published at [github.com/Sid3b00m/waypoint-os/releases](https://github.com/Sid3b00m/waypoint-os/releases).

## Unreleased (main)

### Licensing and independence
- **ZIM reading**: the GPL-3.0 libzim library now runs in a separate helper program (`zim-helper`, GPL-3.0) that the Command Center calls over a pipe, instead of being linked into the Command Center.
- **Radio gateway**: Piper TTS (GPL-3.0) now runs as a separate program; espeak-ng stays the fallback.
- **Valkey** replaces Redis 7.4 for job queues and caching (BSD-3-Clause; same protocol and client libraries).
- **Books** is a read-only guest library on the network: browse, read and download with no account. Sign-in, sign-up and admin pages are blocked by a small proxy on port 8420; the admin UI is only on the box (127.0.0.1:8421) with a random password in a root-only file. The Command Center no longer shows the Books admin password.
- **No upstream services**: no calls to the upstream project's API, benchmark leaderboard or gated content worker; update checks and the curated collection lists come from the Waypoint OS repository; sidecar images on the ISO are built from this tree.
- Removed: Creator Packs, MeshCore Web (catalog), community leaderboard sharing, release-note e-mail sign-up.
- New NOTICE and THIRD_PARTY_LICENSES.md.

## Base

The Command Center is based on upstream version 1.35.2 (November 24, 2026), with the Waypoint OS additions: the installable ISO, GPU/SDR detection, the free survival library, Add Your Books, the radio AI gateway and the Waypoint dashboard tiles.
