# Working on SelfCast Studio

How the code is laid out, how to run a station of your own to try changes
on, the tests, and how to send a change. For how the parts fit together,
read [how it works](docs/how-it-works.md) first.

## What you need

- Node.js 22 or newer.
- Chrome or Edge, for the studio.
- `npm install` in the repository. That's the only build step there is.

## The layout

| Folder | What's in it |
|---|---|
| `engine/` | The station: one Node.js program (`main.js` starts it). `hub.js` holds people, chat, the queue and calls; `config.js` holds the settings and their defaults; `hall*.js` is the Hall and its games; `source.js` talks to the stream server; `recorder.js`, `voicemail.js`, `publish.js`, `tunnel.js` and the rest each do one job, named in a comment at the top of the file |
| `web/` | Pages served as they are, with no build step. `studio.html` (the studio), `listen.html` (the listener page and `/embed`), `console.html` (DJs), and their scripts in `web/js/` and styles in `web/css/` |
| `web/hall/` | The Hall's client: the room, its drawings (`hall-art.js`) and its 2.5D and 3D views |
| `web/vendor/` | Third-party files shipped as they are: the LAME MP3 encoder (LGPL, see `lame.LICENSE`) and a QR code maker |
| `cli/` | `selfcast setup`, `selfcast studio` and `selfcast start` (`selfcast.mjs` starts them) |
| `server/` | What the setup runs on a server: `setup.sh`, the service file, the studio login and the call relay |
| `test/` | The tests (`node --test`) |
| `docs/` | The guides |

Every file starts with a comment saying what it's for. Read that before
changing it.

## Running a station to try things on

Never try changes on a real station. Run one of your own with its own data
folder, so nothing touches a real `data/`:

```
mkdir scratch
LT_DATA=./scratch node engine/main.js --no-open --no-tunnel
```

On Windows PowerShell:

```powershell
$env:LT_DATA = "$PWD\scratch"; node engine/main.js --no-open --no-tunnel
```

- `--no-open` stops it opening the studio in your browser.
- `--no-tunnel` keeps it off the internet.

Then open the studio at http://127.0.0.1:7700 and the listener page at
http://127.0.0.1:7701. If those ports are taken (by a real station, say),
stop the scratch station, set other ports in `scratch/config.json`:

```json
{ "ports": { "studio": 7780, "public": 7781 } }
```

and start it again. `scratch/` is your test station's data: delete it to
start over, with the welcome page and all.

To try the setup's "on this computer" route without touching your own
folders, set `SELFCAST_HOME` to a scratch folder and `SELFCAST_NO_START=1`.

## Tests

```
npm test
```

There are about 150 tests. They cover:

- the stream protocol against fake Shoutcast servers (finding the port and
  login, a wrong password, reconnecting after a drop);
- people, chat, the queue and calls over real sockets (queue order, passes,
  DJ logins, permissions, chat limits, the studio lock-down);
- the Hall and every game's rules;
- publishing, the video watcher, skips and dead air;
- the setup's command line and the welcome page.

The tests start their own stations on ports 17780–17789 and 16000, each
with a throwaway data folder. Tests that time things can fail when the
computer is very busy; run them again before chasing a failure.

Variables the tests use to make the engine quicker or quieter:

| Variable | What it does |
|---|---|
| `LT_DATA` | The data folder |
| `LT_CALL_GRACE_MS`, `LT_STUDIO_GRACE_MS`, `LT_HEARTBEAT_MS`, `LT_PING_COOLDOWN_MS` | Shorter waits |
| `LT_NO_SILENCE`, `LT_NO_TVREQ_TICK`, `LT_NO_LIBRARY_INDEX`, `LT_NO_EMOTE_SEED`, `LT_NO_AUTODJ`, `LT_NO_UPDATES` | Switch a background job off |
| `LT_SKIP_DRY` | Skip votes don't press the panel's button |
| `LT_NEOCITIES_API` | A fake Neocities to publish to |
| `LT_SOCIAL_MOCK` | Send every social network's requests to this address instead (a fake; nothing is posted) |
| `LT_SOCIAL_REPEAT_MS`, `LT_SOCIAL_AUTO_GAP_MS` | Shorter social blaster guards |

Add a test with every change in behaviour, and add new test files to the
`test` script in `package.json`.

## How the code is written

- **No build step and no framework.** Pages are served as they are written.
- **The listener page is plain old JavaScript** (ES5: `var`, no arrow
  functions, no modules), so it runs on very old phones. The studio, the DJ
  console and the engine use modern JavaScript.
- **The engine stays small:** one dependency (`ws`). Think hard before adding
  a second.
- **The show comes first.** Nothing a listener does may slow down or break a
  live show: limits on everything, background work that steps aside when the
  engine is busy, and saves that can't crash it.
- **Secrets stay in the engine.** A password, key or token never goes to a
  browser, a log or a command line. The studio is told only whether one is
  set.
- **Plain words** in everything a person reads: the studio, messages, the
  docs. Say what happens and what to do, without jargon.
- When a change makes a guide wrong, fix the guide in the same change.

## Sending a change

1. Make a branch, and keep the change to one thing.
2. Run `npm test`.
3. Open a pull request saying what changes for someone using the station,
   and how you tried it.

SelfCast Studio is under the [GNU AGPL, version 3 or later](LICENSE). By
sending a change you agree that it's published under the same license.
