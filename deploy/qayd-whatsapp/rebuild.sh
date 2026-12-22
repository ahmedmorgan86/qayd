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
# No session is created here, on purpose.
#
# This script used to create one named "qayd". The app never reads that name: it asks for
# qayd-c<companyId> (sessionNameFor in src/whatsapp.js), one session per company, and it logs out
# any session that is not of that shape. So the session this script made was a session nobody
# owned - built on every rebuild, read by nobody, and logged out the first time a company pressed
# link. The session is created by the app when a company asks to link its phone, with the webhook
# set on it at that moment; a rebuild only has to leave the provider running and empty.
echo "Server up. Nothing is linked: each company creates its own session (qayd-c<companyId>) from the Qayd screen."
