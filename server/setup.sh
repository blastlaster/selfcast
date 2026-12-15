#!/bin/bash
# =============================================================
# SELFCAST — sets up an Ubuntu server for a station.
# `selfcast setup` runs this for you (over SSH, as root), after
# putting the code in /opt/selfcast. By hand:
#
#     DOMAIN=radio.example.com ICECAST=1 bash /opt/selfcast/server/setup.sh
#
#   DOMAIN     the station's own domain, already pointed at this server.
#              Caddy serves it with HTTPS: the listener page on
#              https://DOMAIN, the studio on https://DOMAIN:8443 behind
#              a password (server/studio-login.sh sets it).
#              Empty: no domain; a free Cloudflare tunnel gives the
#              station an address, and the studio opens through SSH.
#   ICECAST=1  also run an Icecast stream server here (needs DOMAIN):
#              listeners play https://DOMAIN/stream.
#   TZ_NAME    the server's time zone (e.g. America/Chicago); optional.
#   KEYS_ONLY=1  turn off SSH password logins (only when you log in with a key).
#   TLS_INTERNAL=1  testing only: Caddy's own certificates instead of Let's Encrypt.
#
# What it does:
#   - system updates, security updates kept automatic, a swap file
#   - Node.js 22, a user "selfcast" that owns /opt/selfcast
#   - the engine's packages, and the selfcast service (starts on boot,
#     restarts on a crash)
#   - Caddy (HTTPS) or cloudflared (tunnel); Icecast if asked
#   - the call relay (coturn, server/turn-setup.sh)
#   - firewall: SSH, the web ports when there is a domain, the relay
# The engine itself listens on this machine only. Safe to run again:
# settings, passwords and the station's data are kept.
# =============================================================
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run this as root."; exit 1; }
HERE="$(cd "$(dirname "$0")" && pwd)"
APP=/opt/selfcast
DOMAIN="${DOMAIN:-}"
ICECAST="${ICECAST:-0}"
STUDIO_PORT="${STUDIO_PORT:-8443}"
export DEBIAN_FRONTEND=noninteractive

if [ -n "$DOMAIN" ] && ! [[ "$DOMAIN" =~ ^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]]; then
    echo "DOMAIN doesn't look like a domain: $DOMAIN"; exit 1
fi
if [ "$ICECAST" = 1 ] && [ -z "$DOMAIN" ]; then
    echo "Icecast here needs a domain (listeners' players want https)."; exit 1
fi
[ -f "$APP/package.json" ] || { echo "The code isn't in $APP yet."; exit 1; }

echo "== System updates"
apt-get update -y
apt-get upgrade -y
apt-get install -y curl ca-certificates gnupg openssl ufw unattended-upgrades
if [ -n "${TZ_NAME:-}" ]; then timedatectl set-timezone "$TZ_NAME"; fi

echo "== Node.js 22"
if ! command -v node >/dev/null 2>&1 || ! node -v | grep -q '^v22\.'; then
    curl -fsSL --retry 4 --retry-all-errors https://deb.nodesource.com/setup_22.x | bash -
    apt-get install -y nodejs
fi
node -v

echo "== Swap (keeps npm and big library scans from running out of memory)"
if ! swapon --show | grep -q . && [ "$(awk '/MemTotal/ {print $2}' /proc/meminfo)" -lt 4000000 ]; then
    fallocate -l 2G /swapfile
    chmod 600 /swapfile
    mkswap /swapfile
    swapon /swapfile
    grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "== The selfcast user"
id selfcast >/dev/null 2>&1 || useradd -m -s /bin/bash selfcast
usermod -aG systemd-journal selfcast         # can read the engine's log
install -d -o selfcast -g selfcast "$APP/data" "$APP/bin" "$APP/music"
chown -R selfcast:selfcast "$APP"
# The station's settings hold passwords: its own user only (files written before this, too).
chmod 700 "$APP/data"
if [ -f "$APP/data/config.json" ]; then chmod 600 "$APP/data/config.json"; fi

echo "== The engine's packages"
sudo -u selfcast -H bash -c "cd '$APP' && npm ci --omit=dev --no-audit --no-fund"

echo "== Service"
install -m 644 "$HERE/selfcast.service" /etc/systemd/system/selfcast.service
systemctl daemon-reload
systemctl enable selfcast                    # `selfcast setup` starts it once the settings are in
cat > /etc/sudoers.d/selfcast <<'EOF'
selfcast ALL=(root) NOPASSWD: /usr/bin/systemctl start selfcast, /usr/bin/systemctl stop selfcast, /usr/bin/systemctl restart selfcast, /usr/bin/systemctl status selfcast
EOF
chmod 440 /etc/sudoers.d/selfcast
visudo -cf /etc/sudoers.d/selfcast

if [ "$ICECAST" = 1 ]; then
    echo "== Icecast (the stream)"
    echo "icecast2 icecast2/icecast-setup boolean false" | debconf-set-selections
    apt-get install -y icecast2
    ICE="$APP/data/icecast.json"
    SRC="" ; ADM=""
    if [ -f "$ICE" ]; then
        SRC="$(sed -n 's/.*"sourcePassword": *"\([0-9a-f]*\)".*/\1/p' "$ICE")"
        ADM="$(sed -n 's/.*"adminPassword": *"\([0-9a-f]*\)".*/\1/p' "$ICE")"
    fi
    [ -n "$SRC" ] || SRC="$(openssl rand -hex 16)"
    [ -n "$ADM" ] || ADM="$(openssl rand -hex 16)"
    REL="$(openssl rand -hex 16)"
    cat > /etc/icecast2/icecast.xml <<EOF
