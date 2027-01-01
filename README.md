# Hundlapro Umbrel community app store

Add this repo's URL in umbrelOS under App Store → ⋯ → Community App Stores.

- `homelab-gods-eye-view` — [God's Eye View](https://github.com/bilawalsidhu/gods-eye-view),
  built from a pinned upstream commit by `.github/workflows/build.yml` and pushed to GHCR.
- `homelab-mornye-python` — [Mornye Python](https://github.com/mornyeapp/Mornye-Python) in `--web` mode,
  using the project's own published image (pinned by digest).
- `homelab-firefox` — Firefox browser (linuxserver/firefox, same image as Umbrel's official app).
  Phones get one-finger scrolling and a fitting UI scale by default (small script in its
  `docker-compose.yml`, added to the Selkies web client at start).
- `homelab-mornye` — [Mornye](https://github.com/mornyeapp/Mornye) desktop music player, streamed to the
  browser on the Selkies base (`images/mornye/`, built by `.github/workflows/build-mornye.yml`).
- `homelab-couchdb` — [Apache CouchDB](https://couchdb.apache.org) as the sync server for the Obsidian
  plugin [Self-hosted LiveSync](https://github.com/vrtmrz/obsidian-livesync). Preconfigured in
  `homelab-couchdb/docker-compose.yml` (login required, CORS for Obsidian, size limits). Log in as
  `admin` with the app's password from umbrelOS; Umbrel's own login is off so Obsidian can connect.
  Phones need HTTPS, e.g. through `tailscale serve`.
- `homelab-musicdl` — [musicdl](https://github.com/CharlesPikachu/musicdl) with its official web UI example
  "Soundtrack" (`images/musicdl/`, built by `.github/workflows/build-musicdl.yml`; kept current by
  `update-musicdl.yml`, which builds and merges new versions automatically). Noncommercial license.
- `homelab-deemix-arl` — [Deemix](https://github.com/bambanah/deemix) web interface for downloading
  music from Deezer using your own ARL token, based on `ghcr.io/bambanah/deemix`. Saves downloads
  to `Files -> Downloads -> music`; configure your ARL token in the web settings after installation.
- `homelab-streamrip` — [streamrip](https://github.com/nathom/streamrip) CLI downloader for Deezer,
  Qobuz, Tidal, and SoundCloud wrapped in a `ttyd` web terminal (`images/streamrip/`). Saves
  downloads to `Files -> Downloads -> music`; run `rip config` once in the browser terminal to set
  your ARL token.
- `homelab-steam-headless` — [Steam Headless](https://github.com/Steam-Headless/docker-steam-headless)
  (`josh5/steam-headless:debian-1.0.3`, pinned by digest; the Debian line Olares' app uses), set
  up like Olares' Steam Headless app: Steam on a browser desktop with audio (port 8083) and
  Sunshine for Moonlight (web UI on port 47990, user `umbrel`, the app's password). Host network
  and privileged like Umbrel's Home Assistant app; the desktop has no login of its own.
- `homelab-steam-headless-2` — Steam Headless version 2 (`josh5/steam-headless:2.44.20261019.1`,
  pinned by digest: Fedora 44, systemd, KDE Plasma on Wayland), set up from the official
  [Docker Compose guide](https://steamheadless.com/docs/installation/deployment/docker-compose).
  Web UI on `https://<umbrel-ip>:8483` with its own login; a small nginx on port 8484 redirects
  the Umbrel "Open" button there. Needs Docker 28+ on the host; do not
  run it together with `homelab-steam-headless`.
- `homelab-macos` — macOS in a QEMU/KVM virtual machine from [dockur/macos](https://github.com/dockur/macos)
  (`dockurr/macos:3.12`, pinned by digest; the project Olares' MacOS app uses). Browser screen
  behind the Umbrel login; macOS 15, 2 cores, 4 GB RAM, disk up to 64 GB. Needs KVM.
- `homelab-jdownloader-vpn` — [JDownloader 2](https://github.com/jlesage/docker-jdownloader-2) and
  Firefox (linuxserver/firefox) that can only reach the internet through a VPN. The app's own web
  interface (`images/jdownloader-vpn/`, on top of [Gluetun](https://github.com/qdm12/gluetun), built and
  tested by `.github/workflows/build-jdownloader-vpn.yml`) signs in to Mullvad and Proton VPN (WireGuard
  file or key; Proton also OpenVPN), CyberGhost (OpenVPN), NordVPN, Surfshark or any WireGuard file, and shows both screens
  as tabs. Kill switch included. Saves downloads to `Files -> Downloads`. `update-jdownloader-vpn.yml`
  looks for new JDownloader and Firefox images every day, tests the app with them and merges them.
- `homelab-musikava` — [Musikava](https://github.com/yourboiava/musikava), a player for YouTube Music's
  catalog that finds the official music videos, using the project's own published image (pinned by
  digest, updated by hand). Has its own accounts, so Umbrel's login is off and the phone app can
  connect; the setup code for the first account is in the app's logs. Reads `Files -> Downloads ->
  music` without changing it.
- `homelab-tele2drive` — [Tele2Drive](https://github.com/dimzfrantic/Tele2Drive) (unofficial fork of Xerife
  TeleDisco, created by Xerife Tech) without Electron: a Telegram account as a folder in `Files ->
  Downloads -> Tele2Drive`, with its interface in the browser (`images/tele2drive/`, built by
  `.github/workflows/build-tele2drive.yml`). Bring your own Telegram app key. Needs SYS_ADMIN and
  `/dev/fuse` for the mount. `update-tele2drive.yml` looks for new Tele2Drive and rclone releases every
  day, tests the app with them (mount, restart, crash; without Telegram) and merges them.
