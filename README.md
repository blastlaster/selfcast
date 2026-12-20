# SelfCast Studio

Your own internet radio station, on your own server: a live studio in the
browser, a listener page with chat, song requests, call-in and voicemail,
and a little pixel room ("The Hall", or whatever you call it) for listeners
to hang out in. Free and open source (AGPL-3.0-or-later).

> Work in progress: tested end to end on a real server, not yet published.

**See it running:** [FunpostFM](https://esfores.neocities.org), a station built on
the same engine: the listener page, chat, call-in and the Hall.

## The guides

| Guide | For |
|---|---|
| [Setting up your station](docs/setup-guide.md) | Getting a server and running the setup, step by step |
| [The studio guide](docs/studio-guide.md) | Doing a show, calls, voicemail, chat, the Hall, off air |
| [Settings reference](docs/settings.md) | Every setting: where it is, its default, what it does |
| [How it works](docs/how-it-works.md) | The parts, the ports, the data folder, security |
| [Working on SelfCast Studio](CONTRIBUTING.md) | The code, a test station, the tests, sending changes |

## Set up a station

The full walk-through, from getting a server to going live, is in
[docs/setup-guide.md](docs/setup-guide.md). In short:

Needs Node.js 22 on the computer you run this from.

```
npx https://github.com/blastlaster/selfcast/archive/refs/tags/v0.1.0.tar.gz setup
```

(That's the newest release's line; each release on the
[releases page](https://github.com/blastlaster/selfcast/releases) gives its
own. From a copy of this repository: `npm install`, then `npm run setup`.) It
asks four things:

1. **Where the station runs.** On a server you reach with SSH (recommended:
   a small Ubuntu 22.04 or 24.04 server; it stays on air when your computer
   is off), or on this computer (off whenever the computer is).
2. **Its web address.** Your own domain, pointed at the server with an A
   record (HTTPS is set up for you), or a free temporary Cloudflare tunnel
   address that changes whenever the station restarts.
3. **The stream.** An existing Shoutcast or Icecast host, Icecast set up on
   your server (needs a domain), or later.
4. **Your login.** For the studio on the web and for going live from
   anywhere. It stays on your station: passwords you type go only there.

On a server it installs Node.js, the station in `/opt/selfcast` (a
`selfcast` system service), Caddy for HTTPS or cloudflared for the tunnel,
Icecast if asked, a call relay (coturn) for call-ins, and a firewall. Run it
again any time: settings and the station's data are kept.

| | Own domain | Tunnel |
|---|---|---|
| Listener page | `https://your.domain` | the tunnel address (shown in the studio) |
| Studio | `https://your.domain:8443` (your login) | `selfcast studio root@your-server` (through SSH) |
| Stream (Icecast here) | `https://your.domain/stream` | — |

On this computer, the studio is at http://127.0.0.1:7700 and
`start-station` (in the station's folder) starts it.

## The first time you open the studio

A welcome page asks about the station itself, one screen at a time. Skip
anything; it's all in Settings later, and Settings → Station → *Welcome
page* opens it again.

1. **Your station:** its name, your on-air name, a tagline.
2. **Its look:** one of six stock looks, and your two colours (live and AutoDJ).
3. **Where listeners find it:** the station's own page, your own site (with a
   link or an embed code), or a Neocities site the station keeps up to date.
4. **Chat:** built in; optionally a Chattable room for when nobody is live.
5. **Video:** your YouTube channel, for the 📺 Stream button while you're live.
6. **Music:** a folder on this computer, or songs sent from your browser
   (on a server they go to `/opt/selfcast/music`).
7. **The network:** public, unlisted or private. Public stations are listed in
   the network directory, live ones first (private until you choose; see
   Settings → Network in the [studio guide](docs/studio-guide.md#the-network)).

## Looks

The listener page comes in six looks: **Classic** (a pastel page in your
station's two colours), **Teletext**, **MS-DOS**, **Windows 95**, **Amber
Terminal** and **Comic Strip**. Pick one on the welcome page or in Settings →
Station; listeners see the change straight away. Add `?look=amber` (or any
of `classic teletext msdos win95 amber comic`) to the page's address to
preview one.

## Commands

```
selfcast setup            set up a station
selfcast update [server]  bring a station to a new version (keeps its settings and data)
selfcast studio [server]  open a server's studio through SSH
selfcast start            run the station on this computer
```

## Station settings worth knowing

| Setting | Where | Default |
|---|---|---|
| Station name, tagline, colours | Settings → Station | "My Station" |
| The listener page's look | Settings → Station → Look | Classic |
| The Hall's name | Settings → The Hall | "The Hall" |
| The video channel's name | Settings → Video stream | "<station name> TV" |
| Stock chat emotes | `engine/emotes-stock/` (drawn by `make.mjs`) | added on the first start |

Everything the station knows about itself lives in `data/config.json`.
Every setting is in [the settings reference](docs/settings.md).

## Tests

```
npm test
```

## License

AGPL-3.0-or-later: anyone who runs a changed copy for others must share
their changes. See `LICENSE`.
