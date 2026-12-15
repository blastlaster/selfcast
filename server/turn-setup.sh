#!/bin/bash
# =============================================================
# SELFCAST — the call relay (coturn). server/setup.sh runs it; by hand, as root:
#     bash /opt/selfcast/server/turn-setup.sh
#
# Calls go straight between a guest's phone and the studio when they
# can reach each other. When they can't (mobile data, a router that
# won't loop back, guest Wi-Fi), the audio goes through this relay.
#
#   - installs coturn, listening on 3478 (UDP and TCP)
#   - passwords are made by the engine from a secret only it and
#     coturn know, and expire after 12 hours (use-auth-secret)
#   - relays only to public addresses: never into this server or a
#     private network
#   - firewall: 3478 and the relay ports 49160-49400 come in
#   - writes /opt/selfcast/data/turn.json for the engine (it picks it
#     up within a minute; no restart needed)
# Safe to run again: it keeps the same secret.
# =============================================================
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run this as root."; exit 1; }
export DEBIAN_FRONTEND=noninteractive
OUT=/opt/selfcast/data/turn.json

echo "== coturn"
apt-get update -y
apt-get install -y coturn openssl

echo "== This server's public address"
# A droplet's own address (a Reserved IP only carries traffic in; replies leave from this one).
IP="$(curl -fsS --max-time 3 http://169.254.169.254/metadata/v1/interfaces/public/0/ipv4/address || true)"
if [ -z "$IP" ]; then
    IP="$(hostname -I | tr ' ' '\n' | grep -Ev '^(10\.|127\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.|169\.254\.)' | grep -E '^[0-9.]+$' | head -1)"
fi
[ -n "$IP" ] || { echo "Couldn't find this server's public address."; exit 1; }
echo "$IP"

echo "== Secret (kept from an earlier run)"
SECRET=""
if [ -f "$OUT" ]; then SECRET="$(sed -n 's/.*"secret": *"\([0-9a-f]*\)".*/\1/p' "$OUT")"; fi
[ -n "$SECRET" ] || SECRET="$(openssl rand -hex 32)"

cat > /etc/turnserver.conf <<EOF
# Selfcast call relay (server/turn-setup.sh). Rewritten when that runs again.
listening-port=3478
external-ip=$IP
min-port=49160
max-port=49400
fingerprint
use-auth-secret
static-auth-secret=$SECRET
realm=selfcast
no-tls
no-dtls
no-cli
no-multicast-peers
stale-nonce=600
user-quota=12
total-quota=200
# Relay only to the public internet, never into this server or a private network.
denied-peer-ip=0.0.0.0-0.255.255.255
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=100.64.0.0-100.127.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
denied-peer-ip=169.254.0.0-169.254.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.0.0.0-192.0.0.255
denied-peer-ip=192.168.0.0-192.168.255.255
denied-peer-ip=198.18.0.0-198.19.255.255
denied-peer-ip=224.0.0.0-255.255.255.255
denied-peer-ip=::1
denied-peer-ip=fc00::-fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff
denied-peer-ip=fe80::-febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff
syslog
simple-log
EOF
chmod 640 /etc/turnserver.conf
chown root:turnserver /etc/turnserver.conf 2>/dev/null || true
[ -f /etc/default/coturn ] && sed -i 's/^#\?TURNSERVER_ENABLED=.*/TURNSERVER_ENABLED=1/' /etc/default/coturn

echo "== Firewall"
ufw allow 3478/udp
ufw allow 3478/tcp
ufw allow 49160:49400/udp

systemctl enable coturn
systemctl restart coturn
sleep 1
systemctl is-active coturn

echo "== For the engine"
umask 077
cat > "$OUT" <<EOF
{
 "urls": ["turn:$IP:3478?transport=udp", "turn:$IP:3478?transport=tcp"],
 "secret": "$SECRET"
}
EOF
chown selfcast:selfcast "$OUT"
chmod 600 "$OUT"

echo
echo "Relay ready on $IP:3478. The engine uses it for calls from the next call on (within a minute)."
