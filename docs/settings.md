# Settings reference

Every setting, where to change it in the studio, the key it has in
`data/config.json`, and its default. Change settings in the studio: it
checks what you type and applies it straight away. Edit `config.json` by
hand only while the station is stopped.

On a server the file is `/opt/selfcast/data/config.json`. It belongs to the
`selfcast` user and only that user can read it, because it holds passwords.

Settings marked **🔒** are secrets. The studio only ever shows whether
one is saved, and never sends them to a browser.

**Sections:** [Broadcast server](#broadcast-server) · [Station](#station) ·
[Welcome page, site and network](#welcome-page-site-and-network) ·
[Requests](#requests) · [Calls](#calls) · [Voicemail](#voicemail) ·
[Alerts](#alerts) · [Social media](#social-media) · [The Hall](#the-hall) · [Video stream](#video-stream-youtube) ·
[Chat](#chat) · [Music folders](#music-folders) · [DJs](#djs) ·
[Sharing, tunnel and publishing](#sharing-tunnel-and-publishing) ·
[The studio's address and ports](#the-studios-address-and-ports) ·
[Not in Settings](#not-in-settings) · [Environment variables](#environment-variables)

---

## Broadcast server

Settings → **Broadcast server**: where the studio sends the show. The setup
fills these in when you give it an existing stream or ask for Icecast.

| Setting | Key (`source.`) | Default | Notes |
|---|---|---|---|
| Server type | `type` | `shoutcast1` | `shoutcast1`, `shoutcast2` or `icecast` |
| Server address | `host` | empty | Like `stream.example.com`. Icecast set up by the setup: `127.0.0.1` |
| Port | `port` | `8000` | **Save & test connection** also tries the port above it |
| DJ name / username | `user` | empty | Shoutcast 2's DJ name, or Icecast's source user |
| Password 🔒 | `password` | empty | The **source** password (for broadcasting), not your panel login |
| Mount | `mount` | `/live` | Icecast only |
| Stream ID | `sid` | `1` | Shoutcast 2 only |
| Quality | `bitrate` | `128` | kbps: 64 to 320 |
| List in public directories | `public` | on | Asks the stream server to list the station |
| Between shows | `autodj.play` | `auto` | `station`: the station plays the MP3s in its music folders. `panel`: the hosting panel's AutoDJ. `auto`: the station with Icecast, the panel with Shoutcast |
| *(found by the test)* | `sourcePort`, `loginStyle` | none | Which port and login shape worked. Filled in for you |
| *(fixed)* | `channels`, `sampleRate` | `2`, `44100` | Stereo, 44.1 kHz |

**AutoDJ song & listener count** (inside Broadcast server):

| Setting | Key (`source.`) | Default | Notes |
|---|---|---|---|
| Panel API | `panelApi` | empty | Your hosting panel's address followed by `/api/v2` (yesstreaming-style panels) |
| Server # | `panelServer` | `1` | Which stream on the panel |
| Panel username | `panelUser` | empty | For skip votes and dead-air skips |
| Panel password 🔒 | `panelPassword` | empty | Same. A login with a two-step code won't work |
| Albums are by | `albumArtist` | empty | Who the station's albums are by, in the request picker |
| Let listeners vote to skip | `skips.on` | off | More than half of those listening skips the AutoDJ's song |
| Skip dead air | `skips.silence.on` | on | Needs the panel login |
| …after this many seconds | `skips.silence.seconds` | `11` | 5 to 60 |

---

## Station

Settings → **Station**. Most of these are also on the welcome page.

| Setting | Key (`station.`) | Default | Notes |
|---|---|---|---|
| Station name | `name` | `My Station` | Up to 60 characters |
| Your on-air name | `hostName` | `Host` | What chat and the live light show when you go live. Up to 32 |
| Tagline | `tagline` | empty | Up to 120 |
| Listen URL | `listenUrl` | empty | What listeners' players open. Use `https://`: a `http://` stream won't play on a https page |
| Off-air chat: Chattable room | `chattable` | empty | The name after `?chat=` in your Chattable link |
| Copy the live chat into this room | `chat.toChattable.on` | off | One post a minute during shows. Needs the room |
| Website | `url` | empty | Your own site, if you have one |
| Genre | `genre` | `Various` | |
| Live light | `accent` | `#ff3d6e` | Also Classic look's first colour |
| AutoDJ light | `autoAccent` | `#4ecdff` | Also Classic look's second colour |
| Look | `look` | `classic` | `classic`, `teletext`, `msdos`, `win95`, `amber` or `comic` |

---

## Welcome page, site and network

The welcome page (Settings → Station → *Welcome page…*) saves into the
settings above and these:

| Setting | Key | Default | Notes |
|---|---|---|---|
| Finished | `setup.done`, `setup.at` | `false`, `0` | The welcome page shows until it's finished or skipped |
| Where listeners find the station | `site.mode` | `own` | `own` (the station's page), `existing` (your site, at `station.url`) or `neocities` |
| The network | `network.listing` | `private` | `public`, `unlisted` or `private` (also under Settings → Network) |
| Network directory | `network.directory` | *(empty)* | The directory's address, `https://…`. A public station checks in with it about once a minute |
| Creators' board key | `network.boardKey` | *(none)* | Set by **Join the creators' board**; it's this station's account there. Kept only in `data/config.json`, never shown; changing the directory address removes it |

## Updates

Settings → Updates: which version the station runs, whether a newer release is
out on GitHub, and **Update to …**. See the
[setup guide](setup-guide.md#updating-and-running-the-setup-again).

| Setting | Key | Default | Notes |
|---|---|---|---|
| Install updates by themselves | `updates.auto` | `false` | Checks every 6 hours; installs only when nobody is on the air |

---

## Requests

Settings → **Requests**.

| Setting | Key (`requests.`) | Default | Notes |
|---|---|---|---|
| Listeners can request songs | `enabled` | on | |
| They search your music and pick | `fromLibrary` | on | Picks go to the bottom of the queue |
| Anything not in the library becomes a slot | `freeText` | on | You fill it with a file or a link |
| Off air, requests go to the AutoDJ | `autodj` | on | Needs the panel linked |
| Most waiting requests per listener | `maxPerListener` | `3` | 1 to 10 |

---

## Calls

Calls are opened and closed in the studio's Calls panel, per show.

| Setting | Key (`calls.`) | Default | Notes |
|---|---|---|---|
| Lines open | `open` | off | Off again whenever you close them |
| Longest queue | `maxQueue` | `25` | Callers past this are told the lines are full |

The call relay for callers on strict networks is set up on a server by the
setup and kept in `data/turn.json` (🔒). On this computer, calls connect
directly.

---

## Voicemail

Settings → **Voicemail**.

| Setting | Key (`voicemail.`) | Default | Notes |
|---|---|---|---|
| Listeners can leave voicemail | `enabled` | on | Live or not |
| Most messages per listener per hour | `perHour` | `3` | 1 to 30 |
| *(not in the studio)* longest message | `maxSeconds` | `300` | Five minutes |
| *(not in the studio)* largest file | `maxBytes` | 50 MB | |
| *(not in the studio)* most a day, for the station | `perDay` | `200` | |

---

## Alerts

Settings → **Alerts**, for the **📣 Ping** button.

| Setting | Key (`alerts.`) | Default | Notes |
|---|---|---|---|
| Tapping an alert opens | `url` | empty | Empty: the station's website (`station.url`) |
| ntfy topic | `ntfyTopic` | empty | Topics on ntfy.sh are public: pick one nobody would guess |
| ntfy server | `ntfyServer` | `https://ntfy.sh` | Your own ntfy server, if you run one |

---

## Social media

Settings → **Social media**, for the **📢 Blast** button. Each account is
connected once: paste its keys and press **Connect**. The station checks
them by reading the account (nothing is posted), keeps them in
`data/config.json` under `social.accounts` 🔒, and from then on the studio
only shows "connected as …". **Disconnect** deletes the keys.

| Network | What to paste | Where it comes from |
|---|---|---|
| Discord | Webhook link 🔒 | The channel's settings (⚙) → Integrations → Webhooks → New Webhook → Copy Webhook URL. Posts never ping @everyone or roles |
| Bluesky | Handle, app password 🔒, server (optional) | Bluesky: Settings → Privacy and security → App passwords → Add. Never your account password (it's refused). Server: only for your own PDS; default `https://bsky.social` |
| Mastodon | Server, access token 🔒 | On your server: Preferences → Development → New application, scopes `write:statuses` and `read:accounts`, then "Your access token". The server's own character limit is read when you connect |
| Telegram | Bot token 🔒, channel or group | Make a bot with @BotFather (`/newbot`). Add it to the channel or group as an admin that can post. The channel is `@name`, or the chat's number (`-100…`) for a private one |
| Facebook Page | Page ID, Page access token 🔒 | A Page you manage, not a personal profile. Make an app at developers.facebook.com; in the Graph API Explorer get a Page access token with `pages_manage_posts` and `pages_read_engagement`, and extend it to a long-lived one in the Access Token Debugger. Page ID: the Page's About → Page transparency |
| X | API key, API key secret, access token, access token secret 🔒 | developer.x.com (the free plan can post): a project and app with User authentication set to **Read and write**, then Keys and tokens. Generate the access token *after* setting Read and write |

Instagram isn't offered: it only takes posts with a picture, from a
Business account through an app Meta has reviewed.

| Setting | Key (`social.`) | Default | Notes |
|---|---|---|---|
| Message to start from | `template` | `🔴 {host} is live on {station}! {show}` / `Listen: {url}` | `{url}`: Alerts' "Tapping an alert opens", else the station's website, else the tunnel address. An empty word's leftovers are tidied away |
| Post it by itself when I go live | `autoLive` | off | At most once every 30 minutes |
| Ticked in 📢 Blast by default | `accounts.<network>.on` | on | Per account; unticked ones are also left out of the automatic post |

What each blast did is kept in `data/social-history.json` (the last 30), and
in the log.

---

## The Hall

Settings → **The Hall** (or whatever you named it). Dodgeball, kart races,
stage effects and kicks are on the Hall panel on the studio's front page.

| Setting | Key | Default | Notes |
|---|---|---|---|
| The room's name | `station.hallName` | `The Hall` | Up to 40 characters |
| Open | `hall.on` | on | Closing it sends everyone out |
| Up to … people at once | `hall.cap` | `40` | 2 to 100 |
| The stage screen shows | `hall.screen` | `song` | `song` (what's playing) or `tv` (the video channel while it's live) |
| Your name tag | `hall.tag` | empty | Empty: your on-air name |
| Count down before going live | `hall.intro.on`, `hall.intro.secs` | on, `8` | 3 to 30 seconds |
| Room delay | `hall.delay` | `0` | Seconds, 0 to 30: matches the room to what listeners hear |
| *(Hall panel)* stage effects | `hall.fx` | `{ mode: 'auto' }` | How wild, which effects, whether listeners may set some off |
| *(Hall panel)* who's kept out | `hall.bans` | none | Bans by connection, with when each ends |

**Video requests** (Hall panel → 📥) are kept under `tvReq`: on or off
(`on`, off by default), the longest video (`maxSec`, 10 minutes), and how
many each person may have waiting (`perPerson`, 3). A YouTube Data API key 🔒
goes in `tvReq.apiKey`, or in the `YOUTUBE_API_KEY` environment variable; it
isn't in the studio.

---

## Video stream (YouTube)

Settings → **Video stream (YouTube)**.

| Setting | Key | Default | Notes |
|---|---|---|---|
| The channel's name | `station.tvName` | empty | Empty: the station's name + " TV" |
| Show the Stream button when it is live | `tv.on` | off | |
| YouTube channel | `tv.channel` | empty | Like `@yourchannel` |
| The show's title contains | `tv.match` | empty | Empty: any live stream. Several words: separate with commas |
| How to tell | `tv.mode` | `auto` | `auto` (from the channel), `live` (use the link below), `off` |
| The stream's link | `tv.url` | empty | For `live` |

---

## Chat

In the studio's Chat panel.

| Setting | Key | Default | Notes |
|---|---|---|---|
| Slow mode | `chat.slowModeSec` | `0` | Seconds between one person's messages, 0 to 300 |
| *(not in the studio)* longest message | `chat.maxLen` | `400` | Characters |
| *(not in the studio)* how often the live chat is copied | `chat.toChattable.everySec` | `60` | Seconds |
| 📟 LED banner | `banner` | off | Its lines, colour, speed, font, effect |
| 📰 Current Events | `events.items` | none | Up to 20 links |

Pins, emotes and the chat history are kept in their own files in `data/`
(`pins.json`, `emotes/`, `chat-history.json`).

---

## Music folders

Settings → **Music folders**.

| Setting | Key | Default | Notes |
|---|---|---|---|
| One folder per line | `music.folders` | none | Full paths where the station runs. Nothing is copied |

Songs sent from the browser on the welcome page go to the station's `music`
folder (`/opt/selfcast/music` on a server), which is added to this list.

---

## DJs

Settings → **DJs who can go live remotely**. Each DJ is kept in `djs` with
their username, display name and colour. The password is kept only as a
scrambled form (a salted hash) 🔒. DJs log in at `<your address>/console`.

---

## Sharing, tunnel and publishing

Settings → **Sharing & tunnel**.

| Setting | Key | Default | Notes |
|---|---|---|---|
| Tunnel mode | `tunnel.mode` | `quick` | `quick` (no account, new address every start), `named` (permanent, free Cloudflare account) or `off`. A server with a domain: `off` |
| Tunnel token 🔒 | `tunnel.token` | empty | For `named`, from Cloudflare Zero Trust → Tunnels |
| Its public address | `tunnel.publicUrl` | empty | For `named`. A server with a domain: `https://your.domain` |
| Neocities API key 🔒 | `publish.neocities.key` | empty | It can change any file on that site |
| Folder on the site | `publish.neocities.dir` | `selfcast` | |
| Update automatically | `publish.neocities.auto` | on | On start, a new address, settings changes and shutdown |
| *(found from the key)* | `publish.neocities.site` | empty | The site's name |

**Links** (Settings → Links) are kept in `data/extras.json`.

---

## The studio's address and ports

Set by the setup; change them only if you know why.

| Setting | Key | Default | Notes |
|---|---|---|---|
| The studio on the web | `studio.url` | empty | Like `https://radio.example.com:8443`. Empty: the studio answers on the station's own machine only |
| Studio port | `ports.studio` | `7700` | Always on `127.0.0.1` only |
| Public port | `ports.public` | `7701` | Listeners, callers, DJs |

---

## Not in Settings

| Key | Default | What it is |
|---|---|---|
| `secret` 🔒 | made on the first start | Signs DJ sessions and guest passes. Changing it logs every DJ out |

---

## Environment variables

For the station's service, or a terminal. On a server, put them in the
service (`systemctl edit selfcast`, then an `[Service]` section with
`Environment=NAME=value` lines).

| Variable | What it does |
|---|---|
| `LT_DATA` | The data folder (default: `data/` beside the code). Music sent from the browser then goes to its `music` folder |
| `YOUTUBE_API_KEY` | A YouTube Data API key for video requests 🔒 |
| `SELFCAST_UPDATE_REPO` | Where Settings → Updates looks for releases, `owner/name` on GitHub (default: `repository` in `package.json`) |

The engine also takes three switches: `--no-open` (don't open the studio in
a browser), `--no-tunnel` (don't start the tunnel) and `--lan` (let other
devices on your network reach the public port directly; by default it only
answers on the station's own machine, behind Caddy or the tunnel).

For `selfcast setup` and `selfcast studio`:

| Variable | What it does |
|---|---|
| `SELFCAST_SSH` | The ssh program to use (on Windows the default is Windows' own) |
| `SELFCAST_SSH_ARGS` | More arguments for ssh, like `-i ~/.ssh/other_key` |
| `SELFCAST_HOME` | Where the "on this computer" route puts the station (default: a `Selfcast` folder in your home folder) |
| `SELFCAST_NO_BROWSER` | Don't open a browser at the end |

The variables only the tests use are listed in the
[contributing guide](../CONTRIBUTING.md).
