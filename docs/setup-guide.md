# Setting up your station

This guide takes you from nothing to a live internet radio station with its
own web address: a listener page with chat, song requests, call-ins and
voicemail, and a studio in your browser to run the show from.

It takes about 20 minutes, most of it waiting while the server installs.

- [What you'll need](#what-youll-need)
- [1. Get a server](#1-get-a-server)
- [2. An SSH key](#2-an-ssh-key)
- [3. A web address](#3-a-web-address)
- [4. Run the setup](#4-run-the-setup)
- [5. Open the studio](#5-open-the-studio)
- [6. Go live](#6-go-live)
- [Running it on your own computer instead](#running-it-on-your-own-computer-instead)
- [Updating, and running the setup again](#updating-and-running-the-setup-again)
- [When something goes wrong](#when-something-goes-wrong)
- [What the setup changes on the server](#what-the-setup-changes-on-the-server)

## What you'll need

| | |
|---|---|
| **A server** | A small Ubuntu 22.04 or 24.04 server ("VPS"). 1 GB of memory works; 2 GB is comfortable. Around $6–12 a month at most hosts. |
| **A computer** | Windows, Mac or Linux, with [Node.js](https://nodejs.org) 22 or newer. The setup runs from here and does the work on the server for you. |
| **An SSH key** | How your computer logs in to the server. Step 2 explains it if you don't have one. |
| **A web address** | Optional. Your own domain, a free address made from the server's IP (step 3), or a free temporary one. |
| **A stream** | Optional. The setup can put one on your server, or you can use a Shoutcast or Icecast host you already pay for. |

You'll also want **headphones and a microphone** for going live.

## 1. Get a server

Any host that gives you an Ubuntu server with root access works:
DigitalOcean, Hetzner, Vultr, Linode and others. At the host:

- **Image:** Ubuntu 24.04 (LTS), or 22.04.
- **Size:** the smallest one with 1–2 GB of memory.
- **Region:** close to most of your listeners.
- **Authentication:** an SSH key (step 2). Pick it while creating the server;
  most hosts don't let you add one afterwards without a console.

When it's running, note its **IP address** (four numbers, like `203.0.113.7`).

> **Why a server?** It stays on air when your computer is off or asleep. You
> can also run the station on your own computer: see
> [below](#running-it-on-your-own-computer-instead).

## 2. An SSH key

An SSH key is a pair of files: a private half that stays on your computer, and
a public half you give to the server. If you already have one (a file called
`id_ed25519.pub` or `id_rsa.pub` in the `.ssh` folder of your home folder),
skip to "Give the server your key".

**Make one.** In a terminal (PowerShell on Windows, Terminal on Mac):

```
ssh-keygen -t ed25519
```

Press Enter to keep the suggested file. It asks for a passphrase: a good idea,
since it protects the key if someone copies your files.

**If you gave it a passphrase,** let your computer remember it so the setup
doesn't stop to ask:

- **Windows** (PowerShell as administrator, once):
  ```powershell
  Get-Service ssh-agent | Set-Service -StartupType Automatic
  Start-Service ssh-agent
  ```
  then, in a normal PowerShell: `ssh-add`
- **Mac:** `ssh-add --apple-use-keychain ~/.ssh/id_ed25519`
- **Linux:** `ssh-add` (most desktops start the agent for you)

**Give the server your key.** Copy the *public* half (the `.pub` file, which
is safe to share; never the other one):

- Windows: `Get-Content $env:USERPROFILE\.ssh\id_ed25519.pub | Set-Clipboard`
- Mac: `pbcopy < ~/.ssh/id_ed25519.pub`
- Linux: `cat ~/.ssh/id_ed25519.pub`, then copy what it shows

Paste it into your host's SSH keys page and pick it when you create the
server. Already made the server without it? Open the host's web console for
the server (logged in as root) and add it there:

```
mkdir -p /root/.ssh && chmod 700 /root/.ssh
echo "PASTE YOUR KEY HERE" >> /root/.ssh/authorized_keys
chmod 600 /root/.ssh/authorized_keys
```

The key has to end up on **one line**. Browser consoles sometimes break long
pastes.

**Check it works:**

```
ssh root@203.0.113.7
```

(With your server's address.) The first time, it asks whether to trust the
server: type `yes`. You should land at a prompt like `root@yourserver:~#`;
type `exit` to leave. If it says `Permission denied (publickey)`, see
[When something goes wrong](#when-something-goes-wrong).

## 3. A web address

Pick one of these three:

**Your own domain** (like `radio.example.com`). At the company where you
bought the domain, add an **A record**:

| Type | Name | Value |
|---|---|---|
| A | `radio` (or `@` for the bare domain) | your server's IP |

It can take a few minutes to an hour to work everywhere. The setup checks it
and tells you if it isn't there yet.

**A free address made from the IP.** `sslip.io` turns any IP into a name: for
the server `203.0.113.7`, use **`203-0-113-7.sslip.io`**. Nothing to set up,
and you still get proper HTTPS. Good for trying things out; listeners will
find a real domain easier to remember.

**A free temporary address** (a Cloudflare tunnel). Nothing to set up either,
but the address changes every time the station restarts, and the setup can't
put a stream on the server for you with it. Fine to start with; switch to a
domain later by running the setup again.

## 4. Run the setup

On your computer:

```
npx https://github.com/blastlaster/selfcast/archive/refs/tags/v0.1.0.tar.gz setup
```

That's the newest release when this was written; the
[releases page](https://github.com/blastlaster/selfcast/releases) gives the
line for each release. (From a copy of the code instead: in the `selfcast`
folder, `npm install`, then `npm run setup`.)

It asks four things. Arrow keys aren't needed: type the number and press
Enter. Pressing Enter alone takes the choice marked *(default)*.

### 1. Where will the station run?

Choose **On a server I can reach with SSH**, then type its address:
`root@203.0.113.7`. It logs in, checks that the server runs Ubuntu 22.04 or
newer, and says `✓ Reached root@203.0.113.7`.

### 2. The station's web address

- **My own domain:** type it (`radio.example.com`, or your `….sslip.io`
  address). It checks that the domain points at the server. If it doesn't
  yet, it says which A record to add; you can go on anyway, and HTTPS starts
  by itself once the record works.
- **A free temporary address:** the Cloudflare tunnel.

### 3. The stream

This is what listeners' players play. The studio sends your show to it.

- **I already have one:** a Shoutcast or Icecast host. Have its details ready
  from your host's panel: the kind (Shoutcast 1, Shoutcast 2 or Icecast), the
  address, port, stream ID or mount, and the **source password** (the one for
  broadcasting, not the panel login). Last, the **listen address**: what
  players open. It should start with `https://`, because a `http://` stream
  won't play on the station's https page.
- **Set one up for me:** Icecast on your server, played at
  `https://your-domain/stream`. Needs your own domain (or the sslip.io
  address).
- **Later:** set it in the studio any time (Settings → Broadcast server).

### 4. Your login

A username (`admin` unless you change it) and a password of at least 10
characters, typed twice. Nothing shows while you type. It's your login for
the studio on the web, and for going live from another device. It goes only
to your server, where only a scrambled form of it (a hash) is kept.

### Then

It shows a summary and asks `Set it up now?`. Press Enter. The server part
takes 5 to 15 minutes. You'll see each stage go by: system updates, Node.js,
the station's packages, Icecast, Caddy (HTTPS), the call relay, the firewall.
At the end:

```
Listener page:  https://radio.example.com
Studio:         https://radio.example.com:8443   (log in as admin)
Stream:         https://radio.example.com/stream
```

## 5. Open the studio

Open the **Studio** address in your browser (Chrome, Edge or Firefox on a
computer). It asks for the login from step 4.

(With a tunnel instead of a domain, the studio isn't on the web. Run
`selfcast studio` on your computer: it opens the studio through SSH at
`http://127.0.0.1:7790`, and closing that terminal closes it.)

The first time, a **welcome page** asks about the station itself, one screen
at a time. Skip anything you like: everything is in Settings later, and
Settings → Station → *Welcome page* brings it back.

1. **Your station:** its name, your on-air name, a tagline.
2. **Its look:** one of six looks for the listener page (Classic in your own
   two colours, Teletext, MS-DOS, Windows 95, Amber Terminal, Comic Strip).
   *Preview* shows each one.
3. **Where listeners find it:** the station's own page; your own site (you
   get a link and a code to put the player on one of your pages); or a
   Neocities site the station keeps up to date.
4. **Chat:** it's built in. Optionally, a Chattable room for when nobody's live.
5. **Video:** your YouTube channel. While you stream there, the listener page
   shows a 📺 button.
6. **Music:** songs for your shows and for listeners to request. On a server,
   send them from your computer here (*Add songs* or *Add a folder of songs*).
7. **The network:** public, unlisted or private, for when SelfCast Studio
   stations can find each other. This isn't open yet; it stays private until
   you choose.

Then **Open the studio**. The browser asks for your microphone: allow it.

## 6. Go live

1. Put your **headphones** on. The studio plays the show back to you; without
   headphones your mic picks it up again.
2. In the studio, check your mic moves its meter (Mixer).
3. Press **Go live**. A short countdown plays in the listener page's room,
   then you're on air: your mic, your music and your callers go to the stream.
4. Open your listener page on your phone and press play. Expect a few seconds
   of delay; that's normal for internet radio.
5. **End show** (the same button) ends it. Every show is recorded on the
   server automatically.

Keep the studio's tab open while you're on air. You can minimise it, but
closing it ends the show.

From another device, DJs (and you) can run a show from the **DJ console** at
`https://your-domain/console`, with the login from step 4. You can add more
DJs in the studio (Settings → DJs who can go live remotely).

## Running it on your own computer instead

Choose **On this computer** in question 1. With `npx`, the station is copied
to a `Selfcast` folder in your home folder (from a copy of the code, it stays
where it is), and you get `start-station` (`start-station.cmd` on Windows) to
start it (and to start it again after it installs an update). The studio is then at
`http://127.0.0.1:7700`.

- The station is **off whenever your computer is** (or asleep).
- For listeners to reach it, choose the free temporary address in question 2,
  or turn the tunnel on later in Settings → Sharing & tunnel.
- Stream with a host ("I already have one"). A stream from home is limited by
  your upload speed: at 128 kbps, every 10 listeners use about 1.3 Mbit/s of it.

## Updating, and running the setup again

In the studio, **Settings → Updates** says which version the station runs and
whether a newer one is out (it looks at this project's releases on GitHub).
**Update to …** downloads it, puts it in place and restarts the station:
listeners hear a few seconds of silence, then the music again. It replaces the
code only and keeps your settings, music, recordings, chat and passwords. Tick
**Install updates by themselves** and the station does it on its own, at most
every 6 hours and never while someone is on the air.

If a new version doesn't start, a station on a server goes back to the one it
had after three tries, and Settings → Updates says so. On your own computer,
start the station with `start-station` so it comes back by itself after an
update.

From your computer instead, with a release's code (its line from the releases
page, with `update` in place of `setup`): it remembers the station you set up
last, or name it: `… update root@your-server`.

Running the setup again, with the same answers, also works any
time and keeps everything. It's how you change the big things: a domain instead of a tunnel, a
different stream, a new studio password.

## When something goes wrong

**`Permission denied (publickey)`.** The server doesn't know your key, or
your computer isn't offering it.
- Check `ssh root@your-server` works on its own (step 2).
- The key must be on one line in `/root/.ssh/authorized_keys`, and that file's
  permissions must be `600` (`chmod 600 /root/.ssh/authorized_keys`).
- If the host picked a different key when you made the server, add yours
  through its web console (step 2), or recreate the server with your key ticked.

**It stops at your key's passphrase, or fails while `ssh` on its own works.**
Your key has a passphrase and the setup can't type it. Load the key into
the agent: step 2, "If you gave it a passphrase". On Windows the setup uses
Windows' own SSH, which reads the Windows agent; to use another `ssh`, set
`SELFCAST_SSH` to its path.

**"… points at …, not at the server".** The A record is missing, wrong, or
not updated everywhere yet. Fix it at your domain's DNS; HTTPS starts by
itself within a few minutes of the record working. Nothing needs re-running.

**The studio says "The studio has no password yet".** The setup stopped
before its last part. Run it again.

**The listener page plays nothing.** With "Set one up for me", the stream only
has sound while someone is live; there's no AutoDJ on the server yet. With
your own host, check the listen address in Settings → Station, and the source
details in Settings → Broadcast server (*Save & test connection*).

**"The call relay isn't set up".** Calls still work, directly, but callers on
some mobile networks may not get through. Run the setup again later, or
`bash /opt/selfcast/server/turn-setup.sh` on the server.

**The PC setup says port 7700 is busy.** Another station (or another program)
is using it. Close it, or run the station from its folder with a different
port in `data/config.json` (`ports.studio`, `ports.public`).

**Looking at the station's log** (on the server):

```
journalctl -u selfcast -f
```

## What the setup changes on the server

So you know what's there, and nothing surprises you later:

- Installs system updates and turns on automatic security updates. Adds a
  2 GB swap file on servers with under 4 GB of memory.
- Installs Node.js 22 and puts the station in `/opt/selfcast`, owned by a
  `selfcast` user. Its settings (`/opt/selfcast/data`) are readable by that
  user only.
- Runs it as the `selfcast` service: it starts on boot and restarts if it
  crashes. `systemctl status selfcast` shows how it's doing.
- With a domain: **Caddy** for HTTPS (certificates from Let's Encrypt, renewed
  automatically). The studio on port 8443 asks for your login before anything
  reaches it.
- Without one: **cloudflared** for the tunnel.
- If you asked: **Icecast**, reachable only through `https://your-domain/stream`.
  Its passwords are in `/opt/selfcast/data/icecast.json`.
- A **call relay** (coturn), so callers behind strict networks get through.
- A **firewall**: SSH, the web ports and the relay's ports only. The station
  itself and Icecast listen on the server only, behind Caddy.
- **SSH logins with keys only** (passwords switched off), since you're using one.
