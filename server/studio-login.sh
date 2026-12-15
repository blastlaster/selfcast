#!/bin/bash
# =============================================================
# SELFCAST — the studio's password on the web (Caddy asks for it
# before anything reaches the studio). `selfcast setup` runs it.
# By hand, as root:
#     bash /opt/selfcast/server/studio-login.sh admin
# then type the password (it's read from the input, never from
# the command line, and only its hash is kept).
# =============================================================
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run this as root."; exit 1; }
USER_NAME="${1:-admin}"
[[ "$USER_NAME" =~ ^[a-z0-9_.-]{2,32}$ ]] || { echo "Username: 2-32 of a-z 0-9 _ . -"; exit 1; }
command -v caddy >/dev/null 2>&1 || { echo "Caddy isn't installed (the studio is on the web only with a domain)."; exit 1; }

if [ -t 0 ]; then read -r -s -p "Studio password: " PASS; echo; else IFS= read -r PASS; fi
[ "${#PASS}" -ge 10 ] || { echo "The password needs at least 10 characters."; exit 1; }

HASH="$(printf '%s\n' "$PASS" | caddy hash-password 2>/dev/null || true)"
case "$HASH" in
    \$2*) ;;
    *) HASH="$(caddy hash-password --plaintext "$PASS")" ;;      # older Caddy: no stdin
esac
unset PASS

umask 027
cat > /etc/caddy/selfcast-login <<EOF
basic_auth {
    $USER_NAME $HASH
}
EOF
chgrp caddy /etc/caddy/selfcast-login 2>/dev/null || true
chmod 640 /etc/caddy/selfcast-login
systemctl reload caddy 2>/dev/null || systemctl restart caddy
echo "Studio password set for $USER_NAME."
