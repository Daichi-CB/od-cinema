#!/usr/bin/env bash
# OD CINEMA: put the full platform online on a fresh Ubuntu 22.04/24.04 server (Oracle Cloud, Vultr, Hetzner...; x86 or ARM).
#   curl -fsSL https://raw.githubusercontent.com/Daichi-CB/od-cinema/main/deploy/setup.sh | sudo bash -s -- example.com
# Point the domain's A records (@ and www) at this server first: HTTPS certificates are issued for it.
# Run it again at any time to update to the latest code; .env, the database and uploads are kept.
set -euo pipefail

DOMAIN="${1:?usage: setup.sh example.com}"
REPO="${REPO:-https://github.com/Daichi-CB/od-cinema.git}"
APP=/opt/odcinema
[ "$(id -u)" = 0 ] || { echo "Run as root (sudo)."; exit 1; }
export DEBIAN_FRONTEND=noninteractive

echo "==> Packages: Node.js 24, FFmpeg, Caddy, SQLite CLI, fail2ban, automatic security updates"
apt-get update -q
apt-get install -yq ca-certificates curl gnupg git ffmpeg sqlite3 cron fail2ban unattended-upgrades debian-keyring debian-archive-keyring apt-transport-https
if ! node -v 2>/dev/null | grep -q '^v24'; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -yq nodejs
fi
if ! command -v caddy >/dev/null; then
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -q && apt-get install -yq caddy
fi
dpkg-reconfigure -f noninteractive unattended-upgrades

echo "==> Firewall: open 80/443 (SSH stays open)"
if command -v ufw >/dev/null && ufw status | grep -q 'Status: active'; then
  ufw allow 80/tcp; ufw allow 443/tcp; ufw allow 443/udp
fi
# Oracle Cloud's Ubuntu images end the INPUT chain with a REJECT rule; insert ACCEPTs above it and persist them.
if iptables -S INPUT | grep -q -- '-j REJECT' && ! iptables -C INPUT -p tcp -m multiport --dports 80,443 -j ACCEPT 2>/dev/null; then
  iptables -I INPUT 1 -p tcp -m multiport --dports 80,443 -j ACCEPT
  iptables -I INPUT 1 -p udp --dport 443 -j ACCEPT
  command -v netfilter-persistent >/dev/null && netfilter-persistent save
fi

echo "==> App code in $APP"
id odcinema >/dev/null 2>&1 || useradd --system --home "$APP" --shell /usr/sbin/nologin odcinema
if [ -d "$APP/.git" ]; then runuser -u odcinema -- git -C "$APP" pull --ff-only; else git clone --depth 1 "$REPO" "$APP"; fi
mkdir -p "$APP/storage/backups"
chown -R odcinema:odcinema "$APP"
(cd "$APP" && runuser -u odcinema -- npm ci --omit=dev --no-audit --no-fund)

if [ ! -f "$APP/.env" ]; then
  ADMIN_PW="$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-16)"
  cat > "$APP/.env" <<EOF
PORT=3000
HOST=127.0.0.1
TRUST_PROXY=1
PUBLIC_URL=https://$DOMAIN
ADMIN_EMAIL=admin@$DOMAIN
ADMIN_PASSWORD=$ADMIN_PW
# Fill in to enable (see .env.example), then: systemctl restart odcinema
ANTHROPIC_API_KEY=
QPAY_CLIENT_ID=
QPAY_CLIENT_SECRET=
QPAY_INVOICE_CODE=
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
RESEND_API_KEY=
MAIL_FROM=
EOF
  NEW_ADMIN=1
fi
chown odcinema:odcinema "$APP/.env"; chmod 600 "$APP/.env"

echo "==> Service"
cat > /etc/systemd/system/odcinema.service <<EOF
[Unit]
Description=OD CINEMA
After=network.target

[Service]
User=odcinema
WorkingDirectory=$APP
ExecStart=/usr/bin/node server/server.js
Restart=always
RestartSec=3
Environment=NODE_ENV=production
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=$APP/storage

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable odcinema >/dev/null 2>&1
systemctl restart odcinema

cat > /etc/caddy/Caddyfile <<EOF
$DOMAIN {
	encode zstd gzip
	reverse_proxy 127.0.0.1:3000
}
www.$DOMAIN {
	redir https://$DOMAIN{uri} permanent
}
EOF
systemctl reload caddy || systemctl restart caddy

echo "==> Daily database backup (03:30, keeps 14 days) in $APP/storage/backups"
cat > /etc/cron.d/odcinema-backup <<EOF
30 3 * * * odcinema sqlite3 $APP/storage/odcinema.db ".backup '$APP/storage/backups/db-\$(date +\%F).sqlite'" && find $APP/storage/backups -name 'db-*.sqlite' -mtime +14 -delete
EOF

sleep 2
systemctl is-active --quiet odcinema || { journalctl -u odcinema -n 30 --no-pager; echo "Service failed to start."; exit 1; }
echo
echo "Done: https://$DOMAIN  (certificate appears within a minute once DNS points here)"
if [ "${NEW_ADMIN:-}" = 1 ]; then
  echo "Super admin: admin@$DOMAIN / $ADMIN_PW"
  echo "  -> log in, change the password, then remove ADMIN_PASSWORD from $APP/.env"
fi
echo "Logs: journalctl -u odcinema -f    Settings: $APP/.env (then: systemctl restart odcinema)"
