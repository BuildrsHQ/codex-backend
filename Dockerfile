# syntax=docker/dockerfile:1.7
# Backend image. Build/deps stage carries the toolchain for native addons
# (node-pty, bcrypt); the runtime stage is the slim image without compilers.
FROM node:24-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530 AS deps
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:24-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530 AS runtime
WORKDIR /app
ENV NODE_ENV=production
# CA bundle for outbound TLS (Atlas, OpenRouter, R2, payment providers) plus
# current Debian security updates for the runtime packages.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl openssh-client \
    && DEBIAN_FRONTEND=noninteractive apt-get upgrade -y \
    && rm -rf /var/lib/apt/lists/*

# npm 11.19 (bundled with Node 24) still carries vulnerable brace-expansion
# and undici. npm 12.2.3 requires Node >=24.15 and ships the patched versions;
# the backend needs npm at runtime for project validation.
RUN npm install -g npm@12.2.3 \
        --fetch-retries=6 \
        --fetch-retry-mintimeout=20000 \
        --fetch-retry-maxtimeout=120000 \
        --fetch-timeout=300000 \
    && npm cache clean --force

COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json package-lock.json server.js ./
COPY --chown=node:node routes ./routes
COPY --chown=node:node models ./models
COPY --chown=node:node utils ./utils
COPY --chown=node:node config ./config
COPY --chown=node:node middleware ./middleware
COPY --chown=node:node server ./server
COPY --chown=node:node scripts ./scripts
COPY --chown=node:node docs/regionalPricing.json ./docs/regionalPricing.json

# Writable runtime dirs owned by the non-root user (R2 is preferred; these are
# only for local/fallback storage and scratch).
RUN mkdir -p uploads temp sandboxes && chown -R node:node uploads temp sandboxes

USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:3000/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
STOPSIGNAL SIGTERM
CMD ["node", "server.js"]
