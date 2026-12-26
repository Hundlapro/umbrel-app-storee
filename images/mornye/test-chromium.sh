#!/bin/bash
# Starts the image the way Umbrel does and opens a link from Mornye's own
# environment. Fails unless Chromium comes up and keeps running.
# Usage: test-chromium.sh <image>
set -uo pipefail
IMAGE="$1"
C=mornye-test
CONFIG="$(mktemp -d)"

fail() {
  echo "FAIL: $*"
  docker logs --tail 80 "$C" 2>&1
  docker exec "$C" ps aux 2>/dev/null | cut -c1-200
  docker exec "$C" cat /tmp/open.log 2>/dev/null
  exit 1
}

# A lock left by an earlier container, as after an app update.
mkdir -p "$CONFIG/.config/chromium"
ln -s old-container-123 "$CONFIG/.config/chromium/SingletonLock"

docker run -d --name "$C" --shm-size=1g -e PUID=1000 -e PGID=1000 \
  -e PIXELFLUX_WAYLAND=true -v "$CONFIG:/config" "$IMAGE" >/dev/null || exit 1

# The Mornye process: owned by abc and with a Wayland display.
cat > /tmp/find-mornye.sh <<'S'
for p in /proc/[0-9]*; do
  exe="$(readlink "$p/exe" 2>/dev/null)"
  case "${exe,,}" in *mornye*) echo "${p#/proc/}"; exit 0 ;; esac
done
exit 1
S
docker cp -q /tmp/find-mornye.sh "$C:/tmp/find-mornye.sh"
pid=""
for _ in $(seq 60); do
  pid="$(docker exec "$C" bash /tmp/find-mornye.sh)" && break
  sleep 1
done
[ -n "$pid" ] || fail "Mornye did not start"
echo "Mornye runs as process $pid"
if docker exec "$C" pgrep -f /usr/lib/chromium/chromium >/dev/null; then
  fail "Chromium started by itself"
fi

for scheme in http https; do
  handler="$(docker exec -u abc -e HOME=/config "$C" xdg-mime query default "x-scheme-handler/$scheme")"
  [ "$handler" = chromium.desktop ] || fail "$scheme opens with '$handler'"
done

cat > /tmp/open-link.sh <<'S'
# Same environment as Mornye, so the link opens as if clicked there.
while IFS= read -r -d '' kv; do export "$kv"; done < "/proc/$1/environ"
exec xdg-open https://example.com/
S
docker cp -q /tmp/open-link.sh "$C:/tmp/open-link.sh"
docker exec -d "$C" bash -c "s6-setuidgid abc bash /tmp/open-link.sh $pid >/tmp/open.log 2>&1"
for _ in $(seq 40); do
  docker exec "$C" pgrep -f -- '--type=renderer' >/dev/null && break
  sleep 1
done
sleep 8
docker exec "$C" pgrep -f -- '--type=renderer' >/dev/null || fail "Chromium did not start or did not stay up"
docker exec "$C" bash /tmp/find-mornye.sh >/dev/null || fail "Mornye is gone"
echo "OK: Chromium opened the link next to Mornye"
docker exec "$C" cat /tmp/open.log | tail -15
echo "Link handlers:"; docker exec "$C" grep x-scheme-handler /usr/share/applications/mimeinfo.cache
docker rm -f "$C" >/dev/null
