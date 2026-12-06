# Hundlapro Umbrel community app store

Add this repo's URL in umbrelOS under App Store → ⋯ → Community App Stores.

- `homelab-gods-eye-view` — [God's Eye View](https://github.com/bilawalsidhu/gods-eye-view),
  built from a pinned upstream commit by `.github/workflows/build.yml` and pushed to GHCR.
- `homelab-mornye-python` — [Mornye Python](https://github.com/mornyeapp/Mornye-Python) in `--web` mode,
  using the project's own published image (pinned by digest).
- `homelab-firefox` — Firefox browser (linuxserver/firefox, same image as Umbrel's official app).
- `homelab-mornye` — [Mornye](https://github.com/mornyeapp/Mornye) desktop music player, streamed to the
  browser on the Selkies base (`images/mornye/`, built by `.github/workflows/build-mornye.yml`).
- `homelab-couchdb` — [Apache CouchDB](https://couchdb.apache.org) as the sync server for the Obsidian
  plugin [Self-hosted LiveSync](https://github.com/vrtmrz/obsidian-livesync). Preconfigured in
  `homelab-couchdb/config/livesync.ini` (login required, CORS for Obsidian, size limits). Log in as
  `admin` with the app's password from umbrelOS; Umbrel's own login is off so Obsidian can connect.
  Phones need HTTPS, e.g. through `tailscale serve`.
