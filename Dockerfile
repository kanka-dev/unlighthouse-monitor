FROM node:26.15.1-alpine3.25@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33

RUN apk upgrade --no-cache \
    && apk add --no-cache chromium nss freetype harfbuzz ca-certificates \
        ttf-freefont font-noto-emoji bash curl tini tzdata

ARG SUPERCRONIC_VERSION=v0.2.52
ARG SUPERCRONIC_SHA256=e618162b8c48b42027460defcfebf68349011c99c65e263a9965623a035be48f
RUN test "$(apk --print-arch)" = x86_64 \
    && curl -fsSL --retry 3 -o /usr/local/bin/supercronic \
        "https://github.com/aptible/supercronic/releases/download/${SUPERCRONIC_VERSION}/supercronic-linux-amd64" \
    && echo "${SUPERCRONIC_SHA256}  /usr/local/bin/supercronic" | sha256sum -c - \
    && chmod 0755 /usr/local/bin/supercronic

ENV PUPPETEER_SKIP_DOWNLOAD=true \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium-browser \
    CHROME_PATH=/usr/bin/chromium-browser \
    PATH="/app/node_modules/.bin:${PATH}" \
    NODE_ENV=production

# Keep the scanner in the parent lookup path for both CommonJS and ESM.
WORKDIR /app
COPY scanner/package.json scanner/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY scripts/package.json scripts/package-lock.json ./scripts/
RUN npm ci --prefix scripts --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force

COPY scripts/*.js ./scripts/
COPY unlighthouse.config.ts crontab ./
RUN sed -i 's/\r$//' scripts/*.js crontab \
    && chmod 0755 scripts/*.js \
    && mkdir -p /reports /state && chown 1000:1000 /reports /state

# The application and its dependencies stay root-owned. Allow a read-only
# root filesystem with a writable /tmp and a separate reports mount.
ENV HOME=/tmp
USER 1000:1000
RUN supercronic -test /app/crontab \
    && "$CHROME_PATH" --version \
    && unlighthouse-ci --version \
    && lighthouse --version \
    && cd scripts && node --input-type=module -e "await import('lighthouse/core/index.js')"

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["flock", "-n", "/state/worker.lock", "node", "/app/scripts/scheduler.js"]
