#!/usr/bin/env bash
# Build both images and prove they run: backend health + frontend page.
# Requires Docker. Uses throwaway Mongo/Redis containers and a private network.
# Images are pinned; no host ports are exposed beyond loopback.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

BACKEND_IMAGE="${BACKEND_IMAGE:-buildrs-backend:smoke}"
FRONTEND_IMAGE="${FRONTEND_IMAGE:-buildrs-frontend:smoke}"
MONGO_IMAGE="mongo:7@sha256:41e8195b2791692695e1dc9bd21cd51d0a3af05fff8ace9304a5c1acf94f1ae1"
REDIS_IMAGE="redis:7@sha256:6b645a37f49b0546582468706b32e71a8b7fbb5ba4583d0f9e27a8004716b738"

SUFFIX="$$"
NET="buildrs-smoke-$SUFFIX"
MONGO="buildrs-smoke-mongo-$SUFFIX"
REDIS="buildrs-smoke-redis-$SUFFIX"
BACKEND="buildrs-smoke-backend-$SUFFIX"
FRONTEND="buildrs-smoke-frontend-$SUFFIX"

cleanup() {
  docker rm -f "$FRONTEND" "$BACKEND" "$REDIS" "$MONGO" >/dev/null 2>&1 || true
  docker network rm "$NET" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker build -t "$BACKEND_IMAGE" .
docker build -f buildrs-frontend/Dockerfile \
  --build-arg NEXT_PUBLIC_API_URL=http://127.0.0.1:3000 \
  --build-arg NEXT_PUBLIC_SOCKET_URL=http://127.0.0.1:3000 \
  -t "$FRONTEND_IMAGE" .

docker network create "$NET" >/dev/null
docker run -d --name "$MONGO" --network "$NET" "$MONGO_IMAGE" >/dev/null
docker run -d --name "$REDIS" --network "$NET" "$REDIS_IMAGE" >/dev/null

docker run -d --name "$BACKEND" --network "$NET" -p 127.0.0.1:3000:3000 \
  -e NODE_ENV=production \
  -e MONGODB_URI="mongodb://$MONGO:27017/buildrs_smoke" \
  -e JWT_SECRET="smoke-test-jwt-secret-at-least-32-chars" \
  -e SECRET_ENCRYPTION_KEY="$(printf 'a%.0s' $(seq 1 64))" \
  -e FRONTEND_URL="http://127.0.0.1:3001" \
  -e REDIS_URL="redis://$REDIS:6379/0" \
  -e R2_ACCOUNT_ID=smoke \
  -e R2_ACCESS_KEY_ID=smoke \
  -e R2_SECRET_ACCESS_KEY=smoke \
  -e R2_BUCKET=smoke \
  -e R2_PUBLIC_URL="http://127.0.0.1:9000" \
  "$BACKEND_IMAGE" >/dev/null

for i in $(seq 1 45); do
  if curl -fsS http://127.0.0.1:3000/readyz >/dev/null; then break; fi
  if [ "$i" -eq 45 ]; then
    echo "backend failed to become ready" >&2
    docker logs "$BACKEND" >&2
    exit 1
  fi
  sleep 2
done
curl -fsS http://127.0.0.1:3000/healthz >/dev/null
curl -fsS http://127.0.0.1:3000/api/health >/dev/null

docker run -d --name "$FRONTEND" -p 127.0.0.1:3001:3001 "$FRONTEND_IMAGE" >/dev/null
for i in $(seq 1 45); do
  if curl -fsS http://127.0.0.1:3001/ >/dev/null; then break; fi
  if [ "$i" -eq 45 ]; then
    echo "frontend failed to become healthy" >&2
    docker logs "$FRONTEND" >&2
    exit 1
  fi
  sleep 2
done

echo "docker smoke OK: backend /api/health, frontend /"
