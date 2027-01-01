# Tele2Drive without Electron: upstream's engine and page, served by server/server.js.
# Unofficial build of https://github.com/dimzfrantic/Tele2Drive, itself a fork of
# Xerife TeleDisco, created by Xerife Tech. Contains no Telegram app key.
FROM node:24-bookworm-slim AS build
# Pins kept current by .github/workflows/update-tele2drive.yml
ARG T2D_VERSION=0.11.3
ARG T2D_COMMIT=af558940f93020eaf0f484829c14a46c81561ee8
ARG RCLONE_VERSION=1.76.1
ARG RCLONE_SHA256=76e009a1d5d9325eeec3f9e0f6140c48f7b06a8cc66cec4d8ce8f1024ffa6c31
RUN apt-get update && apt-get install -y --no-install-recommends git curl unzip ca-certificates
WORKDIR /app
RUN git init -q . \
 && git fetch -q --depth 1 https://github.com/dimzfrantic/Tele2Drive.git "$T2D_COMMIT" \
 && git checkout -q FETCH_HEAD && test "$(git rev-parse HEAD)" = "$T2D_COMMIT" \
 && npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
 && test "$(node -p "require('./package.json').version")" = "$T2D_VERSION"
COPY server ./server
RUN node server/check-upstream.js
RUN curl -fsSLo /tmp/r.zip "https://downloads.rclone.org/v${RCLONE_VERSION}/rclone-v${RCLONE_VERSION}-linux-amd64.zip" \
 && echo "${RCLONE_SHA256}  /tmp/r.zip" | sha256sum -c - \
 && unzip -qj /tmp/r.zip '*/rclone' -d /usr/local/bin && chmod 755 /usr/local/bin/rclone

FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends fuse3 ca-certificates \
 && rm -rf /var/lib/apt/lists/*
# Newer Ubuntu/Debian hosts ship an AppArmor profile for /usr/bin/fusermount3. It is matched by path,
# even in a container started with apparmor:unconfined, and refuses mounts below /drive.
RUN mkdir -p /opt/fuse && mv /usr/bin/fusermount3 /opt/fuse/fusermount3 \
 && ln -s fusermount3 /opt/fuse/fusermount
ENV PATH=/opt/fuse:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
COPY --from=build /usr/local/bin/rclone /usr/local/bin/rclone
WORKDIR /app
COPY --from=build /app/package.json /app/LICENSE /app/LICENCA.txt ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/src ./src
COPY --from=build /app/renderer ./renderer
COPY --from=build /app/assets/icon.png ./assets/icon.png
COPY server ./server
RUN chmod 755 server/rclone-umbrel.sh && node --check server/server.js
ENV NODE_ENV=production DATA_DIR=/data MOUNT_POINT=/drive/Telegram PORT=3000
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s \
  CMD node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "server/server.js"]
