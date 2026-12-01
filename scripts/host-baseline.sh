#!/usr/bin/env bash
# Baseline a fresh Ubuntu VPS before/after installing Coolify.
# Run as root: sudo SSH_PORT=22 ENABLE_COTURN=0 bash scripts/host-baseline.sh
#
# This does NOT install Docker (Coolify's installer does) and does NOT open
# application ports. Docker-published ports bypass UFW, so keep the provider
# firewall authoritative: 22/80/443 only, plus TURN ports if ENABLE_COTURN=1.
set -euo pipefail

SSH_PORT="${SSH_PORT:-22}"
ENABLE_COTURN="${ENABLE_COTURN:-0}"
SWAP_SIZE="${SWAP_SIZE:-2G}"

log() { printf '\n==> %s\n' "$*"; }
warn() { printf '\nWARNING: %s\n' "$*" >&2; }

if [ "$(id -u)" -ne 0 ]; then
    echo "Run as root (sudo)." >&2
    exit 1
fi

if [ -r /etc/os-release ]; then
    . /etc/os-release
    case "${ID:-}:${VERSION_ID:-}" in
        ubuntu:24.04|ubuntu:26.04) ;;
        *) warn "Expected Ubuntu 24.04/26.04; continuing on ${PRETTY_NAME:-unknown}." ;;
    esac
fi

log "Installing baseline packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get -y upgrade
apt-get install -y --no-install-recommends \
    ca-certificates curl ufw fail2ban unattended-upgrades python3

log "Setting timezone UTC + NTP"
timedatectl set-timezone UTC
systemctl enable --now systemd-timesyncd || true

log "Configuring ${SWAP_SIZE} swap"
if swapon --show | grep -q .; then
    echo "Swap already active; leaving it alone."
else
    if [ ! -f /swapfile ]; then
        fallocate -l "$SWAP_SIZE" /swapfile 2>/dev/null \
            || dd if=/dev/zero of=/swapfile bs=1M count=2048 status=none
    fi
    chmod 600 /swapfile
    mkswap /swapfile >/dev/null
    swapon /swapfile
    grep -q '^/swapfile ' /etc/fstab \
        || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

log "Applying sysctl limits"
cat >/etc/sysctl.d/99-buildrs.conf <<'EOF'
vm.swappiness=10
vm.vfs_cache_pressure=50
fs.inotify.max_user_watches=524288
net.core.somaxconn=4096
EOF
sysctl --system >/dev/null

log "Bounding journald disk use"
mkdir -p /etc/systemd/journald.conf.d
cat >/etc/systemd/journald.conf.d/99-buildrs.conf <<'EOF'
[Journal]
SystemMaxUse=200M
EOF
systemctl restart systemd-journald

log "Enabling unattended security upgrades (no automatic reboot)"
cat >/etc/apt/apt.conf.d/20auto-upgrades <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
EOF
systemctl enable --now unattended-upgrades

log "Hardening SSH (key-only) if an authorized key is present"
HAVE_KEYS=0
[ -s /root/.ssh/authorized_keys ] && HAVE_KEYS=1
if [ -n "${SUDO_USER:-}" ] && [ -s "/home/${SUDO_USER}/.ssh/authorized_keys" ]; then
    HAVE_KEYS=1
fi
if [ "$HAVE_KEYS" -eq 1 ]; then
    mkdir -p /etc/ssh/sshd_config.d
    cat >/etc/ssh/sshd_config.d/99-buildrs-hardening.conf <<'EOF'
PermitRootLogin prohibit-password
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
X11Forwarding no
MaxAuthTries 3
EOF
    if sshd -t; then
        systemctl reload ssh
    else
        warn "sshd config test failed; not reloading. Fix /etc/ssh/sshd_config.d/99-buildrs-hardening.conf."
    fi
else
    warn "No authorized_keys found for root/${SUDO_USER:-current user}; skipping password-auth disable to avoid lockout."
fi

log "Configuring UFW (provider firewall remains authoritative)"
ufw allow "${SSH_PORT}/tcp" comment 'SSH'
ufw allow 80/tcp comment 'HTTP'
ufw allow 443/tcp comment 'HTTPS'
if [ "$ENABLE_COTURN" = "1" ]; then
    ufw allow 3478/tcp comment 'coturn'
    ufw allow 3478/udp comment 'coturn'
    ufw allow 5349/tcp comment 'coturn TLS'
    ufw allow 5349/udp comment 'coturn DTLS'
    ufw allow 49152:65535/udp comment 'coturn relay'
fi
ufw --force enable
ufw status verbose

log "Enabling fail2ban for sshd"
cat >/etc/fail2ban/jail.d/buildrs.local <<'EOF'
[sshd]
enabled = true
backend = systemd
EOF
systemctl enable --now fail2ban

log "Configuring Docker log rotation (if Docker is already installed)"
if command -v docker >/dev/null 2>&1; then
    if [ -f /etc/docker/daemon.json ]; then
        cp -a /etc/docker/daemon.json "/etc/docker/daemon.json.bak.$(date +%s)"
    fi
    python3 - <<'PY'
import json
import os

path = '/etc/docker/daemon.json'
data = {}
if os.path.exists(path):
    with open(path, encoding='utf-8') as handle:
        data = json.load(handle)
log_opts = data.setdefault('log-opts', {})
log_opts['max-size'] = '10m'
log_opts['max-file'] = '3'
with open(path, 'w', encoding='utf-8') as handle:
    json.dump(data, handle, indent=2)
    handle.write('\n')
PY
    systemctl restart docker
    warn "Docker restarted to apply log rotation; running containers were restarted."
else
    echo "Docker not installed yet; Coolify installs it and sets log rotation."
fi

log "Host baseline complete"
echo "Next: install Coolify, create its dashboard DNS record, and keep the provider firewall at 22/80/443."
echo "Do not expose 3000, 3001, MongoDB, or Redis publicly. Docker bypasses plain UFW rules."
