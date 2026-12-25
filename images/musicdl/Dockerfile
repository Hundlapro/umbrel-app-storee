# musicdl (https://github.com/CharlesPikachu/musicdl) with its official web
# UI example "Soundtrack" (examples/claudeai-modern-web-music-player),
# patched by patch_webui.py to offer more sources, with extras.py for lyrics,
# tags and HLS playback.
# musicdl is licensed under the PolyForm Noncommercial License 1.0.0.
FROM python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016

# musicdl release on PyPI.
ARG MUSICDL_VERSION=2.14.2
# Upstream commit the web UI files are taken from.
ARG WEBUI_COMMIT=7f7ec14f0b1a2360316721efd4ed0c2b1d30b072
# Raise by one when patch_webui.py or this file change in a way the app
# should be updated for.
ARG PATCH_REV=5
# The workflows tag the image and set the app version to
# <MUSICDL_VERSION>-<first 7 characters of WEBUI_COMMIT>-p<PATCH_REV>;
# update-musicdl.yml keeps MUSICDL_VERSION and WEBUI_COMMIT current.

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

# ffmpeg: musicdl uses it to remux HLS streams and convert audio.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*

RUN pip install "musicdl==${MUSICDL_VERSION}" "flask>=3.0,<4" "requests>=2.31,<3"

# The web UI from the pinned commit.
ADD https://raw.githubusercontent.com/CharlesPikachu/musicdl/${WEBUI_COMMIT}/examples/claudeai-modern-web-music-player/app.py /app/app.py
ADD https://raw.githubusercontent.com/CharlesPikachu/musicdl/${WEBUI_COMMIT}/examples/claudeai-modern-web-music-player/static/index.html /app/static/index.html
ADD https://raw.githubusercontent.com/CharlesPikachu/musicdl/${WEBUI_COMMIT}/examples/claudeai-modern-web-music-player/static/style.css /app/static/style.css
ADD https://raw.githubusercontent.com/CharlesPikachu/musicdl/${WEBUI_COMMIT}/examples/claudeai-modern-web-music-player/static/app.js /app/static/app.js
ADD https://raw.githubusercontent.com/CharlesPikachu/musicdl/${WEBUI_COMMIT}/LICENSE /app/LICENSE
COPY patch_webui.py smoke_test.py /build/
COPY extras.py /app/

# Patch the web UI, then fail the build now, not at runtime, if it does not
# import, if a source is unknown to musicdl, or if /api/sources is wrong.
# The check runs as the user the app runs as, and what it leaves in /tmp stays
# out of the image (a root-owned cache folder there broke playback once).
RUN python /build/patch_webui.py /app/app.py \
    && chmod -R a+rX /app && mkdir -p /app/downloads && chmod 1777 /app/downloads \
    && cd /tmp && HOME=/tmp setpriv --reuid=1000 --regid=1000 --clear-groups python /build/smoke_test.py \
    && rm -rf /tmp/*

# Its own start block binds to 127.0.0.1 only; run the same Flask app on all
# interfaces instead, so Umbrel's app proxy can reach it.
WORKDIR /data
EXPOSE 5000
CMD ["python", "-c", "import sys; sys.path.insert(0, '/app'); import app; app.app.run(host='0.0.0.0', port=5000, threaded=True, debug=False)"]
