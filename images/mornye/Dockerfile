# Mornye (Flutter desktop music player) streamed to the browser via Selkies,
# the same base Umbrel's own Obsidian app uses.
FROM ghcr.io/linuxserver/baseimage-selkies:debiantrixie@sha256:793fc3628ad6e089aecfd9f862de3ad5d9df05f1db783363c812f77d6541ccc3

ARG MORNYE_VERSION=v5.4.5
# Bump when the image changes but Mornye does not; the workflow tags
# the image <MORNYE_VERSION>-r<IMAGE_REV> (see build-mornye.yml).
ARG IMAGE_REV=2

# Mornye and Chromium share one desktop as two windows with title bars.
# NO_DECOR must stay unset (the base checks only whether it exists);
# NO_FULL stops labwc from maximizing every window, so they can be moved.
ENV TITLE=Mornye \
    NO_GAMEPAD=true \
    NO_FULL=true \
    BROWSER=chromium \
    PIXELFLUX_WAYLAND=true

COPY install-mornye.sh /tmp/install-mornye.sh
RUN bash /tmp/install-mornye.sh "${MORNYE_VERSION}"

COPY /root /

EXPOSE 3000
VOLUME /config
