# The studio guide

Everything you do once the station is set up: doing a show, music,
requests, calls, voicemail, chat, the Hall, and what happens while nobody is
live. Setting up comes first, in [the setup guide](setup-guide.md). Every
setting is listed in [the settings reference](settings.md).

**Contents:** [The studio](#the-studio) · [Doing a show](#doing-a-show) ·
[Music](#music) · [Requests](#requests) · [Calls](#calls) ·
[Voicemail](#voicemail) · [Monitoring](#monitoring-without-echo) ·
[Sound](#sound) · [Tracks](#tracks-make-music-on-air) ·
[When something goes wrong](#when-something-goes-wrong-on-air) ·
[Chat](#chat) · [The LED sign and Current Events](#the-led-sign-and-current-events) ·
[Pinging listeners](#pinging-listeners) ·
[Blasting your socials](#blasting-your-socials) · [The Hall](#the-hall) ·
[The video channel](#the-video-channel) · [Off air](#off-air) ·
[Recordings and the show log](#recordings-and-the-show-log) ·
[Your site](#putting-it-on-your-site) · [Other DJs](#other-djs)

---

## The studio

The studio is the page you run the station from. It holds all the sound:
your microphone, the music, the soundboard, the effects, and your callers.
Your browser mixes it, encodes it as MP3 and sends it to the station, which
passes it on to the stream.

| Where the station runs | How you open the studio |
|---|---|
| A server with its own domain | `https://your.domain:8443`, with the login you made during setup |
| A server without a domain | `selfcast studio root@your-server`, which opens it through SSH |
| This computer | http://127.0.0.1:7700 |

Use Chrome or Edge on a computer, and allow the microphone when it asks.
**Keep the studio tab open while you're live**: minimising it is fine,
closing it ends the sound. The station itself keeps running when the studio
is closed.

**Wear headphones.** Speakers feed the stream back into your microphone.

---

## Doing a show

| | |
|---|---|
| **Go live** | Tap twice (the first tap arms it, so a stray click can't start a show). With the countdown on (Settings → The Hall), it counts down first; tap again to call it off. Every show is recorded from the moment you go live. |
| **End show** | Tap twice. The station goes back to the AutoDJ, if your stream has one. |
| **Rec** | Record off air too: a rehearsal, a pre-show. |
| **✂ Clip** / `K` | Drops a marker in the recording, for cutting clips later ([Recordings](#recordings-and-the-show-log)). |
| **Mic** / `M` | Mutes every host mic at once: the cough button. |
| **⏮ / Pause after this track** | Restart the current song, or let it finish and wait. |
| **Pads** / `1`–`0`, `-`, `=` | The soundboard. Press a playing pad again to stop it, `Esc` stops all. Banks are saved and switchable; **Edit** sets sounds, labels, keys, colours and loops. |

Hotkeys never fire while you're typing. Every save says so on its button.
`Esc` or a click outside closes a window, and it asks first if you have
typed something you haven't saved.

Listeners hear you a few seconds late. That's normal for internet radio:
the stream server and their player each hold a little back.

### Music

- **Play now / Next / + Queue** on any song. *+ Queue* always goes to the
  bottom.
- **Playlists:** add songs from the Library tab, or a whole folder (with its
  subfolders) at once. Every add, ✕ remove or ↑↓ move is saved the moment you
  make it, and a removal can be undone from the message that pops up.
- **When the queue runs out** (under the player): *stop*, *keep going from a
  playlist* (shuffled if you like), or *keep going, random from the library*,
  which skips anything played recently. Those songs are marked **auto**, and
  anything you or a listener adds goes in ahead of them.
- **🔀 Shuffle** (under the queue): the queue plays in a random order, and no
  song plays twice until every one has had its turn. Requests and voicemails
  keep their place at the front.
- **Just played:** the last 50 songs, when each started and who asked for it.
  **Again** puts one back up next.
- **Bring music back when a call ends** (Mixer): if music was playing when a
  caller went on air, it fades back in when the last caller leaves the air.

Music comes from the folders under Settings → Music folders. Nothing is
copied: files are read where they are. On a server, songs you send from the
browser (on the welcome page) go to the station's own `music` folder.

Songs show their cover art from the picture embedded in the file, or a
`cover.jpg` or `folder.jpg` beside it.

### Requests

Listeners press **Request**, search your music and tap a song. It goes to
the bottom of the queue with their name on it, and the room sees it in chat.

If a song isn't in your library they can ask for it anyway. It becomes a
highlighted **request slot** in the queue. Press **Fill** to upload the song
or paste a link: a direct audio link always works, and YouTube and similar
pages work if [yt-dlp](https://github.com/yt-dlp/yt-dlp) is installed where
the station runs. A slot the queue reaches before you fill it moves to the
bottom, buying you time.

In the chat, every message has a **♫** button. It searches your library
using whatever the person typed ("can you play that roygbiv song" finds
Roygbiv) and queues your pick in one tap.

Each listener can have three requests waiting; change it under Settings →
Requests.

### Calls

Calling is **off until you open the lines**. Open them and a **Call in**
button appears on the listener page: no app, no phone number, no account.
Callers agree that they're going out live before their microphone opens.

- Waiting callers **hear the show live** through the call, with no stream
  delay.
- **Screen** a caller: you hear them, the air doesn't. Hold **talk off air**
  to answer them privately.
- **🎙 Talk** (talkback): hold it on anyone on air or backstage to talk to
  them alone while the show goes on. Let go and you're both back as you were.
- **On air** adds a caller to whoever is already talking, so two callers can
  talk to each other and to you. With a caller already on, the next shows
  **Add to air** and **Swap in** (which sends the current caller back to the
  queue).
- **To front:** move an interview guest ahead of the queue.
- **Make co-host:** move a caller into the co-host lane on the spot.
- Everyone hears a **mix-minus**: the show without their own voice, so
  nobody hears themselves echo.

**Callers on phones.** A caller who loses signal keeps their place for a
minute, and the call picks up by itself when they're back. Phones pause a web
page's microphone whenever the browser isn't in front (another app, the home
screen, the lock screen). They still hear the show, so you can ask them to
come back. You see **📵 switched away** within about a second, and
**reconnecting…** while a connection is down.

Callers on strict mobile networks connect through the station's **call
relay**, which the setup installs on a server.

**Guest passes** (Calls → Guest pass) give a six-digit code and a QR code.
The guest scans it, or taps *I have a code* on the listener page, and lands
backstage in the co-host lane, ahead of the queue. Passes expire, work once
and never give control of the studio.

**A guest in the room with you?** Plug in a second mic (Mixer → *Add an
input*), or give them a pass to use on their phone, with headphones.

**Record every call on its own** (Calls panel): each call is saved as its
own MP3, both sides, from the moment the caller connects until they hang up.
Calls being recorded show **● rec**.

### Pinned messages

Up to five notes sit at the top of the chat for everyone, including people
who arrive later. **📌 New pin** writes one, and 📌 on any chat message pins
that. Pins can be edited, moved and unpinned, and they stay through
restarts. They take `**bold**`, `*italic*`, `__underline__`, `~~strike~~`
and links.

---

## Voicemail

Listeners can leave a voicemail of up to 5 minutes, recorded in the page or
sent as an audio file, whenever the station is on, live or not. Messages
show up under **Calls → Voicemail**:

- **▶ Listen** plays it in your headphones only, never on air.
- **Next** or **+ Queue** puts it on air.
- ☆ stars it, ⤓ downloads the MP3, **→ Pad** copies it to the soundboard.

Nothing a listener sends is kept or opened as it arrived:

1. **Audio only, judged by its bytes.** Anything else is refused, whatever
   its name. There are size and rate limits (by default 3 a listener an hour,
   200 a day for the station).
2. **Quarantine.** Held under a random name, never served, never opened.
3. **ClamAV** scans it, if it's installed where the station runs (optional).
4. **Rebuilt.** The studio decodes it in a sandboxed page, kept apart from
   the studio by the browser. Only plain sound comes back. The studio trims
   silence, levels the volume and writes a brand-new MP3; the original is
   deleted. Anything that doesn't decode as audio is thrown away.

Tags and location data don't survive step 4. Only you and your DJs can
listen.

---

## Monitoring without echo

The monitor (Mixer → *Monitor*) is what you hear in your headphones: music,
pads, callers and co-hosts, but **not your own inputs**, so a mic or
interface that already lets you hear yourself never doubles you up. Press
**🎧** on an input to hear it while testing a device, then switch it off.

Some interfaces (loopers, many USB mixers) send the computer's sound back
into their own input. Monitor through one of those and everything you hear
goes back on air a moment late, and callers hear themselves. Two ways out:

- **Plays on:** send the monitor to other headphones (the computer's own
  jack, a USB headset) instead of the broadcast interface. Needs Chrome or
  Edge.
- Turn off the device's setting that routes computer audio back into it.

Also in the monitor:

- **Hear AutoDJ when off air** plays the station's stream while you're not
  live. It's never part of the mix and pauses by itself when you go live.
- **Ring for calls & voicemail** (on by default): a short ring when someone
  calls in, and a chime when a voicemail arrives. Never on air.
- **Check for echo** plays three quiet beeps in the monitor and tells you
  which input, if any, hears them.
- **Program out (for OBS)** puts the finished show, exactly what goes on air,
  on an output of its own: a virtual cable you pick in OBS for video shows.

---

## Sound

- **EQ** on every channel, the soundboard included: low, mid and high
  (±12 dB), plus a limiter, on by default, that stops the channel clipping.
- **FX** on voice channels: echo, reverb, telephone, robot. **FX on / off**
  switches them off without losing your settings.
- **Hear my voice effects** (Monitor): your mic stays out of the monitor, but
  its echo and reverb tails are added.
- **A ceiling on the whole output:** nothing goes out above −1 dB.
- Click an input's name to rename it.

**A DAW, synth or mixer:** Mixer → *Add an input* → **Line / instrument**.
Line inputs are stereo, have echo cancelling and noise suppression switched
off (they wreck music), and are never turned down under voices.

---

## Tracks: make music on air

The **Tracks** panel (bottom of the studio on a wide screen, the **Tracks**
tab on a narrow one) is a small multitrack recorder.

- **+ Track**, pick its input, press **●** to arm it, then **● Rec**.
  Everything else plays while you record, so you can layer takes. **Space**
  plays and pauses, **R** records, **Home** goes back to the start.
- Takes are recorded dry, straight from the input.
- **Edit:** drag a take to move it, drag its edges to trim, **Split** (S),
  **Delete take** (Delete), **Undo** (Ctrl+Z).
- Each track has mute, solo, volume, pan and **FX**: three-band EQ, a
  limiter, echo, reverb, telephone and robot.
- **Mastering** on the whole Tracks mix: EQ, compressor, make-up gain and a
  ceiling, with *Gentle*, *Voice* and *Loud* presets. While it plays it shows
  the loudness (LUFS) and the peak.
- **On air:** listeners hear the tracks through the **Tracks** channel on the
  Mixer. Untick it to work in your headphones only.
- **Import file** (or drop files on a track) and **From library** put audio
  at the playhead.
- **Export mix…:** WAV or MP3, with or without mastering, optionally brought
  to −16, −14 or −23 LUFS. Tick to also download it, add it to your library
  or put it on a pad. **Export stems** saves one file per track.
- **Lag fix:** every take is moved earlier by the delay your devices report.
  If takes still land early or late, untick *auto* and nudge the number until
  a clap lands on the beat.

Projects save themselves as you work, in the station's `data/daw/` folder.

---

## When something goes wrong on air

- **Dead air:** while you're live, 8 seconds of silence puts a red
  **DEAD AIR** bar across the studio and sounds an alarm in your headphones
  every 10 seconds. At 30 seconds the music starts by itself (Music → *If
  dead air lasts 30 s, start the music* to turn that off).
- **A device switched off or unplugged:** a red bar names it. It reconnects
  by itself when it comes back.
- **The monitor's output disappears:** the monitor moves to the default
  output so you're never left hearing nothing, and moves back when the
  device returns.
- **The stream server drops:** the station keeps trying, and the recording
  carries on.
- **The studio tab reloads:** callers reconnect by themselves. If it's gone
  for more than 15 seconds, callers are told the studio closed.
- **The station restarts** (a crash, an update): the studio dims and says
  so. If it's back within 10 minutes, you go back on air as soon as the
  studio reconnects, and the recording continues in a new file. Callers have
  to call back.
- **Something isn't working:** Settings → **Report a problem**. It gathers the
  station's version, what it's doing and the last lines of its log (with
  passwords and keys blanked) for you to read, add to and send.

---

## Chat

The chat is the station's own: on the listener page, in the Hall and in the
studio. You can hide any message, set **slow mode**, and pin notes (above).

Listeners can type commands such as `/np` (what's playing), `/request`,
`/who` and `/fortune`; `/help` lists them. Only the person who typed sees the
answer, unless it's meant for everyone.

**😀 Emotes** (Chat panel) adds picture emoji: a name and a picture.
Typing `:name:` shows it everywhere. Ordinary emoji have codes too
(`:fire:`, `:thumbsup:` and about 480 more), and the **🙂** button beside the
studio's chat box opens a picker.

**Chattable.** You can give the station a [Chattable](https://chattable.net)
room (Settings → Station). While nobody is live the listener page shows that
room. Tick *During shows, copy the live chat into this room* and the studio
posts the show's chat there once a minute, so people who only follow the
room see the conversation. The studio does the posting, so keep it open.

---

## The LED sign and Current Events

**📟 LED banner** (Chat panel) is a dot-matrix sign along the top of the
listener page, for news, jokes and notices, with a live preview. Lines can
use shortcuts that fill themselves in: `%current`, `%artist`, `%title`,
`%dj`, `%show`, `%listeners`, `%station`, `%time`, `%pin1`–`%pin5`. Fonts and
effects are in the editor.

**📰 Current Events** (Chat panel) is a list of links with a title and an
optional note each, up to 20. The listener page shows an **📰 Events**
button while there are any.

Both are published with the station, so they stay up on a published site
while the station is off.

---

## Pinging listeners

Press **📣 Ping** whenever you want people told, live or not. Nothing is
ever sent by itself. Edit the title and message and press **Send alert**.
At most one a minute.

The easiest way for listeners to get pings is [ntfy](https://ntfy.sh): set a
topic under Settings → Alerts, and people install the free ntfy app and
subscribe to it. Topics on ntfy.sh are public, so pick a name nobody would
guess.

---

## The network

The network is a list of stations, live shows first, then stations playing
music, then ones that are offline, each with how many are listening. It only
points people to you: they still listen, chat and call on your own server.
Choose under **Settings → Network**:

| Choice | In the list | Reachable by |
|---|---|---|
| **Public** | Yes, with whether you're live, what's on and the listener count | Anyone |
| **Unlisted** | No | Anyone with your address |
| **Private** (the default) | No, and the station never contacts the directory | Your own site and audience |

Public also needs the **directory address** (the network's own site) and a
public address for your station (a server set up with `selfcast setup`, or a
tunnel). The section says whether you're in the list and when the directory
last heard from you. Switch away from Public and you drop out of the list within
a few minutes.

**The creators' board** is where station owners find each other: collabs,
guest spots and calls, promo swaps, and help. Once a directory address is set,
Settings → Network has **Join the creators' board**: the board checks the
station is yours by reading a one-time code from your station's own address, so
there's no password, but the station needs a public address (and your station
can be Unlisted). Then **Open the board** signs you in in a new tab.

- Everyone can read and reply. **Starting threads unlocks at level 4**: posting
  earns XP (+10 for a real post of 12 or more characters, up to 120 a day; +5
  when someone quotes you, up to 60 a day), and level *n* needs 3·(*n*−1)² XP.
- `>>123` quotes a post, `>` at the start of a line is greentext. **Replies to
  you** lists posts that quote yours.
- **Creators** lists every station on the board; each profile has the station's
  link and a contact line you write under **You**. Your name, tagline and colour
  come from the station.
- Threads with no reply for 30 days go to the **Archive** (read-only).
- **Report** sends a post to the board's keepers, who can delete posts, pin
  threads and ban stations.
- **The wiki** (a link at the top of the board) is this guide and the rest of
  the docs, readable by anyone, with a link for every section (the **#** by
  each heading copies it). On the board, a wiki link in a post shows as
  📖 *Page › Section*; you can also write `[[studio-guide#calls]]`. The reply
  box has a wiki search with **Insert**, a new thread suggests sections that may
  already answer it, and Help & tech threads show the closest ones at the top.

**↪ Hand off** (next to End show, while you're live) ends your show by
sending your listeners to another station in the network that's live right
now: pick one, and your listener page says "Head over to …?" for the next 15
minutes, and the chat says so too. It's there once a directory address is set.

## Blasting your socials

**📢 Blast** sends one message to all your social accounts at once:
Discord, Bluesky, Mastodon (and servers like it), Telegram, a Facebook Page
and X. Connect them first under Settings → Social media (see the
[settings reference](settings.md#social-media) for where each key comes
from).

The message starts from your template, filled in with the station, your
on-air name, the show title and your site's link; edit it as you like. Tick
the accounts it should go to (each shows how long the message is against
that network's limit) and press **Send to all**. A message too long for one
network is shortened there with "…", keeping the link at the end.

You get a line per network: ✅ with a link to the post, or ❌ with the
reason in plain words (a revoked key, a deleted channel, too many posts).
One failing never stops the others. **Try the failed … again** resends
only those. A network that took a post in the last 30 seconds refuses the
same press twice. The last few blasts are listed at the bottom of the
dialog.

To post by itself when you go live, tick **Post it by itself when I go
live** in Settings → Social media. It posts the template, at most once every
30 minutes, so a dropped connection that comes back doesn't post again.

---

## The Hall

The Hall (rename it under Settings → The Hall) is the station's little
pixel room, opened with 🕺 on the listener page. Listeners pick a look, walk
around and dance while the station plays, and what they say comes out of
their character's mouth. Their messages are your station chat, so you see
them in the studio and can hide them.

On air, the host's desk with its microphone sits on the stage, and your
words come from it. With the countdown on, smoke covers the stage and the
desk appears just as you go live. When you type in chat while you're not
live, your name tag pops up in a corner instead.

The **Hall panel** on the studio's front page (the **Hall** tab on a phone)
is for during a show:

- **Who's in it**, with **Kick** (out for 5 minutes) and **Ban**. These go by
  connection, so changing their name doesn't get them back in.
- **🏐 Dodgeball:** everyone in the room is asked to play, split into Red and
  Blue. Best of three.
- **🏁 Super Nice Kart:** *Open a race for the room* (laps, and which track to
  start on). Up to 8 race, one race after another, until the racers leave.
- **📺 The video channel on the stage**, and **📥 video requests** (see
  [the video channel](#the-video-channel)).
- **🎥 The 2.5D camera:** *Everyone look at the stage* and *Station ID* move
  the view of everyone watching in 2.5D for a few seconds.
- **Stage effects:** how wild (auto, off, chill, party, rave), which effects,
  and whether listeners may set off 🔥 and 🎊. It always calms down to a glow
  while someone talks on air.

Listeners also play among themselves: board games (tic-tac-toe, checkers,
Chinese checkers), duels, air hockey, hot potato and their own kart races,
all from 🎮 Games.

Settings → The Hall holds the rest: open or closed, how many at once (40),
what the stage screen shows, your name tag, the countdown before going live,
and a **room delay** so the room shows you going live when listeners hear it.
The Hall steps aside by itself if the station gets busy, so it can't slow the
show down.

---

## The video channel

If you also stream video on YouTube, Settings → **Video stream (YouTube)**
watches your channel once a minute. While a stream is live, the listener page
shows a pulsing **📺 Stream** button. You can limit it to streams whose title
contains a word, or set a link by hand.

In the Hall, the stage screen can show the video channel (with its sound
off; everyone keeps hearing the radio).

**📥 Video requests** (Hall panel): listeners ask for YouTube videos, which
play on the stage screen for everyone at the same moment. You set how long a
video may be and how many each person may have waiting. Off air they play in
turn; on air they wait for you to *Play now* or *Remove*. *Put it on* plays
your own link straight away. The radio never carries them. On air, while one
plays, the studio puts soft waiting music on the radio (you can switch that
off).

On a server, YouTube often refuses a datacenter's lookups. Set a YouTube Data
API key in the station's environment (`YOUTUBE_API_KEY`) and lookups go
through YouTube's official API instead. The key never leaves the station.

---

## Off air

Between shows, the music comes from one of two places (Settings → Broadcast
server → **Between shows**):

- **The station itself** (the default with Icecast, so a stream on your own
  server): it plays the MP3 files in your music folders, in random order,
  and the listener page shows each song as it starts. Going live takes over
  without a gap, and the music picks up again when the show ends. Only MP3
  files play for now; other files in the folders are skipped.
- **Your hosting panel's AutoDJ** (the default with Shoutcast).

When the station plays its own music and has nothing to play, or its
computer is off, the listener page says ***Your station* is currently
offline** and the studio says why.

With a hosting panel, your stream plays whatever its AutoDJ
plays (if it has one). Link your hosting panel under Settings → Broadcast
server → *AutoDJ song & listener count*, and the listener page shows what the
AutoDJ is playing, with cover art and the last five songs. Requests go to the
AutoDJ's own request line, and the chat switches to your Chattable room, if
you have one. The moment someone goes live, it all switches to the studio,
and back again when the show ends.

With the panel's login saved there too:

- **Listeners vote to skip:** when more than half of the people listening
  vote, the station presses the panel's **Next Track**. Skipped songs are
  listed, so you can take the bad ones out of the playlist.
- **Skip dead air:** if the AutoDJ is totally silent for more than 11
  seconds (a broken file, a long blank ending), the station presses **Next
  Track**, then waits 30 seconds before it would again.

These work with panels that publish an API the way yesstreaming's does; when
the station plays its own music, they're off for now.

---

## Recordings and the show log

Every show is recorded from the moment you go live until you end it, as an
MP3 exactly as it went out. Settings → Recordings lists them. Next to each:

- `.labels.txt`: your ✂ clip markers and the songs. In Audacity, *File →
  Import → Labels* puts them on the timeline, ready to cut.
- `.songs.json` and `.songs.txt`: every song, request, voicemail and Tracks
  play, timed to the recording to the second. The text file is ready to paste
  as YouTube chapters (`0:19:21 Song — Artist`).

**The show log** (`data/logs/`, one plain-text file a day) notes everything:
going live and ending, the stream dropping and coming back, every call,
devices lost and back, dead air, voicemail and errors. The chat is kept
beside it. Logs older than 60 days are deleted.

---

## Putting it on your site

Settings → **Sharing & tunnel** gives you ready-to-paste code:

```html
<iframe src="https://YOUR-ADDRESS/embed" style="width:100%;max-width:440px;height:600px;border:0;border-radius:12px" allow="microphone; autoplay"></iframe>
```

- `?compact=1`: just the light, the title and play (96 px tall).
- `?theme=light` or `?theme=dark`: force a theme (by default it follows the
  device).
- `?look=amber`: one of the six looks (`classic teletext msdos win95 amber
  comic`); without it, the station's own.

The **live light** is one colour while someone is live and another for the
AutoDJ, both set under Settings → Station. For your own code,
`GET /api/status` returns the same thing as JSON, from any site.

**Links** (Settings → Links) edits the groups of links listeners see on the
listener page. Only `https://`, `http://` and `mailto:` links are accepted.

**A listener page that works with the station off.** The embed comes from
the station, so it disappears while the station is off. Settings → Sharing →
**Download listen.html** gives the same page as one file to put on your own
site. Off air it talks to your hosting panel and Chattable directly, and it
joins the studio by itself whenever you go live.

**Keep a Neocities site up to date.** Paste your
[Neocities](https://neocities.org) site's API key (Settings → Sharing) and
the station keeps a `selfcast/` folder on the site current: where the station
is right now, the listener tools, and a ready-to-link listener page. It
uploads on every start, whenever the address changes or you change the
station's settings, and when the station stops. The key stays in the
station's settings.

The listener page itself is plain old JavaScript with no framework, so it
runs on the oldest phone that has a browser. Listeners can add it to their
home screen.

---

## Other DJs

Settings → **DJs who can go live remotely**: add a username, a display name,
a password and a colour. They open `<your address>/console` on any device
and log in. They can run a show, but can't see or change the station's
settings or passwords.

A **tunnel** gives a station without a domain a public `https://` address
(Settings → Sharing & tunnel). *Quick* needs no account but the address
changes every start. *Permanent* uses a free Cloudflare account for a fixed
address.
