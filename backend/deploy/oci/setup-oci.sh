#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# Kestrel Backend - Oracle Cloud Always Free (Ubuntu ARM64/x86_64) Bootstrap
# =============================================================================
# 1. Installs Docker Engine + Docker Compose plugin if missing
# 2. Opens ports 80 and 443 in Ubuntu iptables (OCI images block them by default)
# 3. Generates .env.oci with strong random secrets & sslip.io HTTPS domain
# =============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$SCRIPT_DIR/.env.oci"

echo "==> 1/3 Checking Docker installation..."
if ! command -v docker >/dev/null 2>&1; then
  sudo apt-get update -y
  sudo apt-get install -y ca-certificates curl gnupg openssl
  sudo install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
  sudo chmod a+r /etc/apt/keyrings/docker.gpg
  echo \
    "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu \
    $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | \
    sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
  sudo apt-get update -y
  sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  sudo usermod -aG docker "$USER" || true
  echo "Docker installed."
else
  echo "Docker already installed: $(docker --version)"
fi

echo "==> 2/3 Opening HTTP (80) and HTTPS (443) in host firewall..."
if command -v iptables >/dev/null 2>&1; then
  sudo iptables -C INPUT -p tcp --dport 80 -j ACCEPT 2>/dev/null || sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
  sudo iptables -C INPUT -p tcp --dport 443 -j ACCEPT 2>/dev/null || sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
  sudo iptables -C INPUT -p udp --dport 443 -j ACCEPT 2>/dev/null || sudo iptables -I INPUT 6 -m state --state NEW -p udp --dport 443 -j ACCEPT
  if command -v netfilter-persistent >/dev/null 2>&1; then
    sudo netfilter-persistent save || true
  fi
fi

echo "==> 3/3 Configuring $ENV_FILE..."
if [ -f "$ENV_FILE" ]; then
  echo "$ENV_FILE already exists — keeping existing secrets untouched."
else
  PUBLIC_IP="$(curl -fsS --max-time 5 https://api.ipify.org || true)"
  DEFAULT_DOMAIN=""
  if [ -n "$PUBLIC_IP" ]; then
    DEFAULT_DOMAIN="${PUBLIC_IP//./-}.sslip.io"
  fi

  read -r -p "API domain for HTTPS [${DEFAULT_DOMAIN:-api.yourdomain.com}]: " INPUT_DOMAIN
  API_DOMAIN="${INPUT_DOMAIN:-$DEFAULT_DOMAIN}"
  if [ -z "$API_DOMAIN" ]; then
    echo "ERROR: API_DOMAIN is required (e.g. 129-151-10-20.sslip.io)." >&2
    exit 1
  fi

  read -r -p "Frontend URL on Vercel [https://kestrel-beta-five.vercel.app]: " INPUT_FRONTEND
  FRONTEND_URL="${INPUT_FRONTEND:-https://kestrel-beta-five.vercel.app}"

  read -r -p "Admin login email [admin@kestrel.local]: " INPUT_ADMIN_EMAIL
  ADMIN_EMAIL="${INPUT_ADMIN_EMAIL:-admin@kestrel.local}"

  DB_PASSWORD="$(openssl rand -hex 20)"
  REDIS_PASSWORD="$(openssl rand -hex 20)"
  JWT_SECRET="$(openssl rand -hex 32)"
  ADMIN_PASSWORD="$(openssl rand -base64 18 | tr -dc 'A-Za-z0-9' | head -c 16)A1!"

  cat >"$ENV_FILE" <<EOF
API_DOMAIN=${API_DOMAIN}
CORS_ALLOWED_ORIGINS=${FRONTEND_URL}
APP_PUBLIC_URL=${FRONTEND_URL}

DB_NAME=kestrel
DB_USERNAME=kestrel
DB_PASSWORD=${DB_PASSWORD}

REDIS_PASSWORD=${REDIS_PASSWORD}
JWT_SECRET=${JWT_SECRET}

ADMIN_EMAIL=${ADMIN_EMAIL}
ADMIN_PASSWORD=${ADMIN_PASSWORD}
ADMIN_FULL_NAME=Kestrel Administrator

MARKETDATA_PROVIDER=live
TWELVE_DATA_API_KEY=
NEWS_PROVIDER=finnhub
FINNHUB_API_KEY=
GOOGLE_CLIENT_ID=

MAIL_ENABLED=false
MAIL_HOST=smtp.gmail.com
MAIL_PORT=587
MAIL_SMTP_AUTH=true
MAIL_SMTP_STARTTLS_ENABLE=true
MAIL_SMTP_STARTTLS_REQUIRED=true
MAIL_SMTP_SSL_ENABLE=false
MAIL_USERNAME=
MAIL_PASSWORD=
MAIL_FROM=
EOF

  chmod 600 "$ENV_FILE"

  echo ""
  echo "========================================================================"
  echo "Created $ENV_FILE (permissions 600)."
  echo "  Admin Email   : ${ADMIN_EMAIL}"
  echo "  Admin Password: ${ADMIN_PASSWORD}  <-- SAVE THIS NOW!"
  echo ""
  echo "Set these two Environment Variables in Vercel (then Redeploy):"
  echo "  VITE_API_BASE_URL=https://${API_DOMAIN}/api/v1"
  echo "  VITE_WS_BASE_URL=wss://${API_DOMAIN}/ws/market"
  echo "========================================================================"
fi

echo ""
echo "Next step: start the full backend stack with:"
echo "  cd $SCRIPT_DIR"
echo "  sudo docker compose -f docker-compose.oci.yml --env-file .env.oci up -d --build"
