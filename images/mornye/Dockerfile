# Mornye (Flutter desktop music player) streamed to the browser via Selkies,
# the same base Umbrel's own Obsidian app uses.
FROM ghcr.io/linuxserver/baseimage-selkies:debiantrixie@sha256:793fc3628ad6e089aecfd9f862de3ad5d9df05f1db783363c812f77d6541ccc3

ARG MORNYE_VERSION=v5.5.1
# SHA-256 of Mornye-<MORNYE_VERSION>-linux-amd64.deb, from SHA256SUMS.txt
# of that release. Update it together with MORNYE_VERSION; the build fails
# if the download does not match.
ARG MORNYE_SHA256=07bff3758bcb20bd91c1f19b67bbfea11fe874f4462d7d41d174d5ced7c50578
# Bump when the image changes but Mornye does not; the workflow tags
# the image <MORNYE_VERSION>-r<IMAGE_REV> (see build-mornye.yml).
ARG IMAGE_REV=1

# Windows get title bars and are not maximized, so they can be moved.
# NO_DECOR must stay unset (the base checks only whether it exists);
# NO_FULL stops labwc from maximizing every window.
ENV TITLE=Mornye \
    NO_GAMEPAD=true \
    NO_FULL=true \
    PIXELFLUX_WAYLAND=true

COPY install-mornye.sh /tmp/install-mornye.sh
RUN bash /tmp/install-mornye.sh "${MORNYE_VERSION}" "${MORNYE_SHA256}"

COPY /root /

EXPOSE 3000
VOLUME /config
