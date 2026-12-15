#!/usr/bin/env bash
# Pins the newest upstream versions of the apps that only use upstream images:
#   homelab-steam-headless    josh5/steam-headless:debian-*  + Sunshine .deb
#   homelab-steam-headless-2  josh5/steam-headless:2.*
#   homelab-macos             dockurr/macos:<major>.<minor>
# Every image is pinned by tag AND digest; the Sunshine .deb by version AND
# SHA-256 from the GitHub release. When something changed, the app's version
# goes up and its release notes say what changed. Writes a summary of the
# changes to $SUMMARY (one line each); prints nothing to it when all is current.
#
# Needs: bash, curl, jq, gh (for the Sunshine release), GNU sed, sort -V.
set -euo pipefail

SUMMARY="${SUMMARY:-/dev/stdout}"
: > "$SUMMARY" 2>/dev/null || true

log() { echo "$*" >&2; }

# Newest Docker Hub tag of $1 matching the extended regex $2 (version sort).
newest_tag() {
  local repo="$1" re="$2" url="https://hub.docker.com/v2/repositories/$1/tags?page_size=100" tags=""
  while [ -n "$url" ] && [ "$url" != null ]; do
    local page
    page="$(curl -fsS --retry 3 "$url")"
    tags+="$(jq -r '.results[].name' <<<"$page")"$'\n'
    url="$(jq -r '.next' <<<"$page")"
  done
  grep -E "$re" <<<"$tags" | sort -V | tail -1
}

# Digest of the multi-arch index (or single manifest) of $1:$2, only if it
# has a linux/amd64 image.
tag_digest() {
  local j
  j="$(curl -fsS --retry 3 "https://hub.docker.com/v2/repositories/$1/tags/$2")"
  if ! jq -e '[.images[]? | select(.os == "linux" and .architecture == "amd64")] | length > 0' <<<"$j" >/dev/null; then
    log "$1:$2 has no linux/amd64 image"; return 1
  fi
  jq -r '.digest' <<<"$j" | grep -E '^sha256:[0-9a-f]{64}$'
}

# Replace the releaseNotes block of manifest $1 with text $2 (one paragraph).
set_notes() {
  local manifest="$1" notes
  notes="$(fold -s -w 74 <<<"$2" | sed 's/ *$//; s/^/  /')"
  awk -v n="$notes" 'skip && /^  /{next} {skip=0} /^releaseNotes: >-$/{print; print n; skip=1; next} {print}' \
    "$manifest" > "$manifest.new" && mv "$manifest.new" "$manifest"
}

current_version() { sed -nE 's/^version: "(.*)"$/\1/p' "$1"; }

# Next app version for upstream version $2, given the manifest $1: "<upstream>-1",
# or the current suffix + 1 when the version already starts with <upstream>
# (same upstream version, new digest or new Sunshine). Never goes down.
next_version() {
  local v; v="$(current_version "$1")"
  if [ "${v%-*}" = "$2" ]; then echo "$2-$(( ${v##*-} + 1 ))"; else echo "$2-1"; fi
}

# --- Steam Headless 2 and macOS: one image each ------------------------------
# args: app dir, image repo, tag regex, human name, changes URL prefix
update_single() {
  local app="$1" repo="$2" re="$3" name="$4" changes="$5"
  local compose="$app/docker-compose.yml" manifest="$app/umbrel-app.yml"
  local cur_tag cur_digest tag digest
  cur_tag="$(sed -nE "s#^ +image: $repo:([^@ ]+)@sha256:.*#\1#p" "$compose")"
  cur_digest="$(sed -nE "s#^ +image: $repo:[^@ ]+@(sha256:[0-9a-f]+).*#\1#p" "$compose")"
  [ -n "$cur_tag" ] || { log "$app: no pinned $repo image found"; return 1; }
  tag="$(newest_tag "$repo" "$re")"
  [ -n "$tag" ] || { log "$app: no tag matches $re"; return 1; }
  if [ "$(printf '%s\n%s\n' "$cur_tag" "$tag" | sort -V | tail -1)" != "$tag" ]; then
    log "$app: newest upstream tag $tag is older than pinned $cur_tag, keeping it"; return 0
  fi
  digest="$(tag_digest "$repo" "$tag")"
  if [ "$tag" = "$cur_tag" ] && [ "$digest" = "$cur_digest" ]; then
    log "$app: up to date ($tag)"; return 0
  fi
  sed -i -E "s#^( +image: $repo):[^@ ]+@sha256:[0-9a-f]+#\1:$tag@$digest#" "$compose"
  grep -q "$repo:$tag@$digest" "$compose"
  local version; version="$(next_version "$manifest" "$tag")"
  if [ "$tag" = "$cur_tag" ]; then
    set_notes "$manifest" "$name $tag was rebuilt upstream (new image digest). Changes: $changes"
  else
    set_notes "$manifest" "Updates $name from $cur_tag to $tag. Changes: $changes"
  fi
  sed -i -E "s#^version: \".*\"#version: \"$version\"#" "$manifest"
  echo "$app: $name $cur_tag -> $tag (app version $version)" >> "$SUMMARY"
}

