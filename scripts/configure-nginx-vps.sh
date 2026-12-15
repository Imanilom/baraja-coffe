#!/usr/bin/env bash
set -Eeuo pipefail

[[ "$EUID" -eq 0 ]] || {
  printf 'ERROR: Run with sudo: sudo bash scripts/configure-nginx-vps.sh\n' >&2
  exit 1
}

apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y nginx

cat >/etc/nginx/sites-available/baraja-coffee <<'EOF'
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name _;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}
EOF

ln -sfn /etc/nginx/sites-available/baraja-coffee /etc/nginx/sites-enabled/baraja-coffee
rm -f /etc/nginx/sites-enabled/default

nginx -t
systemctl enable --now nginx
systemctl restart nginx

printf 'Nginx proxy configured on port 80.\n'
