#!/bin/bash
# Health probe for one app container, run on the deployment VPS.
# Usage: deploy-probe.sh <container> <port> <path>...
# Prints one line per attempted path ("CODE <path> <status>"), an "OK" line
# for the first path that answers below 500, and a "STATE" line describing the
# container so the caller can tell a crash loop from a slow boot.
name="$1"
port="$2"
shift 2

read -r running restarting restarts < <(docker inspect -f '{{.State.Running}} {{.State.Restarting}} {{.RestartCount}}' "$name" 2>/dev/null)
echo "STATE ${running:-false} ${restarting:-false} ${restarts:-0}"

ip=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' "$name" 2>/dev/null | awk '{print $1}')

for p in "$@"; do
  if [ -n "$ip" ] && command -v curl >/dev/null 2>&1; then
    code=$(curl -s -o /dev/null -m 4 -w '%{http_code}' "http://$ip:$port$p")
  else
    code=$(docker exec "$name" sh -c "wget -q -S -O /dev/null -T 4 http://127.0.0.1:$port$p 2>&1 | awk '/HTTP\//{c=\$2} END{print c}'" 2>/dev/null)
  fi
  code=${code:-000}
  echo "CODE $p $code"
  case "$code" in
    000|5??) ;;
    *) echo "OK $p $code"; exit 0 ;;
  esac
done