# --- Steam Headless (Debian line) + Sunshine ---------------------------------
update_steam_headless_1() {
  local app=homelab-steam-headless repo=josh5/steam-headless
  local compose="$app/docker-compose.yml" manifest="$app/umbrel-app.yml"
  local cur_tag cur_digest tag digest changed=() version pinned
  cur_tag="$(sed -nE "s#^ +image: $repo:(debian-[^@ ]+)@sha256:.*#\1#p" "$compose")"
  cur_digest="$(sed -nE "s#^ +image: $repo:debian-[^@ ]+@(sha256:[0-9a-f]+).*#\1#p" "$compose")"
  [ -n "$cur_tag" ] || { log "$app: no pinned image found"; return 1; }
  tag="$(newest_tag "$repo" '^debian-[0-9]+\.[0-9]+\.[0-9]+$')"
  digest="$(tag_digest "$repo" "$tag")"
  pinned="$cur_tag"
  if [ "$(printf '%s\n%s\n' "$cur_tag" "$tag" | sort -V | tail -1)" = "$tag" ] \
     && { [ "$tag" != "$cur_tag" ] || [ "$digest" != "$cur_digest" ]; }; then
    sed -i -E "s#^( +image: $repo):debian-[^@ ]+@sha256:[0-9a-f]+#\1:$tag@$digest#" "$compose"
    grep -q "$repo:$tag@$digest" "$compose"
    changed+=("Steam Headless $cur_tag -> $tag")
    pinned="$tag"
  fi

  # Sunshine: newest stable release that has a Debian trixie amd64 .deb.
  local cur_sun sun asset sum
  cur_sun="$(sed -nE 's/^ +local v=([0-9.]+)$/\1/p' "$compose")"
  local rel
  rel="$(gh api repos/LizardByte/Sunshine/releases/latest)"
  sun="$(jq -r '.tag_name' <<<"$rel" | sed 's/^v//')"
  asset="sunshine_${sun}-1+debiantrixie_amd64.deb"
  sum="$(jq -r --arg a "$asset" '.assets[] | select(.name == $a) | .digest // empty' <<<"$rel" | sed 's/^sha256://')"
  if [ -n "$cur_sun" ] && [ "$sun" != "$cur_sun" ] \
     && [ "$(printf '%s\n%s\n' "$cur_sun" "$sun" | sort -V | tail -1)" = "$sun" ]; then
    if [[ "$sum" =~ ^[0-9a-f]{64}$ ]]; then
      sed -i -E "s#^( +local v=)[0-9.]+\$#\1$sun#; s#^( +local sum=)[0-9a-f]{64}\$#\1$sum#" "$compose"
      grep -qE "^ +local v=$sun\$" "$compose"
      grep -qE "^ +local sum=$sum\$" "$compose"
      changed+=("Sunshine $cur_sun -> $sun")
    else
      log "$app: Sunshine $sun has no SHA-256 for $asset yet, trying again next run"
    fi
  fi

  [ "${#changed[@]}" -gt 0 ] || { log "$app: up to date ($cur_tag, Sunshine $cur_sun)"; return 0; }
  version="$(next_version "$manifest" "${pinned#debian-}")"
  local what; what="$(IFS=';'; echo "${changed[*]}" | sed 's/;/, /g')"
  set_notes "$manifest" "Automatic update: $what. Changes: https://github.com/Steam-Headless/docker-steam-headless and https://github.com/LizardByte/Sunshine/releases"
  sed -i -E "s#^version: \".*\"#version: \"$version\"#" "$manifest"
  echo "$app: $what (app version $version)" >> "$SUMMARY"
}

update_steam_headless_1
update_single homelab-steam-headless-2 josh5/steam-headless '^2\.[0-9]+\.[0-9]{8}\.[0-9]+$' \
  "Steam Headless" "https://github.com/Steam-Headless/docker-steam-headless"
update_single homelab-macos dockurr/macos '^[0-9]+\.[0-9]+$' \
  "dockur/macos" "https://github.com/dockur/macos/releases"
