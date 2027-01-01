#!/bin/sh
# Called by upstream's mounter in place of rclone. Two changes to its command line:
#  - URL and token go into a config file with a fixed remote name. rclone names its cache folder
#    after the remote; with the random port/token on the command line every start would get a new
#    folder and uploads still waiting in the old one would be stranded.
#  - the mount is readable and writable for umbrelOS and other apps (uid/gid 1000).
set -eu
umask 077
conf="${RCLONE_CONF_FILE:-/run/tele2drive-rclone.conf}"
url=""; token=""; n=$#
while [ "$n" -gt 0 ]; do
  a=$1; shift; n=$((n - 1))
  case "$a" in
    --webdav-url=*) url=${a#*=} ;;
    --webdav-bearer-token=*) token=${a#*=} ;;
    --webdav-vendor=*|--config=*) ;;
    :webdav:) set -- "$@" tele2drive: ;;
    *) set -- "$@" "$a" ;;
  esac
done
printf '[tele2drive]\ntype = webdav\nvendor = other\nurl = %s\nbearer_token = %s\n' "$url" "$token" > "$conf"
exec /usr/local/bin/rclone "$@" --config="$conf" --allow-other \
  --uid="${PUID:-1000}" --gid="${PGID:-1000}" --umask=002
