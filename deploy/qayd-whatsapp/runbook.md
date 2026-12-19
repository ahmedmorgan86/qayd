# Qayd WhatsApp server — runbook

**Server:** `qayd-whatsapp` — Oracle Cloud Always Free, shape `VM.Standard.E2.1.Micro` (AMD, 1/8 OCPU, 1 GB RAM + 2 GB swap), home region Frankfurt, availability domain **AD-2** (the only AD where the micro shape can be created).
**Public IP:** 92.6.128.157 · **URL:** https://92-6-128-157.sslip.io (Caddy + Let's Encrypt, HTTP-01 on port 80)
**Stack:** Docker → `qayd-waha` (WAHA, NOWEB engine, bound to 127.0.0.1:3000) + `qayd-caddy` (host network, 80/443)
**Files on server:** `/opt/qayd-wa/{docker-compose.yml,Caddyfile,.env,sessions/,rebuild.sh}`
**Secrets:** vault entries `QAYD WAHA API key (92-6-128-157.sslip.io)` and `Qayd WhatsApp server SSH key (ubuntu@92.6.128.157)`

## Liveness check (cheapest)
```
curl -s -H "X-Api-Key: $WAHA_API_KEY" https://92-6-128-157.sslip.io/api/sessions/qayd
```
- `200` + `"status":"WORKING"` → healthy and the phone is linked.
- `200` + `"status":"SCAN_QR_CODE"` → server alive but the session needs a QR scan.
- `200` + `"status":"FAILED"` → session dropped; `POST /api/qayd/restart`, if it stays FAILED then logout + scan a new QR.
- `401` without the key → still proves TLS + Caddy + WAHA are up.
- No answer at all → check the instance state in the Oracle console, then `sudo docker compose -f /opt/qayd-wa/docker-compose.yml ps` over SSH.

## If Oracle reclaims the VM (idle-reclamation policy: CPU p95 < 20% and network < 20% over 7 days)
1. Oracle console → Compute → Instances → **Create instance**: name `qayd-whatsapp`, compartment root, **AD-2**, image **Canonical Ubuntu 24.04**, shape **VM.Standard.E2.1.Micro**, new VCN `qayd-vcn` + public subnet, public IPv4, boot volume default (~47 GB), paste the SSH public key from the vault entry.
2. Open **ingress 80 and 443** (TCP, 0.0.0.0/0) on the new VCN's default security list (22 is already there).
3. `scp rebuild.sh ubuntu@<new-ip>:/tmp/ && ssh ubuntu@<new-ip> 'sudo bash /tmp/rebuild.sh <new-host>'` — installs Docker/WAHA/Caddy, sets the firewall to 22/80/443, creates `.env` with a fresh API key, and starts the stack.
4. Put the **new API key** in the vault and in the Qayd app's env, and update `WAHA_BASE_URL` to the new host.
5. Link the phone again (QR).

**Session recovery:** the WhatsApp session lives in `/opt/qayd-wa/sessions`. If the boot volume survives (instance stopped, not terminated), restarting the stack brings the session back with no QR scan. If the VM was terminated, a QR scan is required — there is no free off-box copy of the session.

## After any reboot
Nothing to do: `restart: unless-stopped` brings both containers back and `WHATSAPP_RESTART_ALL_SESSIONS=True` resumes the session (verified once on Dec 19, 2026).

## Watchdog
`/etc/cron.d/qayd-wa-health` runs every 5 minutes: if `GET /health` does not answer `401`, it restarts the WAHA container and logs to `/var/log/qayd-wa-health.log`. A `401` is the normal, healthy answer (the API key is set).
