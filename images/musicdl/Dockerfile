# musicdl (https://github.com/CharlesPikachu/musicdl) with its official web
# UI example "Soundtrack" (examples/claudeai-modern-web-music-player).
# musicdl is licensed under the PolyForm Noncommercial License 1.0.0.
FROM python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016

# musicdl release on PyPI.
ARG MUSICDL_VERSION=2.14.2
# Upstream commit the web UI files are taken from.
ARG WEBUI_COMMIT=7f7ec14f0b1a2360316721efd4ed0c2b1d30b072
# update-musicdl.yml keeps both current and tags the image
# <MUSICDL_VERSION>-<first 7 characters of WEBUI_COMMIT>.

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

RUN pip install "musicdl==${MUSICDL_VERSION}" "flask>=3.0,<4" "requests>=2.31,<3"

# The web UI, unchanged, from the pinned commit.
ADD https://raw.githubusercontent.com/CharlesPikachu/musicdl/${WEBUI_COMMIT}/examples/claudeai-modern-web-music-player/app.py /app/app.py
ADD https://raw.githubusercontent.com/CharlesPikachu/musicdl/${WEBUI_COMMIT}/examples/claudeai-modern-web-music-player/static/index.html /app/static/index.html
ADD https://raw.githubusercontent.com/CharlesPikachu/musicdl/${WEBUI_COMMIT}/examples/claudeai-modern-web-music-player/static/style.css /app/static/style.css
ADD https://raw.githubusercontent.com/CharlesPikachu/musicdl/${WEBUI_COMMIT}/examples/claudeai-modern-web-music-player/static/app.js /app/static/app.js
ADD https://raw.githubusercontent.com/CharlesPikachu/musicdl/${WEBUI_COMMIT}/LICENSE /app/LICENSE

# Fail the build now, not at runtime, if the web UI cannot import.
RUN chmod -R a+rX /app && mkdir -p /app/downloads && chmod 1777 /app/downloads \
    && cd /tmp && python -c "import sys; sys.path.insert(0, '/app'); import app; print('web ui ok')"

# Its own start block binds to 127.0.0.1 only; run the same Flask app on all
# interfaces instead, so Umbrel's app proxy can reach it.
WORKDIR /data
EXPOSE 5000
CMD ["python", "-c", "import sys; sys.path.insert(0, '/app'); import app; app.app.run(host='0.0.0.0', port=5000, threaded=True, debug=False)"]
