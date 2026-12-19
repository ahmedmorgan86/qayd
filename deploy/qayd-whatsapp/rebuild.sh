#!/bin/bash
# Rebuild the Qayd WhatsApp server from scratch on a fresh Oracle Always Free AMD micro.
# Usage: sudo bash rebuild.sh <public-host>
set -euo pipefail
HOST="${1:-92-6-128-157.sslip.io}"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y docker.io docker-compose-v2 ufw curl jq ca-certificates openssl
if ! swapon --show | grep -q swapfile; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
echo 'vm.swappiness=20' > /etc/sysctl.d/99-swap.conf; sysctl --system >/dev/null
systemctl enable --now docker
ufw --force reset >/dev/null; ufw default deny incoming >/dev/null; ufw default allow outgoing >/dev/null
ufw allow 22/tcp >/dev/null; ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; ufw --force enable >/dev/null
mkdir -p /opt/qayd-wa/sessions /opt/qayd-wa/caddy_data /opt/qayd-wa/caddy_config
cd /opt/qayd-wa
if [ ! -s .env ]; then umask 077; printf 'WAHA_API_KEY=%s\n' "$(openssl rand -hex 24)" > .env; chmod 600 .env; fi
cat > Caddyfile <<CADDY
{
  auto_https disable_redirects
}
https://$HOST {
  encode zstd gzip
  header {
    Strict-Transport-Security "max-age=31536000"
    X-Content-Type-Options "nosniff"
    -Server
  }
  reverse_proxy 127.0.0.1:3000
}
http://$HOST {
  redir https://$HOST{uri} permanent
}
CADDY
docker compose up -d
sleep 40
K=$(grep '^WAHA_API_KEY=' .env | cut -d= -f2)
curl -s -X POST http://127.0.0.1:3000/api/sessions/ -H "X-Api-Key: $K" -H 'Content-Type: application/json' \
  -d '{"name":"qayd","start":true}' >/dev/null || true
echo "Server up. Open https://$HOST and link the phone by QR."
