# syntax=docker/dockerfile:1.7
# Backend image. Build/deps stage carries the toolchain for native addons
# (node-pty, bcrypt); the runtime stage is the slim image without compilers.
FROM node:20-bookworm-slim@sha256:2cf067cfed83d5ea958367df9f966191a942351a2df77d6f0193e162b5febfc0 AS deps
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:20-bookworm-slim@sha256:2cf067cfed83d5ea958367df9f966191a942351a2df77d6f0193e162b5febfc0 AS runtime
WORKDIR /app
ENV NODE_ENV=production
# CA bundle for outbound TLS (Atlas, OpenRouter, R2, payment providers).
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json package-lock.json server.js ./
COPY --chown=node:node routes ./routes
COPY --chown=node:node models ./models
COPY --chown=node:node utils ./utils
COPY --chown=node:node config ./config
COPY --chown=node:node middleware ./middleware
COPY --chown=node:node server ./server
COPY --chown=node:node scripts ./scripts

# Writable runtime dirs owned by the non-root user (R2 is preferred; these are
# only for local/fallback storage and scratch).
RUN mkdir -p uploads temp && chown -R node:node uploads temp

USER node
EXPOSE 3000
STOPSIGNAL SIGTERM
CMD ["node", "server.js"]
