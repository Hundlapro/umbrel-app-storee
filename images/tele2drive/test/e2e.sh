#!/bin/bash
# End-to-end test without Telegram: real server, real rclone/FUSE mount, fake storage (fake.js).
# usage: e2e.sh <image>      needs Docker, /dev/fuse and sudo when / is not a shared mount
IMG=$1; HERE=$(cd "$(dirname "$0")" && pwd); FAILED=0
T=/var/tmp/t2d-e2e; F=$T/drive/Telegram
ok() { echo "OK   $1"; }; bad() { FAILED=1; echo "FAIL $1"; docker logs --tail 15 t2de2e; sudo -n dmesg 2>/dev/null | grep -i "apparmor.*DENIED" | tail -2; }
chk() { if eval "$2"; then ok "$1"; else bad "$1"; fi; }
waitfor() { for i in $(seq 100); do eval "$1" 2>/dev/null && return 0; sleep .2; done; return 1; }
start() { docker run -d --name t2de2e --init --device /dev/fuse --cap-add SYS_ADMIN --security-opt apparmor:unconfined \
  -p 127.0.0.1:3997:3000 -v $T/data:/data -v $T/fake:/fake -v $T/drive:/drive:rshared -v "$HERE/fake.js":/fake.js:ro -e PUID=$(id -u) -e PGID=$(id -g) -e NODE_OPTIONS=--require=/fake.js $IMG >/dev/null; }
mnt() { grep -q " $F fuse" /proc/mounts && ls $F >/dev/null 2>&1; }
msgs() { ls $T/fake/msgs | wc -l; }
echo "user $(id -u); propagation of /: $(findmnt -no PROPAGATION /)"
docker rm -f t2de2e >/dev/null 2>&1
docker run --rm -v /var/tmp:/v $IMG sh -c 'rm -rf /v/t2d-e2e/data /v/t2d-e2e/fake; mkdir -p /v/t2d-e2e/data /v/t2d-e2e/fake /v/t2d-e2e/drive; echo "{\"apiId\":\"12345\",\"apiHash\":\"0123456789abcdef0123456789abcdef\",\"session\":\"x\",\"modoEnvio\":\"cache\",\"cacheSizeGB\":1,\"miniaturas\":false}" > /v/t2d-e2e/data/config.json'
if [ "$(findmnt -no PROPAGATION -T $T/drive)" != shared ]; then
  sudo -n mount --bind $T/drive $T/drive && sudo -n mount --make-shared $T/drive
fi
start || exit 1
chk "mount visible on host" "waitfor mnt"
head -c 20000000 /dev/urandom > /tmp/a.bin; S=$(sha1sum < /tmp/a.bin)
chk "host user (uid 1000) can write" 'mkdir "$F/Müsik" && cp /tmp/a.bin "$F/Müsik/Lied ä.flac"'
chk "uploaded" 'waitfor "[ \$(msgs) -ge 1 ]"'
chk "host read identical" '[ "$(sha1sum < "$F/Müsik/Lied ä.flac")" = "$S" ]'
chk "other container sees it read-only" 'docker run --rm --user 1000:1000 -v $T/drive:/music:ro $IMG sh -c "sha1sum < \"/music/Telegram/Müsik/Lied ä.flac\"" | grep -q "${S%% *}"'
chk "secrets not in plain text" '! docker exec t2de2e grep -q fake-session /data/config.json'
chk "token not in process list" '! docker exec t2de2e sh -c "cat /proc/[0-9]*/cmdline | tr \"\\0\" \" \"" | grep -q bearer-token'
# pending upload survives a normal restart
docker exec t2de2e touch /fake/BLOCK; cp /tmp/a.bin "$F/Müsik/pending.flac"; sleep 5; N=$(msgs)
s=$(date +%s); docker stop -t 60 t2de2e >/dev/null; echo "     stop took $(( $(date +%s)-s ))s"
chk "unmounted on host after stop" '! grep -q " $F fuse" /proc/mounts'
docker run --rm -v $T:/t $IMG rm /t/fake/BLOCK
docker start t2de2e >/dev/null; waitfor mnt
chk "pending upload resumed" 'waitfor "[ \$(msgs) -gt $N ]"'
waitfor '[ "$(sha1sum < "$F/Müsik/pending.flac")" = "$S" ]'
chk "pending file intact" '[ "$(sha1sum < "$F/Müsik/pending.flac")" = "$S" ]'
# crash
docker kill t2de2e >/dev/null; docker start t2de2e >/dev/null; sleep 1
chk "remounted after kill" "waitfor mnt"
chk "readable after kill" '[ "$(sha1sum < "$F/Müsik/Lied ä.flac")" = "$S" ]'
# rclone dies
docker exec t2de2e sh -c 'for p in /proc/[0-9]*; do [ "$(cat $p/comm)" = rclone ] && kill -9 ${p#/proc/}; done'; sleep 4
chk "remounted after rclone crash" "waitfor mnt"
chk "delete works" 'rm "$F/Müsik/pending.flac" && ! [ -e "$F/Müsik/pending.flac" ]'
U=http://127.0.0.1:3997
for p in / /app.js /bridge.js /umbrel.css /style.css /assets/icon.png; do chk "GET $p" "curl -sf -o /dev/null $U$p"; done
chk "page loads the bridge" "curl -s $U/ | grep -q bridge.js"
chk "API answers and is signed in" "curl -s -XPOST -H X-Tele2Drive:1 $U/api/estado -d '[]' | grep -q '\"status\":\"montado\"'"
chk "API refuses calls without the header" "curl -s -XPOST $U/api/estado -d '[]' | grep -q Forbidden"
docker stop -t 30 t2de2e >/dev/null; docker rm -v t2de2e >/dev/null; rm -f /tmp/a.bin
exit $FAILED
