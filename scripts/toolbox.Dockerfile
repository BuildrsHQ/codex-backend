# Interactive workspace image for the editor terminal (utils/vpsShell.js).
# The backend starts it as:
#   docker run ... --user 1000:1000 --read-only --tmpfs /workspace ... \
#     buildrs/toolbox:latest sleep infinity
# then `docker exec -it <container> bash`.
#
# Keep this image small but useful: git/curl for the common workflow, plus
# Node and Python so the shell can run project tooling without extra setup.
FROM node:22-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive \
    LANG=C.UTF-8 \
    LC_ALL=C.UTF-8 \
    NPM_CONFIG_PREFIX=/tmp/npm-global \
    PATH=/tmp/npm-global/bin:$PATH

RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        bash \
        ca-certificates \
        curl \
        wget \
        git \
        openssh-client \
        less \
        procps \
        jq \
        unzip \
        zip \
        ripgrep \
        python3 \
        python3-pip \
        python3-venv \
        build-essential \
        vim-tiny \
        nano \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /workspace
# node:22-bookworm-slim already provides uid/gid 1000 as the `node` user.
USER 1000:1000

CMD ["sleep", "infinity"]