<!-- Selfcast (server/setup.sh). Rewritten when that runs again.
     Listens on this machine only; Caddy serves the stream as https://$DOMAIN/stream. -->
<icecast>
    <location>Earth</location>
    <admin>icemaster@localhost</admin>
    <hostname>$DOMAIN</hostname>
    <limits>
        <clients>1000</clients>
        <sources>4</sources>
        <queue-size>524288</queue-size>
        <client-timeout>30</client-timeout>
        <header-timeout>15</header-timeout>
        <source-timeout>10</source-timeout>
        <burst-on-connect>1</burst-on-connect>
        <burst-size>65535</burst-size>
    </limits>
    <authentication>
        <source-password>$SRC</source-password>
        <relay-password>$REL</relay-password>
        <admin-user>admin</admin-user>
        <admin-password>$ADM</admin-password>
    </authentication>
    <listen-socket>
        <port>8000</port>
        <bind-address>127.0.0.1</bind-address>
    </listen-socket>
    <http-headers>
        <header name="Access-Control-Allow-Origin" value="*" />
    </http-headers>
    <fileserve>1</fileserve>
    <paths>
        <basedir>/usr/share/icecast2</basedir>
        <logdir>/var/log/icecast2</logdir>
        <webroot>/usr/share/icecast2/web</webroot>
        <adminroot>/usr/share/icecast2/admin</adminroot>
    </paths>
    <logging>
        <accesslog>access.log</accesslog>
        <errorlog>error.log</errorlog>
        <loglevel>3</loglevel>
        <logsize>10000</logsize>
    </logging>
    <security>
        <chroot>0</chroot>
    </security>
</icecast>
EOF
    chown root:icecast /etc/icecast2/icecast.xml 2>/dev/null || true
    chmod 640 /etc/icecast2/icecast.xml
    if [ -f /etc/default/icecast2 ]; then sed -i 's/^ENABLE=.*/ENABLE=true/' /etc/default/icecast2; fi
    systemctl enable icecast2
    systemctl restart icecast2
    ( umask 077
      printf '{\n "port": 8000,\n "mount": "/stream",\n "sourcePassword": "%s",\n "adminPassword": "%s"\n}\n' "$SRC" "$ADM" > "$ICE" )
    chown selfcast:selfcast "$ICE"
fi

if [ -n "$DOMAIN" ]; then
    echo "== Caddy (HTTPS for $DOMAIN)"
    if ! command -v caddy >/dev/null 2>&1; then
        curl -fsSL --retry 4 --retry-all-errors 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --batch --yes --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
        curl -fsSL --retry 4 --retry-all-errors 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
        apt-get update -y
        apt-get install -y caddy
    fi
    # Until server/studio-login.sh sets the password, the studio stays shut.
    if [ ! -f /etc/caddy/selfcast-login ]; then
        printf 'respond "The studio has no password yet. Run selfcast setup again." 503\n' > /etc/caddy/selfcast-login
        chgrp caddy /etc/caddy/selfcast-login && chmod 640 /etc/caddy/selfcast-login
    fi
    STREAM=""
    if [ "$ICECAST" = 1 ]; then
        STREAM="    # The stream (Icecast, on this machine only).
    handle /stream {
        reverse_proxy 127.0.0.1:8000 {
            flush_interval -1
        }
    }"
    fi
    TLS=""
    if [ "${TLS_INTERNAL:-0}" = 1 ]; then TLS="    tls internal"; fi
    cat > /etc/caddy/Caddyfile <<EOF
# Selfcast (server/setup.sh). Rewritten when that runs again.

# The station: listener page, chat, calls, requests.
$DOMAIN {
$TLS
$STREAM
    handle {
        reverse_proxy 127.0.0.1:7701 {
            # The engine reads a visitor's address from this header (as behind a
            # Cloudflare tunnel); Caddy always sets it, so nobody can fake it.
            header_up Cf-Connecting-Ip {remote_host}
        }
    }
}

# The studio: the mixer and every control. Password first (server/studio-login.sh).
$DOMAIN:$STUDIO_PORT {
$TLS
    import /etc/caddy/selfcast-login
    reverse_proxy 127.0.0.1:7700
}
EOF
    caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
    systemctl enable caddy
    systemctl reload caddy 2>/dev/null || systemctl restart caddy
else
    echo "== cloudflared (the tunnel)"
    ARCH="$(dpkg --print-architecture)"
    if [ ! -x "$APP/bin/cloudflared" ]; then
        curl -fsSL --retry 4 --retry-all-errors -o "$APP/bin/cloudflared" "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-$ARCH"
        chmod 755 "$APP/bin/cloudflared"
        chown selfcast:selfcast "$APP/bin/cloudflared"
    fi
    "$APP/bin/cloudflared" --version
fi

echo "== The call relay"
# Calls work without it (directly), so a relay that can't be set up doesn't stop the rest.
bash "$HERE/turn-setup.sh" || echo "!! The call relay isn't set up (see above); calls still work, directly. Run server/turn-setup.sh again later."

if [ "${KEYS_ONLY:-0}" = 1 ]; then
    echo "== SSH: keys only"
    cat > /etc/ssh/sshd_config.d/99-selfcast.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
EOF
    systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null || true
fi

echo "== Firewall"
ufw allow OpenSSH
if [ -n "$DOMAIN" ]; then
    ufw allow 80/tcp
    ufw allow 443/tcp
    ufw allow 443/udp
    ufw allow "$STUDIO_PORT"/tcp
fi
ufw --force enable

echo
echo "Server ready."
