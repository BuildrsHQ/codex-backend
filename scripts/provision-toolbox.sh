#!/usr/bin/env bash
# Build the editor terminal image on the deploy/sandbox VPS. Run ON THE VPS:
#
#   bash scripts/provision-toolbox.sh
#
# The backend defaults to IDE_TOOLBOX_IMAGE=buildrs/toolbox:latest
# (utils/vpsShell.js); set the same value there if you override it.
set -euo pipefail
cd "$(dirname "$0")/.."

IMAGE="${IDE_TOOLBOX_IMAGE:-buildrs/toolbox:latest}"

echo "== Building $IMAGE =="
docker build -t "$IMAGE" -f scripts/toolbox.Dockerfile scripts

echo
echo "== Smoke run =="
docker run --rm "$IMAGE" bash -lc 'git --version && node --version && python3 --version && echo OK'

echo
echo "Done. The editor terminal can now start $IMAGE."
