# VPN portal: Gluetun (https://github.com/qdm12/gluetun) plus a small web
# interface that signs in to the VPN, starts and stops Gluetun, and passes on
# the JDownloader and Firefox screens. Node's standard library only.
FROM qmcgaw/gluetun:v3.41.3@sha256:fa19cc76b2af13d57a8d3dc3066f2ada061b1c761b8aecf989b3877c0486e027

# Raise when something in this folder changes; the image tag is this value.
ARG IMAGE_VERSION=1.1.0

RUN apk add --no-cache nodejs tini
COPY portal/ /portal/
# Countries and cities to choose from, taken from Gluetun's own server list.
RUN mkdir -p /tmp/s \
    && for p in cyberghost protonvpn mullvad nordvpn surfshark; do \
         /gluetun-entrypoint format-servers -$p -format json -output /tmp/s/$p.json || exit 1; \
       done \
    && node /portal/locations.js /tmp/s /portal/locations.json \
    && rm -rf /tmp/s /gluetun/servers.json

ENTRYPOINT ["/sbin/tini", "--", "node", "/portal/main.js"]
EXPOSE 8090/tcp
HEALTHCHECK --interval=3s --timeout=3s --start-period=20s --retries=5 \
  CMD wget -q -O /dev/null http://127.0.0.1:8090/alive || exit 1
