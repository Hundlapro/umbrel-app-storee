#!/usr/bin/env bash
# End to end test on a Linux host with Docker (used by the build workflow).
# Starts the app's real docker-compose.yml, runs a WireGuard server on the
# host, signs in through the web interface and checks that nothing leaves the
# app outside the tunnel. The parts are independent, so they can run on several
# machines at once: screens, outage, recovery.
# usage: e2e.sh <image> <certificate dir> <output dir> <part>
set -euo pipefail
image="$1"; certs="$(realpath "$2")"; mkdir -p "$3"; out="$(realpath "$3")"
part="$4"
here="$(cd "$(dirname "$0")" && pwd)"
app="$here/../../../homelab-jdownloader-vpn"
work="$(mktemp -d)"
export APP_DATA_DIR="$work/app" UMBREL_ROOT="$work/umbrel" IMAGE="$image"
mkdir -p "$APP_DATA_DIR" "$UMBREL_ROOT/data/storage/downloads"
cp -r "$app/data" "$APP_DATA_DIR/"
chmod 755 "$work"
sudo chown -R 1000:1000 "$APP_DATA_DIR" "$UMBREL_ROOT"

python3 - "$app/docker-compose.yml" "$work/compose.yml" <<'PY'
import os, sys, yaml
c = yaml.safe_load(open(sys.argv[1]))
del c["services"]["app_proxy"]  # added by Umbrel
c["services"]["vpn"]["image"] = os.environ["IMAGE"]
yaml.safe_dump(c, open(sys.argv[2], "w"))
PY
dc() { docker compose -p e2e -f "$work/compose.yml" "$@"; }
step() { echo; echo "=== $*"; }
die() { echo "FAILED: $*" >&2; exit 1; }
finish() {
  local code=$?
  dc logs --no-color > "$out/containers.log" 2>&1 || true
  if [ $code -ne 0 ]; then tail -n 120 "$out/containers.log"; dc exec -T vpn iptables-save || true; fi
  dc down -v >/dev/null 2>&1 || true
  sudo ip link del wgtest 2>/dev/null || true
}
trap finish EXIT

step "WireGuard server on the host"
command -v wg >/dev/null || { sudo apt-get update -q; sudo apt-get install -yq wireguard-tools; }
skey=$(wg genkey); ckey=$(wg genkey)
hostip=$(ip -4 route get 1.1.1.1 | grep -oP 'src \K\S+')
sudo ip link add wgtest type wireguard
# AppArmor lets wg read keys only from here.
sudo mkdir -p /etc/wireguard; echo "$skey" | sudo tee /etc/wireguard/e2e.key >/dev/null
sudo wg set wgtest listen-port 51899 private-key /etc/wireguard/e2e.key peer "$(wg pubkey <<<"$ckey")" allowed-ips 10.99.0.2/32
sudo ip addr add 10.99.0.1/24 dev wgtest
sudo ip link set wgtest up
sudo sysctl -qw net.ipv4.ip_forward=1
sudo iptables -I FORWARD -i wgtest -j ACCEPT
sudo iptables -I FORWARD -o wgtest -j ACCEPT
sudo iptables -t nat -A POSTROUTING -s 10.99.0.0/24 -j MASQUERADE

step "Start the app"
dc up -d
cid=$(dc ps -q vpn)
ip=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$cid")
base="http://$ip:8090"
# Packets the app sends towards the internet without the tunnel. The tunnel
# itself ends on this host, so it is not forwarded and not counted.
sudo iptables -N LEAK; sudo iptables -I FORWARD -s "$ip" -j LEAK
leaks() { sudo iptables -xnvL FORWARD | awk '$3=="LEAK"{print $1}'; }
no_leaks() { local n; n=$(leaks); echo "packets outside the tunnel: $n"; [ "$n" = 0 ] || die "traffic outside the tunnel: $1"; }

