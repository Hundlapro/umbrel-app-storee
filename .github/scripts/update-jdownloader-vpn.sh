#!/usr/bin/env bash
# Pins the newest JDownloader and Firefox images in homelab-jdownloader-vpn,
# by tag and digest, and raises the app version (last number + 1). The tags
# come from the latest GitHub release of each image. Writes one line about the
# changes to $SUMMARY; nothing when all is current.
#
# Needs: bash, curl, jq, gh, GNU sed, sort -V.
set -euo pipefail

SUMMARY="${SUMMARY:-/dev/stdout}"
app=homelab-jdownloader-vpn
compose="$app/docker-compose.yml" manifest="$app/umbrel-app.yml"
changed=()

log() { echo "$*" >&2; }

# args: name, Docker Hub image, GitHub repository, regex for the tag,
# sed expression that turns the tag into a version for people
update() {
  local name="$1" image="$2" repo="$3" re="$4" pretty="$5" cur tag info digest
  cur="$(sed -nE "s#^ +image: $image:([^@ ]+)@sha256:[0-9a-f]{64}\$#\1#p" "$compose")"
  [ -n "$cur" ] || { log "no pinned $image found"; return 1; }
  tag="$(gh api "repos/$repo/releases/latest" --jq .tag_name)"
  [[ "$tag" =~ $re ]] || { log "$name: unexpected release name $tag"; return 1; }
  if [ "$tag" = "$cur" ]; then log "$name: up to date ($cur)"; return 0; fi
  if [ "$(printf '%s\n%s\n' "$cur" "$tag" | sort -V | tail -1)" != "$tag" ]; then
    log "$name: $tag is older than $cur, keeping it"; return 0
  fi
  # The release can appear a little before the image.
  if ! info="$(curl -fsS --retry 3 "https://hub.docker.com/v2/repositories/$image/tags/$tag")"; then
    log "$name: $tag is not on Docker Hub yet, trying again next time"; return 0
  fi
  jq -e '[.images[]? | select(.os == "linux" and .architecture == "amd64")] | length > 0' <<<"$info" >/dev/null \
    || { log "$name: $tag has no linux/amd64 image"; return 1; }
  digest="$(jq -r .digest <<<"$info" | grep -E '^sha256:[0-9a-f]{64}$')"
  sed -i -E "s#^( +image: $image):[^@ ]+@sha256:[0-9a-f]+\$#\1:$tag@$digest#" "$compose"
  grep -q "image: $image:$tag@$digest\$" "$compose"
  changed+=("$name $(sed -E "$pretty" <<<"$tag")")
}

# linuxserver writes Firefox 162.0.2 as 1162.0.2 (from the package's "1:162.0.2").
update Firefox linuxserver/firefox linuxserver/docker-firefox \
  '^1[0-9]{3}\.[0-9.]+build[0-9]+-[0-9a-z.]+-ls[0-9]+$' 's/^1([0-9.]+)build.*-(ls[0-9]+)$/\1 (image \2)/'
update JDownloader jlesage/jdownloader-2 jlesage/docker-jdownloader-2 \
  '^v[0-9]+\.[0-9]+\.[0-9]+$' 's/^v(.*)$/image \1/'

[ "${#changed[@]}" -gt 0 ] || exit 0
what="${changed[0]}${changed[1]:+ and ${changed[1]}}"
version="$(sed -nE 's/^version: "([0-9]+\.[0-9]+\.[0-9]+)"$/\1/p' "$manifest")"
[ -n "$version" ] || { log "no version like 1.2.3 in $manifest"; exit 1; }
version="${version%.*}.$(( ${version##*.} + 1 ))"
# Replaces the releaseNotes, both the one-line and the block form.
awk -v n="Automatic update to $what." \
  'skip && /^  /{next} {skip=0} /^releaseNotes:/{print "releaseNotes: >-"; print "  " n; skip=1; next} {print}' \
  "$manifest" > "$manifest.new" && mv "$manifest.new" "$manifest"
sed -i -E "s#^version: \".*\"#version: \"$version\"#" "$manifest"
echo "$what (app version $version)" >> "$SUMMARY"
