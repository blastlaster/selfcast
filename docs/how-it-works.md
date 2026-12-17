# How it works

What the parts of a SelfCast Studio station are, how they fit together, where
everything is kept, and how the station protects itself and its listeners.
For using the station, see [the studio guide](studio-guide.md).

## The parts

```
                        ┌──────────────── the station (a server, or your computer) ───────────────┐
  listeners' phones     │                                                                         │
  and computers ──https─┼─► Caddy (or a tunnel) ──► ENGINE public port 7701                       │
  listener page, chat,  │                            people, chat, queue, requests, voicemail,    │
  calls, the Hall       │                            the Hall, recording, publishing              │
                        │                                    ▲                                    │
  you, in your browser ─┼─► Caddy :8443 + password ──► ENGINE studio port 7700 (this machine only)│
  THE STUDIO: mic,      │                                    │                                    │
  music, pads, effects, │                                    └── MP3 ──► stream server ───────────┼──► listeners' players
  callers, the mix      │                                        (Icecast here, or your host's    │
                        │   coturn: the call relay (3478)          Shoutcast or Icecast)          │
                        └─────────────────────────────────────────────────────────────────────────┘
   Call audio goes browser to browser (WebRTC), through the relay only when a network needs it.
```

- **The engine** (`engine/`) is one Node.js program with one dependency,
  `ws`. It keeps track of people, chat, the queue, requests, calls, voicemail
  and the Hall. It records the show, passes the studio's MP3 on to the stream
  server, and publishes to a Neocities site if you set one up. It doesn't mix
  sound.