in_ff() { dc exec -T -u "$1" firefox "${@:2}"; }
api() { curl -fsS -H 'x-portal: 1' -H 'content-type: application/json' "$base/api/$1" "${@:2}"; }
state() { api status | jq -r .state; }
wait_state() { for _ in $(seq "$2"); do [ "$(state)" = "$1" ] && return 0; sleep 1; done; api status | jq .; die "state is not $1"; }
no_internet() {
  for user in 1000 0; do
    ! in_ff $user curl -sS -m 5 -o /dev/null https://1.1.1.1 2>/dev/null || die "user $user has internet: $1"
    ! in_ff $user curl -sS -m 5 -o /dev/null https://example.com 2>/dev/null || die "user $user has internet by name: $1"
  done
  # Docker's own DNS server would ask outside the VPN.
  ! in_ff 1000 python3 -c 'import socket; s=socket.socket(socket.AF_INET,socket.SOCK_DGRAM); s.settimeout(4); s.sendto(bytes.fromhex("123401000001000000000000076578616d706c6503636f6d0000010001"),("127.0.0.11",53)); s.recv(512)' 2>/dev/null \
    || die "Docker DNS answers: $1"
}
cat > "$work/wg.conf" <<CONF
[Interface]
PrivateKey = $ckey
Address = 10.99.0.2/32, fd00::2/128
DNS = 10.99.0.1

[Peer]
PublicKey = $(wg pubkey <<<"$skey")
AllowedIPs = 0.0.0.0/0, ::/0
Endpoint = $hostip:51899
CONF
# Signs in without the browser; the "screens" part does it through the page.
sign_in() {
  step "Sign in"
  jq -n --rawfile c "$work/wg.conf" '{provider:"custom",method:"wgfile",conf:$c}' > "$work/login.json"
  api connect -d @"$work/login.json" >/dev/null
  wait_state connected 60
  in_ff 1000 curl -fsS -m 15 -o /dev/null https://example.com || die "no internet through the VPN"
}

disconnect() {
step "Disconnect"
api disconnect -d '{}' >/dev/null
[ "$(state)" = off ] || die "not off"
no_internet "after disconnecting"
no_leaks "after disconnecting"
}

