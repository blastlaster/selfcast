# SelfCast Studio — brief for the tutorial tester

Thanks for helping. You'll set up a radio station from scratch with SelfCast
Studio, and we'll record it. Your run becomes the first tutorial video, and
everything you trip over gets fixed before anyone else meets it.

There are **two sessions**:

1. **The cold run.** You follow only the written guide, alone, with the
   screen recording and you thinking aloud. Nobody helps unless you're stuck
   for more than 10 minutes. This shows us where the guide and the setup
   confuse people. **Don't read ahead or practise first: your first try is
   the useful one.**
2. **The take.** After we've fixed what you found, you do it again on a new
   server, following the video script (`01-script.md`). This one gets
   edited into the video.

Each session takes about an hour.

## What you need

- **A Windows computer** with:
  - [Node.js 22 or newer](https://nodejs.org) (the LTS installer is fine);
  - [OBS Studio](https://obsproject.com) for recording.
- **Headphones** (not speakers) and a microphone. A headset is fine.
- **A phone** to open the listener page on.
- **A server account** (DigitalOcean is what the guide shows). The server
  costs about $6–12 a month and is destroyed after each session, so a session
  costs a few cents. Whose account it's on is agreed with you beforehand.
- **The stream details** for the test station, given to you directly (never
  through a group chat or e-mail thread):
  - the type (Shoutcast 2, or Icecast);
  - the host and port;
  - the stream ID or mount;
  - the DJ name, if there is one;
  - the **source password**;
  - the listen address.
- **2–3 songs** you're allowed to put in a YouTube video (your own, or
  free-to-use music).
- Nothing to download in advance. The setup comes straight from GitHub with
  one line in PowerShell, as the guide shows:
  ```
  npx https://github.com/blastlaster/selfcast/archive/refs/tags/v0.1.0.tar.gz setup
  ```
  New versions show up later in the studio under **Settings → Updates**, with
  an **Update** button. You don't need to set up again.

## Recording settings (OBS)

- Canvas and output at **1920×1080, 30 fps**. Record to **MKV**, then use
  File → Remux Recordings to make an MP4.
- Two audio tracks if you can: your mic on one, the desktop sound on the
  other.
- Make text big: PowerShell font 20 pt or larger, browser zoom 125%.
- Close everything else. Turn off notifications (Windows Focus Assist). Use a
  **fresh browser profile** with no bookmarks, no other tabs and no saved
  logins showing.

## What must never be on camera

- **Your SSH private key**: the file `id_ed25519` without `.pub`. Only the
  `.pub` file is safe to show.
- **The stream's source password.** The setup hides it while you type, but
  the hosting panel often shows it in plain text. Read it there with the
  recording paused, or just say "paused here".
- **Passwords anywhere** in plain text: the server's root password e-mail,
  saved-password pop-ups, a notes file.
- **Account pages:** the hosting company's billing pages, your e-mail inbox,
  account names.

If something slips onto the recording, just say so afterwards. We'll blur it,
and the password gets changed.

The server's IP address and the station's address may show: the server is
destroyed afterwards.

## About the test station

It's a real yesstreaming station with its own AutoDJ. When you test the
connection or go live, **your microphone replaces the AutoDJ** for anyone
listening, until you end the show. Then the AutoDJ comes back by itself.
That's expected, and fine for a few minutes. Keep what you say on air
friendly.

## During the cold run

- Think aloud: "I'm looking for…", "I expected…", "this word confuses me".
- When something goes wrong, don't fix it quietly. Say what you see, try what
  the guide says, and keep going.
- Write the clock time of anything odd in a note. Rough is fine.

## When you're done

1. End the show and close the studio.
2. **Destroy the server** in the hosting panel. Check that it's gone from the
   list.
3. Send:
   - the recording;
   - your notes (times and what happened);
   - one sentence on the worst moment and one on the best.

   Share the recording by a file link. Don't attach a large video to an
   e-mail.
4. If the source password ever showed on screen, say so, so it can be
   changed.