- **The studio** (`web/studio.html`) runs in your browser and does all the
  sound: microphones, music, the soundboard, effects, the callers and their
  mix-minus, and the MP3 encoding (LAME, in a worker thread, so a busy screen
  can't glitch the broadcast).
- **The listener page** (`web/listen.html`, `/embed`) is what listeners
  open: the player, chat, requests, call-in, voicemail and the Hall. It's
  plain old JavaScript with no build step and no framework, so it works on
  very old phones.
- **The DJ console** (`web/console.html`, `/console`) is a smaller studio for
  DJs who log in from elsewhere.
- **The stream server** carries the sound to listeners: Icecast on your
  server (set up for you), or a Shoutcast or Icecast host you already have.
  Its bandwidth, not the station's, serves the listeners.

### Two ports on purpose

| Port | Answers to | What's on it |
|---|---|---|
| **7700**, the studio | `127.0.0.1` only, never published | The studio and every control |
| **7701**, public | `127.0.0.1` only (`--lan` opens it to the local network) | Listeners, callers, DJs, the Hall |

Neither port faces the internet. On a server with a domain, **Caddy** sits in
front: `https://your.domain` goes to 7701, and `https://your.domain:8443`
goes to 7700 after asking for your password. Without a domain, a
**Cloudflare tunnel** publishes 7701, and you reach the studio through SSH
(`selfcast studio`), which forwards 7700 to your own computer.

The studio port trusts whoever reaches it: on the station's own machine,
that's you. That's why it never answers anything else.

## What the setup puts on a server

| Where | What |
|---|---|
| `/opt/selfcast` | The code (`engine/`, `web/`, `cli/`, `server/`), owned by the `selfcast` user |
| `/opt/selfcast/data` | The station's data (below). Only `selfcast` can open it |
| `/opt/selfcast/music` | Songs sent from the browser |
| `selfcast.service` | The engine, as the `selfcast` user. Starts on boot, restarts after a crash |
| Caddy | HTTPS with Let's Encrypt certificates (with a domain) |
| cloudflared | The tunnel (without a domain) |
| Icecast | The stream, on `127.0.0.1:8000`, played at `https://your.domain/stream` (if asked) |
| coturn | The call relay, on port 3478 and ports 49160–49400 |
| ufw | The firewall: SSH, 80 and 443, 8443, and the relay's ports |

Also: automatic security updates, a swap file, and (if you logged in with a
key) SSH logins with keys only. Running the setup again updates the code and
keeps everything in `data/`.

Useful commands on the server:

```
systemctl status selfcast            is it running?
journalctl -u selfcast -n 100        its last 100 lines
systemctl restart selfcast           restart it (listeners hear a short gap)
```

## The data folder

Everything the station knows lives in `data/`. **Back up this folder and
you've backed up the station.**

| Path | What |
|---|---|
| `config.json` | Every setting ([the settings reference](settings.md)), passwords and social media keys included. Readable by the owner only |
| `turn.json` | The call relay's address and secret |
| `recordings/` | Show recordings, with their `.labels.txt`, `.songs.json` and `.songs.txt` |
| `recordings/calls/` | Calls recorded on their own |
| `voicemail/` | Voicemail, after it's been rebuilt (quarantine included) |
| `playlists/`, `sfx/` | Playlists, and the soundboard's sounds and banks |
| `daw/`, `made in tracks/` | Tracks projects, and mixes added to the library |
| `logs/` | The show log, one file a day, and the chat beside it. Kept 60 days |
| `pins.json`, `chat-history.json`, `emotes/` | Pinned messages, recent chat, picture emotes |
| `extras.json` | The listener page's Links |
| `library-index.json`, `library-tags.json` | The music library's index |
| `publish.json` | What was last uploaded to Neocities |
| `social-history.json` | The last 30 📢 Blasts and what each network answered |
| `session.json`, `studio-prefs.json` | The studio's layout and where a show was, for picking up after a restart |

## When something fails

- **The stream server drops:** the engine keeps reconnecting while listeners
  hear the AutoDJ, and the recording continues.
- **The studio tab reloads:** callers reconnect by themselves. Gone more
  than 15 seconds, callers are told the studio closed.
- **The engine stops** (a crash, an update): systemd starts it again within
  seconds. If it's back within 10 minutes, the show goes back on air as soon
  as the studio reconnects, recording in a new file. Callers have to call
  back.
- **The network is slow:** the engine drops audio rather than falling
  minutes behind.

---

## Security, plainly

**The studio.**
- The studio port answers only on the station's own machine, and only to
  its own name. That blocks DNS-rebinding tricks. It refuses changes sent
  from any other site, so a web page you visit can't work the studio.
- On the web it sits behind Caddy's password (port 8443), over HTTPS. Until
  a password is set, the studio stays shut.

**Passwords and keys.**
- The setup sends passwords to the server over SSH, on the program's input:
  never on a command line, in a log, or anywhere else.
- Your login is kept only as a scrambled form: bcrypt for Caddy, scrypt for
  the station. DJ passwords are scrypt too, each with its own salt.
- The stream's source password, the panel login, the tunnel token, the
  Neocities key and the YouTube key are kept in `config.json` only. The
  studio is told whether each is saved, never what it is, and none is sent to
  a browser.
- `config.json` and `turn.json` are readable by the station's own user only.

**DJs and guests.**
- DJ sessions are signed and expire after two weeks. Repeated wrong
  passwords make the login wait. DJs can run a show but can't see or change
  the station's settings.
- Guest passes expire, work once and only ever let someone in backstage.

**Listeners.**
- Names are stripped of invisible and direction-flipping characters. Chat
  has a length limit and slow mode, and the host can hide messages and kick
  or ban people from the Hall.
- Voicemail and soundboard uploads must be real audio, judged by their bytes.
  Voicemail is quarantined and rebuilt from plain sound before anyone hears
  it ([the studio guide](studio-guide.md#voicemail) has the steps).
- Visitors' addresses aren't stored. Where something has to be counted
  (rate limits, bans), a keyed hash stands in for the address.

**The server.**
- A firewall lets in only SSH, the web ports and the call relay.
  Security updates install themselves.
- The engine runs as its own user, without root and without the right to
  gain it.

**What it doesn't do:** judge what anyone says. That's the host's call, and
the recording is the host's to keep or cut.
