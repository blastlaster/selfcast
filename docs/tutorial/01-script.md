# Tutorial 1 — "Your own radio station, from nothing to on air"

The first SelfCast Studio video. One person, a fresh server and a stream
they already have, from nothing to their first live show. It follows
[the setup guide](../setup-guide.md) step for step, so the guide is the
video's written companion.

- **Length:** 12–15 minutes after editing. The server install (5–15 min) is
  sped up or cut.
- **Route shown:** a DigitalOcean server, the free `….sslip.io` address, and
  an **existing Shoutcast stream** (a yesstreaming station). This is the
  route most people with a station already have. Icecast on the server
  gets a short mention, and a video of its own later.
- **Recorded on:** Windows, because most viewers will be on it. Mac and Linux
  differences are captions, not footage.
- **Voice:** first person, plain, no hype. Say what's on screen and why, once.

Each scene lists **On screen**, **Say** (the gist; the narrator puts it in
their own words) and **Notes** for whoever edits it.

---

## 0. Cold open (0:00–0:20)

**On screen:** the finished listener page on a phone, playing, with the live
light on. Then the studio on the computer, the narrator talking into the mic.

**Say:** "This is my radio station. My name, my look, my music, on my own
server: no monthly platform, no ads. It took about fifteen minutes to set up,
and I'll show you every step."

**Notes:** shoot this last, once the station is really live. Use the look the
narrator picks in scene 7.

## 1. What you'll need (0:20–1:00)

**On screen:** a simple list, as a title card or the guide's "What you'll
need" section.

**Say:**
- A small server, about $6–12 a month. (Or your own computer, but then the
  station is off when the computer is.)
- Node.js 22 on your computer.
- A stream if you already have one (Shoutcast or Icecast). If you don't, the
  setup can make one for you.
- Headphones and a microphone for going live.

**Notes:** link the guide in the description. Mention the "on this computer"
route in one sentence only.

## 2. A server (1:00–2:30)

**On screen:** DigitalOcean → Create → Droplet. Ubuntu 24.04, the basic
$6–12 size, a region near the listeners, **SSH key** as the login method.

**Say:** "Any host works, as long as it gives you Ubuntu 22.04 or newer and
lets you log in as root with an SSH key."

**Notes:**
- Don't film billing, the account e-mail or the project list. Start the
  recording on the "Create Droplet" page.
- If the narrator has no SSH key yet, cut to scene 3 and come back here.

## 3. An SSH key (2:30–4:00)

**On screen:** PowerShell.
```
ssh-keygen -t ed25519
```
Enter through the questions and choose a passphrase. Then
`Get-Content ~/.ssh/id_ed25519.pub`, copy the line, and paste it into the
host's "New SSH key" box.

**Say:** "A key is a safer password that lives on your computer. The `.pub`
half is the one you give out; the other half never leaves your computer."

**Notes:**
- **Only ever show the `.pub` file.** Never `id_ed25519` without `.pub`.
- Passphrase on Windows: show the two lines from the guide that turn on the
  SSH agent (`Get-Service ssh-agent | Set-Service -StartupType Automatic`,
  `Start-Service ssh-agent`, then `ssh-add`). This was the one real snag in
  our own test, so it earns 20 seconds.
- Check it: `ssh root@<ip>`, then `exit`. Say "if it lets you in without a
  password, you're ready."

## 4. A web address (4:00–4:45)

**On screen:** the droplet's IP, then the address it becomes:
`203.0.113.7` → `203-0-113-7.sslip.io`.

**Say:** "If you have a domain, point an A record at the server. If you
don't, there's a free address built from the server's IP: change the dots to
dashes and add `.sslip.io`. It even gets real HTTPS."

**Notes:** a caption with the A-record line for people who own a domain.

## 5. The setup (4:45–8:30)

**On screen:** PowerShell, font at 20 pt or larger.
```
npx selfcast setup
```

Go through the four questions at an even pace.

1. **Where:** *On a server I can reach with SSH* → `root@<ip>` → ✓ Reached.
2. **Web address:** *My own domain* → the sslip.io address → ✓ points at.
3. **Stream:** *I already have one* → *Shoutcast 2*. Then the host, port,
   stream ID and DJ name from the yesstreaming panel. The source password is
   typed, and nothing shows. Then the listen address (`https://…`).
4. **Login:** `admin`, and a password of 10 characters or more, typed twice
   (nothing shows).

The summary appears, then "Set it up now?" → Enter.

**Say:**
- At the stream question: "Your host's panel has these under DJ, source or
  encoder settings. It's the **source** password, the one for broadcasting,
  not your panel login."
- At the listen address: "This is what listeners' players open. It needs to
  start with https."
- While it installs: "Now it sets up the server: updates, the station, HTTPS,
  a relay for call-ins and a firewall. It takes a few minutes, so we'll skip
  ahead."

**Notes:**
- **Never film the panel page that shows the source password in plain text.**
  Read it off camera, or blur it in the edit (see the tester's brief).
- Speed up the install to about 15 seconds. Hold on the final "On air" lines
  (listener page, studio address) for a full beat.
- The browser opens the studio by itself at the end. Cut to it.

## 6. The studio login (8:30–9:00)

**On screen:** the browser asks for a username and password at
`https://<address>:8443`. Type `admin` and the password.

**Say:** "The studio is the part only you can open. That's the login you just
made."

## 7. The welcome page (9:00–11:30)

**On screen:** the seven screens, one by one.

1. **Station:** name, your on-air name, tagline, two colours.
2. **Look:** the six looks. Click **Preview** on two of them, then pick one.
3. **Site:** *The station's own page* (the default).
4. **Chat:** skip, or show the Chattable box in one line.
5. **Video:** skip.
6. **Music:** upload two or three songs from the computer.
7. **Network:** *Private* (the default). One sentence on what *Public* will
   mean.

Then **Finish**.

**Say:** "Every screen can be skipped and changed later in Settings. Here's
what matters on day one: your name, your look, a little music."

**Notes:** prepare 2–3 songs the narrator owns or that are free to use. No
commercial tracks: the video goes on YouTube.

## 8. Going live (11:30–13:30)

**On screen:**
- Headphones on. Settings → Broadcast server shows the Shoutcast details;
  press **Save & test connection**, and ✓ appears.
- **Go live**: the countdown, then the ON AIR light.
- Cut to the phone: the listener page at the sslip.io address, playing, with
  the live light on.
- Say a line into the mic and hear it on the phone a few seconds later.
- **End show.**

**Say:**
- "Always headphones: speakers would feed the stream back into your mic."
- "There's a delay of a few seconds between you and your listeners. That's
  normal for radio streams."

**Notes:** the test connection and going live both interrupt the yesstreaming
station's AutoDJ for the length of the show. That's expected; see the brief.

## 9. Wrap-up (13:30–14:30)

**On screen:** Settings, scrolling past its sections. Then the guide's page.

**Say:**
- "Everything you saw is in Settings: the look, the stream, the music."
- "To update, run the same setup again. It keeps your station as it is."
- "The written guide is linked below, with fixes for the common problems."
- "SelfCast Studio is free and open source."

**End card:** the guide's link, and "Next: call-ins, the Hall, and making the
stream yourself with Icecast."

---

## Before the final take

- [ ] `npx selfcast setup` works for anyone: the package is published.
  Until then, the tester's run uses the package file (see the brief), and
  scene 5's command is re-recorded or edited.
- [ ] Every snag from the tester's first run is fixed in the code or the
  guide.
- [ ] The server is new, and is destroyed after recording.
- [ ] The yesstreaming station's source password is changed after recording
  if it ever appeared on screen.
