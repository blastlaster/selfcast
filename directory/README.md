# The network directory

The phone book of public SelfCast Studio stations. It keeps a list and nothing
else: no audio, no chat, no accounts. Listening, chat and calls always go
straight to each station's own server.

One directory serves the whole network, so most people never run this: their
station only needs the directory's address (Settings → Network). This folder is
for whoever keeps the directory. It isn't part of the `selfcast` package.

## How it works

- A station set to **Public** POSTs its own address to `/api/checkin` about
  once a minute, and when a show starts or ends.
- The directory never takes the station's word for anything. It reads
  `<address>/api/status` from the station itself and lists it only if that says
  `"network": "public"`. So nobody can list a fake station, or someone else's.
- It reads every listed station again every 3 minutes. A station that turns
  Unlisted or Private drops out at the next read. One it can't reach for 10
  minutes shows as offline, and after 3 days it's dropped.
- Only `https://` addresses on the public internet are accepted: no logins in
  the address, no private or local networks.

| Address | What |
|---|---|
| `/` | The list as a page, with a **Report** button on each station |
| `/rules` | The listing rules |
| `/api/stations` | The list as JSON, for apps (any site may read it) |
| `/api/checkin` | `POST {"url": "https://…"}` from a station |
| `/api/report` | `POST {"url", "reason"}` from the page |
| `/health` | `{"ok": true, "stations": N}` |

`/api/stations` lists live stations first, then AutoDJ, then offline; the
busiest first within each. Each entry has `url`, `name`, `tagline`, `genre`,
`accent`, `listenUrl`, `state` (`live`, `autodj` or `offline`), `dj`, `show`,
`song`, `listeners` and `checkedAt`.

## Running it

Node 22 or newer, no packages to install.

```sh
node directory/server.mjs
```

It listens on `127.0.0.1:7800`; put a web server in front of it for HTTPS.

| Environment | Default | |
|---|---|---|
| `DIRECTORY_PORT` | `7800` | |
| `DIRECTORY_HOST` | `127.0.0.1` | |
| `DIRECTORY_DATA` | `./directory-data` | Where the files below live |
| `DIRECTORY_NAME` | `SelfCast network` | Shown on the page |
| `DIRECTORY_TRUST_PROXY` | off | `1` behind Caddy or nginx, so limits count each visitor, not the proxy |
| `DIRECTORY_ALLOW_LOCAL` | off | `1` lets stations on this machine or a private network in. For testing only |

### On a server (Ubuntu, with Caddy)

1. Point a domain at the server, e.g. `directory.example.org`.
2. Install Node 22 and Caddy, and copy this folder to `/opt/directory`.
3. Add a user for it: `useradd --system --home /var/lib/directory --create-home directory`.
4. `/etc/systemd/system/directory.service`:

   ```ini
   [Unit]
   Description=SelfCast network directory
   After=network-online.target

   [Service]
   User=directory
   Environment=DIRECTORY_DATA=/var/lib/directory DIRECTORY_TRUST_PROXY=1
   ExecStart=/usr/bin/node /opt/directory/server.mjs
   Restart=always
   NoNewPrivileges=true
   ProtectSystem=strict
   ReadWritePaths=/var/lib/directory

   [Install]
   WantedBy=multi-user.target
   ```

5. `/etc/caddy/Caddyfile`:

   ```
   directory.example.org {
       reverse_proxy 127.0.0.1:7800
   }
   ```

6. `systemctl enable --now directory && systemctl reload caddy`, then open
   `https://directory.example.org`.

Stations then set `https://directory.example.org` as their directory address.

## The creators' board

The same server runs the creators' board at `/board`: threads for station owners
(collabs, guest spots, promo swaps, help), a list of the stations on it, and
levels like the Interface's. It's members only, and members are stations:

1. In the studio, **Join the creators' board** makes the engine call
   `POST /board/api/join {url}`. The board answers with a one-time code, which
   the engine serves at `<station>/api/board-proof` for 5 minutes.
2. The engine calls `POST /board/api/join/verify {url}`. The board reads the
   code back from the station's own address; a match makes the station a member
   and returns its **key**, which the engine keeps in its settings. Joining
   again replaces the key.
3. **Open the board** sends the key to `POST /board/api/link` for a one-time
   sign-in token (2 minutes). The board page trades it for a session cookie
   (`HttpOnly`, `SameSite=Strict`, `Secure` behind HTTPS, 90 days). Every change
   from the page also needs an `X-Board: 1` header, which other sites can't send.

| Environment | Default | |
|---|---|---|
| `BOARD_KEEPERS` | *(none)* | Station addresses that moderate (`https://…`, separated by spaces or commas): delete any post, pin threads, ban stations, read reports. Add the line to the service's `Environment=` |
| `BOARD_THREAD_LEVEL` | `4` | The level that unlocks starting threads (keepers can always). The Interface uses 11; a new board with few members needs it lower |

Its files are in `DIRECTORY_DATA/board/`: `board.json` (members, threads,
keys and sessions, the last two stored hashed) and `reports.jsonl`.

## The wiki

`/wiki` shows SelfCast Studio's own docs (`README.md` and `docs/*.md` from this
repo) as pages anyone can read, with a link for every section and a search
(`/wiki/search?q=`, and `/wiki/api/search?q=` as JSON for the board). The repo
is the only copy: deploy the docs with the server and the wiki follows any
change to a file. The board turns wiki links in posts into 📖 *Page › Section*
links, and suggests sections while people write questions.

| Environment | Default | |
|---|---|---|
| `WIKI_ROOT` | this repo | The folder that holds `README.md` and `docs/` |
| `WIKI_EDIT_URL` | *(none)* | Adds **Suggest an edit** on each page: this address plus the file's path, e.g. `https://github.com/<org>/selfcast/edit/master` |

On a server, copy `README.md`, `CONTRIBUTING.md` and `docs/` next to the
`directory` folder (`/opt/README.md`, `/opt/docs/…` for `/opt/directory`), or
set `WIKI_ROOT` to where they are.

## Keeping it

Whoever runs the directory is answerable for what it lists. In
`DIRECTORY_DATA`:

| File | |
|---|---|
| `stations.json` | The list (the directory rebuilds it from check-ins; safe to delete) |
| `reports.jsonl` | One line per **Report**: time, station, reason, and a short code per visitor (not their address) |
| `blocked.txt` | Hosts never to list, one per line (`#` for notes). Read again as soon as it changes: a blocked station leaves the list at once |

Limits: 30 check-ins a minute from one address, 3 a minute for one station, and
5 reports an hour from one visitor.

One thing it doesn't guard against yet: a domain that resolves to a public
address when checked and a private one a moment later (DNS rebinding). The most
that does is make the directory read `/api/status` from inside its own network,
and that answer is only used if it looks like a public SelfCast station. Run the
directory on a server of its own, with nothing else listening.