part_screens() {
step "Without a VPN there is no internet"
curl -fsS "$base/" | grep 'JDownloader' >/dev/null || die "web interface"
[ "$(state)" = off ] || die "should be off"
in_ff 1000 curl --version >/dev/null || die "curl is missing in the Firefox image"
in_ff 1000 python3 -c 'import socket' || die "python3 is missing in the Firefox image"
no_internet "before the first connection"
no_leaks "before the first connection"
curl -s "$base/jd/" | grep 'sobald das VPN' >/dev/null || die "JDownloader waiting page"

step "Firefox cannot operate the web interface; the screens are not open directly"
for h in 127.0.0.1 "$ip"; do
  [ "$(in_ff 1000 curl -s -o /dev/null -w '%{http_code}' "http://$h:8090/api/status")" = 403 ] || die "open from inside via $h"
done
for p in 3000 5800 8000; do ! curl -s -m 3 -o /dev/null "http://$ip:$p/" || die "port $p is open"; done

step "Sign in with a WireGuard file through the web page"
(cd "$certs" && zip -qr "$work/cyberghost.zip" ca.crt client.crt client.key)
BASE="$base" CONF="$work/wg.conf" ZIP="$work/cyberghost.zip" OUT="$out" node "$here/browser.js" signin
wait_state connected 60
api status | jq 'del(.log)'
! api status | grep -qF "$ckey" || die "the key is visible in the API"
in_ff 1000 curl -fsS -m 15 -o /dev/null https://example.com || die "no internet through the VPN"
[ "$(sudo wg show wgtest transfer | awk '{print $2}')" -gt 1000 ] || die "nothing went through the tunnel"
[ "$(sudo stat -c %a "$APP_DATA_DIR/data/vpn/portal.json")" = 600 ] || die "settings file is readable for others"
for p in 3000 5800 8000; do ! curl -s -m 3 -o /dev/null "http://$ip:$p/" || die "port $p is open while connected"; done

step "JDownloader starts and answers Click'n'Load in Firefox"
for i in $(seq 100); do
  in_ff 1000 curl -s -m 3 http://127.0.0.1:9666/flash/ 2>/dev/null | grep -qi jdownloader && { echo "after $((i*3)) s"; break; }
  [ "$i" -lt 100 ] || die "no answer on port 9666"
  sleep 3
done

step "Both screens in the web page"
BASE="$base" OUT="$out" node "$here/browser.js" screens
echo "download test" | in_ff 1000 tee /config/Downloads/ff.txt >/dev/null
[ -f "$UMBREL_ROOT/data/storage/downloads/ff.txt" ] || die "Firefox downloads folder"
dc exec -T -u 1000 jdownloader sh -c 'echo x > /output/jd.txt'
[ -f "$UMBREL_ROOT/data/storage/downloads/jd.txt" ] || die "JDownloader downloads folder"

disconnect

step "Gluetun accepts the settings of every provider"
# With made-up logins: Gluetun must start and try to connect, not refuse.
try() {
  api connect -d "$1" >/dev/null
  for _ in $(seq 20); do
    api status | jq -r '.log[]' > "$work/log"
    ! grep -q 'Gluetun ended' "$work/log" || { cat "$work/log"; die "Gluetun refused: $2"; }
    grep -qE "$2" "$work/log" && { grep -m1 -E "$2" "$work/log"; api disconnect -d '{}' >/dev/null; return 0; }
    sleep 1
  done
  cat "$work/log"; die "no attempt seen: $2"
}
k=$(wg genkey)
try "{\"provider\":\"mullvad\",\"method\":\"wgkey\",\"privateKey\":\"$k\",\"address\":\"10.64.1.2/32\",\"country\":\"Sweden\"}" 'wireguard\] Connecting to'
try "{\"provider\":\"protonvpn\",\"method\":\"wgkey\",\"privateKey\":\"$k\",\"country\":\"Netherlands\",\"free\":true}" 'wireguard\] Connecting to'
try '{"provider":"protonvpn","method":"openvpn","username":"nobody","password":"nothing","country":"Netherlands"}' 'openvpn\] .*link remote'
try "$(jq -n --rawfile c "$certs/client.crt" --rawfile k "$certs/client.key" \
  '{provider:"cyberghost",method:"openvpn",username:"nobody",password:"nothing",country:"Germany",cert:$c,key:$k}')" 'openvpn\] .*link remote'
try "{\"provider\":\"nordvpn\",\"method\":\"wgkey\",\"privateKey\":\"$k\",\"country\":\"Germany\"}" 'wireguard\] Connecting to'
try '{"provider":"nordvpn","method":"openvpn","username":"nobody","password":"nothing","country":"Germany"}' 'openvpn\] .*link remote'
sed 's/^Endpoint = .*/Endpoint = de-fra.prod.surfshark.com:51820/' "$work/wg.conf" > "$work/surfshark.conf"
try "$(jq -n --rawfile c "$work/surfshark.conf" '{provider:"surfshark",method:"wgfile",conf:$c}')" 'wireguard\] Connecting to'
try '{"provider":"surfshark","method":"openvpn","username":"nobody","password":"nothing","country":"Germany"}' 'openvpn\] .*link remote'
api disconnect -d '{"forget":true}' | jq -e '.settings == null' >/dev/null || die "login data not deleted"
! sudo grep -q nobody "$APP_DATA_DIR/data/vpn/portal.json" || die "login data still in the file"
}

part_outage() {
sign_in
step "The VPN server disappears"
sudo ip link set wgtest down
no_internet "after the server disappeared"
# Gluetun checks once a minute and tries for two minutes.
wait_state connecting 240
no_internet "while reconnecting"
no_leaks "without the server"
sudo ip link set wgtest up
wait_state connected 120
in_ff 1000 curl -fsS -m 15 -o /dev/null https://example.com || die "no internet after reconnecting"

no_leaks "after reconnecting"
}

part_recovery() {
sign_in
step "Gluetun crashes"
dc exec -T vpn sh -c 'kill -9 $(pidof gluetun-entrypoint)'
# It is back within seconds, so a "no internet" check would race with that.
# Try all the time instead, and count what gets out next to the tunnel.
for _ in $(seq 10); do for u in 1000 0; do in_ff $u curl -s -m 1 -o /dev/null https://1.1.1.1 || true; done; done
wait_state connected 60
in_ff 1000 curl -fsS -m 15 -o /dev/null https://example.com || die "no internet after the crash"
no_leaks "after the crash"

step "Restart: connects again by itself"
dc restart >/dev/null 2>&1
ip2=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$(dc ps -q vpn)")
[ "$ip2" = "$ip" ] || die "address changed, the leak counter would be wrong"
for _ in $(seq 30); do curl -fsS -m 2 "$base/alive" >/dev/null 2>&1 && break; sleep 1; done
wait_state connected 60

disconnect
}

case "$part" in
  screens | outage | recovery) "part_$part" ;;
  *) die "unknown part: $part" ;;
esac
echo; echo "All checks passed: $part"
