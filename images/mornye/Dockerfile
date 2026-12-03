# Mornye (Flutter desktop music player) streamed to the browser via Selkies,
# the same base Umbrel's own Obsidian app uses.
FROM ghcr.io/linuxserver/baseimage-selkies:debiantrixie@sha256:793fc3628ad6e089aecfd9f862de3ad5d9df05f1db783363c812f77d6541ccc3

ARG MORNYE_VERSION=v5.4.5
# SHA-256 of Mornye-<MORNYE_VERSION>-linux-amd64.deb, from SHA256SUMS.txt
# of that release. Update it together with MORNYE_VERSION; the build fails
# if the download does not match.
ARG MORNYE_SHA256=da097cc588201f282bb27a138c207761e23c275eaa2f144a6cff4622287a52b2
# Bump when the image changes but Mornye does not; the workflow tags
# the image <MORNYE_VERSION>-r<IMAGE_REV> (see build-mornye.yml).
ARG IMAGE_REV=3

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
