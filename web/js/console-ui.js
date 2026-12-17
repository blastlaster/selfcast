/* =============================================================
   CONSOLE UI — the DJ's board.
   The same code runs in the studio on the host PC and on a
   remote DJ's phone. It never touches audio: it renders the
   state the engine pushes and sends commands back. That is why
   the two can never disagree about what is happening.

   Built for talking while you use it: big targets, no hover-
   only controls, every action says it worked, and the dangerous
   button (GO LIVE) takes two taps so a pocket cannot start a
   broadcast.
   ============================================================= */
(function () {
    'use strict';

    const LT = window.LT;
    const { $, $$, esc, fmtTime } = LT;
    const PAD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '='];
    const PADS = 12;

    const UI = LT.Console = {};
    let S = null;              // last control state
    /** What the station calls its room and its video channel (Settings: the Hall, Video stream). */
    const station = () => (S && S.config && S.config.station) || {};
    LT.hallName = () => String(station().hallName || '').trim() || 'The Hall';
    LT.tvName = () => String(station().tvName || '').trim() || `${station().name || 'Station'} TV`;
    let opts = null;
    let recBase = { at: 0, sec: 0 };
    let liveArm = 0;
    let introEnd = 0;                  // when the go-live countdown reaches zero (this PC's clock)

    const cmd = (c, a) => opts.send({ t: 'cmd', c, a: a || {} });

    /* State arrives many times a second. Rebuilding a list that has not
       changed would swap its buttons out from under the pointer, and a
       click whose press and release land on different elements is lost
       (that made On air, Remove and the pads ignore clicks). So a list is
       only rebuilt when what it shows has actually changed. */
    function paint(el, html) {
        if (!el || el._painted === html) return false;
        el._painted = html;
        el.innerHTML = html;
        return true;
    }

    /* =========================================================
       SKELETON
       ========================================================= */
    UI.init = function (o) {
        opts = o;
        const studio = o.role === 'studio';
        document.body.classList.toggle('is-studio', studio);
        $('#app').innerHTML = `
<header class="bar">
  <div class="brand">
    <span class="lamp" id="lamp" aria-hidden="true"></span>
    <div class="brand-text">
      <div class="st-name"><span id="stName">Station</span> <span class="count-pill" id="listenCount" title="Listening now"></span></div>
      <div class="st-sub" id="stSub">Connecting…</div>
    </div>
  </div>
  <div class="bar-actions">
    <input id="showName" class="show-name" placeholder="Show title (optional)" maxlength="80" autocomplete="off">
    <button id="goLive" class="btn btn-live">Go live</button>
    <button id="handoffBtn" class="btn" hidden title="End the show and send your listeners to another live station in the network">↪ Hand off</button>
    <button id="recBtn" class="btn btn-rec" title="Record the show"><span class="rec-dot"></span><span id="recLabel">Rec</span></button>
    <button id="clipBtn" class="btn" title="Drop a clip marker in the recording (K)">✂ Clip</button>
    <button id="pingBtn" class="btn" title="Send a live alert to everyone who asked for one">📣 Ping</button>
    ${studio ? '<button id="blastBtn" class="btn" title="Send one message to all your social accounts">📢 Blast</button>' : ''}
    <button id="micBtn" class="btn btn-mic" title="Mute every host mic (M)">Mic on</button>
    ${studio ? '' : '<button id="myMicBtn" class="btn">Join with my mic</button>'}
    ${studio ? '<button id="tracksBtn" class="btn" title="Tracks: record and edit takes, mastering, export">🎚 Tracks</button>' : ''}
    <button id="layoutBtn" class="btn btn-icon" title="Layout: which panels show, and where" aria-label="Layout">▦</button>
    ${studio ? '<button id="settingsBtn" class="btn btn-icon" title="Settings" aria-label="Settings">⚙</button>' : '<button id="logoutBtn" class="btn btn-sm" title="Log out">Log out</button>'}
  </div>
</header>
<div class="alarm" id="alarm" role="alert" hidden></div>
<div class="notice" id="notice" hidden></div>

<main class="panels">
 <div class="col" data-col="1">
  <section class="panel" data-panel="mix">
    <div class="ph"><h2 data-fold="mix" title="Click to fold or unfold">Mixer</h2><button type="button" class="btn btn-icon btn-sm ph-opt" data-opts="mix" title="Options" aria-label="Mixer options" aria-expanded="false">⚙</button></div>
    <div id="strips" class="strips"></div>
    <div class="row wrap mix-foot">
      <label class="chk"><input type="checkbox" id="duckOn"> Duck music under voices</label>
      <label class="inline">depth <input type="range" id="duckLevel" min="0.05" max="0.8" step="0.05"></label>
    </div>
    ${studio ? `<div class="row wrap mix-foot">
      <label class="chk"><input type="checkbox" id="monOn"> <b>Monitor</b></label>
      <label class="inline">level <input type="range" id="monGain" min="0" max="1.5" step="0.05"></label>
    </div>
    <p class="warn" id="progErr" hidden></p>
    <p class="warn" id="echoResult" hidden></p>` : ''}
    <div class="opts" data-opts-for="mix" hidden>
      <label class="chk"><input type="checkbox" id="resumeCalls"> Bring music back when a call ends</label>
    ${studio ? `<div class="monitor-box">
      <div class="row wrap">
        <label class="chk" title="Plays the station's stream on the monitor while you are not live — never on air"><input type="checkbox" id="autodjMon"> Hear AutoDJ when off air</label>
        <label class="chk" title="A ring when someone calls in, a chime when a voicemail arrives — in the monitor only, never on air"><input type="checkbox" id="alertsOn"> Ring for calls &amp; voicemail</label>
        <label class="chk" title="Adds only the echo and reverb of your own mic to the monitor — you already hear your dry voice through your interface, so it is not doubled. Telephone and robot change the whole voice; press 🎧 on the mic to hear those."><input type="checkbox" id="hearFx"> Hear my voice effects</label>
      </div>
      <div class="row wrap">
        <label class="inline grow">Plays on <select id="monSink"></select></label>
        <button class="btn btn-sm" id="echoBtn" title="Plays three quiet beeps on the monitor and listens for them on your inputs">Check for echo</button>
      </div>
      <div class="row wrap">
        <label class="inline grow" title="The finished show — mics, callers, music, pads, effects — on an output of its own. Pick a virtual cable (VB-Audio Matrix) and use it as OBS's audio for video shows.">Program out (for OBS) <select id="progSink"></select></label>
      </div>
      <p class="hint" id="monHint">The monitor plays music, pads and callers. Your own inputs are left out so you never hear yourself twice — press 🎧 on one to hear it while testing. If your mic goes through the same device you monitor on (a looper or mixer that sends the computer's sound back in), pick other headphones here.</p>
    </div>` : ''}
    ${studio ? `<details class="add-input"><summary>+ Add an input (second mic, DAW, synth, mixer)</summary>
      <div class="row wrap">
        <select id="devSel"></select>
        <select id="devKind"><option value="mic">Voice mic</option><option value="mic-clean">Voice — clean (looper, mixer, interface)</option><option value="line">Line / instrument (clean, stereo)</option></select>
        <button id="devAdd" class="btn">Add</button>
      </div>
      <p class="hint">Line inputs switch off echo cancelling and noise suppression so music is not mangled, and are never ducked. <b>Voice — clean</b> is your voice the same way (nothing added by the browser), but still counts as you talking: it ducks the music and lights the microphone in the Hall. Use it for a looper or mixer like the RC-505, which does its own processing — the 🧼 button on a voice strip switches it there too.</p>
    </details>` : ''}
    </div>
  </section>
 </div>

 <div class="col" data-col="2">
  <section class="panel" data-panel="music">
    <div class="ph"><h2 data-fold="music" title="Click to fold or unfold">Music</h2><button type="button" class="btn btn-icon btn-sm ph-opt" data-opts="music" title="Options" aria-label="Music options" aria-expanded="false">⚙</button></div>
    <div class="deck">
      <img class="deck-art" id="deckArt" alt="" hidden>
      <div class="deck-now">
        <div class="deck-title" id="deckTitle">Nothing playing</div>
        <div class="deck-artist" id="deckArtist"></div>
        <div class="progress" title="Click to jump"><i id="deckFill"></i></div>
        <div class="deck-times"><span id="deckPos">0:00</span><span id="deckDur">0:00</span></div>
      </div>
      <div class="row wrap">
        <button class="btn" id="deckRestart" title="Restart this track">⏮</button>
        <button class="btn btn-big" id="deckPlay" title="Play / pause">▶</button>
        <button class="btn" id="deckNext" title="Next in queue">⏭</button>
        <button class="btn" id="deckFade" title="Fade out over 3 seconds">Fade</button>
        <button class="btn" id="deckStop" title="Stop">■</button>
        <button class="btn btn-sm" id="deckPauseAfter" title="Stop when this track ends; the next one waits">Pause after this track</button>
      </div>
      <div class="opts" data-opts-for="music" hidden>
      <div class="row wrap autofill">
        <label class="inline">When the queue runs out
          <select id="afMode">
            <option value="off">stop</option>
            <option value="playlist">keep going from a playlist</option>
            <option value="library">keep going — random from the library</option>
          </select>
        </label>
        <select id="afList" hidden></select>
        <label class="chk" id="afShuffleWrap" hidden><input type="checkbox" id="afShuffle"> shuffle</label>
      </div>
      <div class="row wrap"><label class="chk" title="While you are live, 30 seconds of silence starts the music by itself. You always get an alarm in the monitor at 8 seconds."><input type="checkbox" id="deadAirOn"> If dead air lasts 30 s, start the music</label></div>
      </div>
    </div>
    <div class="tabs-inline" role="tablist">
      <button class="on" data-mtab="queue">Queue <span id="qCount"></span></button>
      <button data-mtab="lib">Library</button>
      <button data-mtab="lists">Playlists</button>
      <button data-mtab="played">Just played</button>
    </div>
    <div data-mview="queue">
      <ol id="queueList" class="list"></ol>
      <div class="row"><button class="btn btn-sm" id="queueShuffle" title="Play the queue in a random order — no song plays twice until every one has played. Requests stay at the front.">🔀 Shuffle</button><button class="btn btn-sm" id="queueClear">Clear queue</button><span class="hint" id="shuffleHint"></span></div>
    </div>
    <div data-mview="lib" hidden>
      <input id="libSearch" type="search" placeholder="Search your music…" autocomplete="off">
      <div class="hint" id="libInfo"></div>
      <div class="row wrap" id="libAll" hidden>
        <button class="btn btn-sm" id="libQueueAll">+ Queue all</button>
        <button class="btn btn-sm" id="libPlAll">+ Playlist all…</button>
      </div>
      <ul id="libList" class="list"></ul>
    </div>
    <div data-mview="played" hidden>
      <ol id="playedList" class="list"></ol>
      <div id="autodjPlayed" hidden>
        <h3 class="group">AutoDJ <span class="hint">from the hosting panel</span></h3>
        <ol id="autodjList" class="list"></ol>
      </div>
    </div>
    <div data-mview="lists" hidden>
      <div class="row"><button class="btn btn-sm" id="plNew">+ New playlist</button></div>
      <ul id="plList" class="list"></ul>
      <div id="plEdit" class="pl-edit" hidden></div>
    </div>
  </section>

 </div>

 <div class="col" data-col="3">
  <section class="panel" data-panel="calls">
    <div class="ph"><h2 data-fold="calls" title="Click to fold or unfold">Calls</h2><button type="button" class="btn btn-icon btn-sm ph-opt" data-opts="calls" title="Options" aria-label="Calls options" aria-expanded="false">⚙</button></div>
    <div class="row wrap">
      <button id="linesBtn" class="btn">Open the lines</button>
      <button id="passBtn" class="btn">Guest pass</button>
      <button id="privBtn" class="btn" hidden title="Hold to talk to the screened caller off air">Hold: talk off air</button>
    </div>
    ${studio ? '<div class="opts" data-opts-for="calls" hidden><label class="chk"><input type="checkbox" id="recCalls"> Record every call on its own (saved to recordings/calls)</label></div>' : ''}
    <p class="hint" id="linesHint"></p>
    <div id="people" class="people"></div>
    <h3 class="group vm-head">Voicemail <span class="hint" id="vmCount"></span></h3>
    <ul id="vmList" class="list vm-list"><li class="empty">No voicemail yet.</li></ul>
  </section>

  <section class="panel" data-panel="chat">
    <div class="ph"><h2 data-fold="chat" title="Click to fold or unfold">Chat <span class="hint" id="chatCount"></span></h2><button type="button" class="btn btn-icon btn-sm ph-opt" data-opts="chat" title="Options" aria-label="Chat options" aria-expanded="false">⚙</button></div>
    <div class="opts" data-opts-for="chat" hidden>
    <div class="row wrap chat-mod">
      <label class="inline">Slow mode <select id="slowSel">
        <option value="0">off</option><option value="5">5s</option><option value="15">15s</option><option value="30">30s</option><option value="60">60s</option>
      </select></label>
    </div>
    <div class="row wrap chat-share">
      <span class="hint">Chat from before the update (read back from the day files) shows only here. Hide anything you don't want, then:</span>
      <button type="button" class="btn btn-sm" data-share="2" title="Yesterday's and today's chat, for everyone who opens a listener page">Show yesterday and today to listeners</button>
      <button type="button" class="btn btn-sm" data-share="all" title="All of it">Show all of it</button>
    </div>
    <details class="banner-box" id="bannerBox">
      <summary>📟 LED banner <span class="hint" id="bannerState"></span></summary>
      <div class="led-preview" id="bannerPreview" title="Preview — this is how it looks on the listener pages"></div>
      <form id="bannerForm" class="banner-form">
        <textarea id="bannerText" rows="3" maxlength="1500" placeholder="One message per line — they scroll one after another.&#10;New albume out now!&#10;Call in with the 📞 button" aria-label="Banner messages, one per line"></textarea>
        <div class="row wrap">
          <label class="inline">Colour <select id="bannerColor"></select></label>
          <label class="inline">Speed <select id="bannerSpeed"></select></label>
          <label class="inline">Font <select id="bannerFont"></select></label>
          <label class="inline">Effect <select id="bannerEffect"></select></label>
          <label class="chk"><input type="checkbox" id="bannerCaps"> ALL CAPS</label>
          <label class="chk"><input type="checkbox" id="bannerOn"> Show it</label>
        </div>
        <p class="hint">Shortcuts: <code>%current</code> (artist — title), <code>%artist</code>, <code>%title</code>, <code>%dj</code>, <code>%show</code>, <code>%listeners</code>, <code>%station</code>, <code>%time</code>, <code>%pin1</code>…<code>%pin5</code>. They update by themselves. Split a line into parts with <code> - </code> or <code> | </code>: a part whose shortcut has nothing to show (no pin 2, no show name) is left out and the rest still shows.</p>
        <div class="row"><button class="btn btn-primary btn-sm">Update banner</button><span class="hint" id="bannerBy"></span></div>
      </form>
    </details>
    <details class="banner-box" id="eventsBox">
      <summary>📰 Current Events <span class="hint" id="eventsState"></span></summary>
      <p class="hint">Links to projects and threads, in the 📰 window on the listener pages. Each opens in a new tab.</p>
      <form id="eventsForm">
        <ol id="eventsList" class="events-list"></ol>
        <div class="row wrap"><button type="button" class="btn btn-sm" id="eventsAdd">＋ Add a link</button>
          <button class="btn btn-primary btn-sm">Update Current Events</button><span class="hint" id="eventsBy"></span></div>
      </form>
    </details>
    <details class="banner-box" id="emoteBox">
      <summary>😀 Emotes <span class="hint" id="emoteCount"></span></summary>
      <p class="hint">Picture emoji for the station chat: type <code>:name:</code> and it shows as the picture — on the listener page, in the Hall and here. Typing <code>:</code> and a few letters suggests them.</p>
      <div id="emoteList" class="emote-list"></div>
      <form id="emoteAdd" class="emote-add">
        <input id="emoteName" maxlength="30" placeholder="name, e.g. nicedance" aria-label="Emote name" autocomplete="off" required>
        <input id="emoteUrl" placeholder="picture link (https://…)" aria-label="Picture link" autocomplete="off">
        <label class="btn btn-sm emote-file" title="Pick a picture from this computer">📁 File<input type="file" id="emoteFile" accept="image/png,image/gif,image/jpeg,image/webp" hidden></label>
        <button class="btn btn-primary btn-sm">Add</button>
      </form>
      <p class="hint">PNG, GIF, JPG or WebP, up to 2 MB. Or drop a picture on this box. Adding a name that exists replaces its picture.</p>
    </details>
    </div>
    <div class="pins-box">
      <div id="pinned" class="pins"></div>
      <div class="row"><button class="btn btn-sm" id="pinNew" title="Write a note to keep at the top of the chat">📌 New pin</button><span class="hint" id="pinHint"></span></div>
      <form id="pinEditor" class="pin-editor" hidden>
        <div class="row wrap pin-tools" role="toolbar" aria-label="Formatting">
          <button type="button" class="btn btn-sm" data-wrap="**" title="Bold"><b>B</b></button>
          <button type="button" class="btn btn-sm" data-wrap="*" title="Italic"><i>I</i></button>
          <button type="button" class="btn btn-sm" data-wrap="__" title="Underline"><u>U</u></button>
          <button type="button" class="btn btn-sm" data-wrap="~~" title="Strikethrough"><s>S</s></button>
          <button type="button" class="btn btn-sm" data-link title="Link">🔗 Link</button>
          <input id="pinName" maxlength="32" placeholder="Name shown (blank: yours)" aria-label="Name shown on the pin">
        </div>
        <textarea id="pinText" maxlength="600" rows="3" placeholder="Welcome in! Request songs with the ♫ button. **Bold**, *italic*, links…" aria-label="Pin text"></textarea>
        <div class="pin-preview" id="pinPreview" aria-live="polite"></div>
        <div class="row"><button class="btn btn-primary btn-sm" id="pinSave">Pin it</button><button type="button" class="btn btn-sm" id="pinCancel">Cancel</button><span class="hint" id="pinLeft"></span></div>
      </form>
    </div>
    <div id="offAirChat" class="off-air-chat" hidden>
      <p class="hint">Listeners chat right here whenever SelfCast Studio is running, live or not. <b>Chattable</b> takes over only while the station is off. <button class="btn btn-sm" id="offAirToggle">Show it</button></p>
      <div id="offAirFrame"></div>
    </div>
    <ol id="chatLog" class="chat-log" aria-live="polite"></ol>
    <form id="chatForm" class="chat-form">
      <input id="chatText" maxlength="400" placeholder="Say something to everyone…" autocomplete="off">
      <button type="button" class="btn" id="chatEmoji" title="Emoji and the station’s emotes" aria-label="Emoji">🙂</button>
      <button class="btn">Send</button>
    </form>
  </section>
 </div>

  <section class="panel" data-panel="pads">
    <div class="ph"><h2 data-fold="pads" title="Click to fold or unfold">Soundboard</h2></div>
    <div class="row wrap">
      <select id="bankSel"></select>
      <button class="btn btn-sm" id="padEdit">Edit</button>
      <button class="btn btn-sm" id="padStop">Stop all (Esc)</button>
    </div>
    <div id="pads" class="pads"></div>
  </section>
  <section class="panel" data-panel="hall">
    <div class="ph"><h2 data-fold="hall" title="Click to fold or unfold">${esc(LT.hallName())} <span class="hint" id="hallCount"></span></h2></div>
    <div id="hallPanel"></div>
    <div id="hallPeople"></div>
  </section>
  ${studio ? '<section class="panel panel-daw" data-panel="daw"></section>' : ''}
</main>

<nav class="tabbar" aria-label="Panels">
  <button data-go="mix">Mixer</button>
  <button data-go="music">Music <b id="reqBadge"></b></button>
  <button data-go="calls">Calls <b id="callBadge"></b></button>
  <button data-go="chat">Chat <b id="chatBadge"></b></button>
  <button data-go="pads">Pads</button>
  <button data-go="hall">Hall</button>
  ${studio ? '<button data-go="daw">Tracks</button>' : ''}
</nav>
<div class="linkdown" id="linkdown" hidden><div class="linkdown-card"><div class="lamp is-trying big"></div><h2 id="linkdownTitle"></h2><p id="linkdownText"></p></div></div>
<dialog id="dlg"><div id="dlgBody"></div></dialog>`;

        bind();
        bindDialog();
        layout();
        showPanel(LT.pref('panel', 'mix'));
    };

    /* =========================================================
       EVENTS
       ========================================================= */
    function bind() {
        $('#showName').value = LT.pref('showName', '');
        $('#showName').addEventListener('change', (e) => LT.setPref('showName', e.target.value));

        $('#goLive').addEventListener('click', () => {
            if (!S) return;
            // Counting down to live: one tap calls it off.
            if (S.intro) { cmd('live.cancel'); liveArm = 0; return; }
            if (S.live.on) {
                if (Date.now() - liveArm < 3000) { cmd('live.stop'); liveArm = 0; }
                else { liveArm = Date.now(); $('#goLive').textContent = 'Tap again to end'; setTimeout(render.bar, 3000); }
                return;
            }
            if (Date.now() - liveArm < 3000) {
                // The engine starts recording with the show and stops it when the show ends.
                cmd('live.start', { show: $('#showName').value });
                liveArm = 0;
            } else {
                liveArm = Date.now();
                $('#goLive').textContent = 'Tap again — go live';
                $('#goLive').classList.add('armed');
                setTimeout(render.bar, 3000);
            }
        });
        $('#recBtn').addEventListener('click', () => cmd(S && S.rec.active ? 'rec.stop' : 'rec.start', { show: $('#showName').value }));
        $('#clipBtn').addEventListener('click', clip);
        $('#pingBtn').addEventListener('click', pingDialog);
        $('#handoffBtn').addEventListener('click', () => LT.Network && LT.Network.handoff());
        if ($('#blastBtn')) $('#blastBtn').addEventListener('click', () => LT.Social && LT.Social.open());
        $('#micBtn').addEventListener('click', () => cmd('mix.muteHost'));
        if ($('#settingsBtn')) $('#settingsBtn').addEventListener('click', () => LT.Settings.open(S));
        bindLayout();
        if ($('#logoutBtn')) $('#logoutBtn').addEventListener('click', () => { LT.setSession(''); location.reload(); });
        if ($('#myMicBtn')) $('#myMicBtn').addEventListener('click', () => opts.onMyMic && opts.onMyMic());

        // Mixer (event delegation; faders send on input, throttled)
        const strips = $('#strips');
        let faderT = 0;
        strips.addEventListener('input', (e) => {
            const el = e.target, ch = el.closest('[data-ch]') && el.closest('[data-ch]').dataset.ch;
            if (!ch) return;
            if (el.dataset.k === 'gain') {
                if (Date.now() - faderT > 40) { faderT = Date.now(); cmd('mix.gain', { ch, v: +el.value }); }
                clearTimeout(el._t); el._t = setTimeout(() => cmd('mix.gain', { ch, v: +el.value }), 60);
            } else if (el.dataset.fx && el.type === 'range') {
                cmd('mix.fx', { ch, fx: { [el.dataset.fx]: +el.value, on: true } });
            } else if (el.dataset.eq && el.type === 'range') {
                cmd('mix.eq', { ch, eq: { [el.dataset.eq]: +el.value } });
                const out = el.parentNode.querySelector('output'); if (out) out.textContent = fmtDb(+el.value);
            }
        });
        strips.addEventListener('change', (e) => {
            const el = e.target, ch = el.closest('[data-ch]') && el.closest('[data-ch]').dataset.ch;
            if (!ch || el.type !== 'checkbox') return;
            if (el.dataset.fx) cmd('mix.fx', { ch, fx: { [el.dataset.fx]: el.checked, ...(el.dataset.fx !== 'on' && el.checked ? { on: true } : {}) } });
            if (el.dataset.eq) cmd('mix.eq', { ch, eq: { [el.dataset.eq]: el.checked } });
        });
        strips.addEventListener('click', (e) => {
            const b = e.target.closest('button'); if (!b) return;
            const ch = b.closest('[data-ch]').dataset.ch;
            const c = S.studio.channels.find(x => x.id === ch);
            const act = b.dataset.act;
            if (act === 'mute') cmd('mix.mute', { ch, m: !(c && c.muted) });
            if (act === 'hear' && c) {
                cmd('mix.hear', { ch, on: !c.hearing });
                if (!c.hearing) LT.toast(`Hearing ${c.name} in the monitor. Switch 🎧 off when you are done testing — it can echo.`, 'warn');
            }
            if (act === 'clean' && c) {
                cmd('input.clean', { ch, on: !c.clean });
                LT.toast(c.clean ? `${c.name}: processed voice again (echo cancelling, noise suppression, auto gain).` : `${c.name}: clean voice — exactly what the device sends, nothing added.`, 'ok');
            }
            if (act === 'fx') togglePanel(b, 'show-fx');
            if (act === 'eq') togglePanel(b, 'show-eq');
            if (act === 'fxon' && c && c.fx) cmd('mix.fx', { ch, fx: { on: c.fx.on === false } });
            if (act === 'eqflat') { cmd('mix.eq', { ch, eq: { low: 0, mid: 0, high: 0 } }); LT.flash(b, 'Flat ✓'); }
            if (act === 'remove' && confirm(`Remove ${c ? c.name : 'input'}?`)) cmd('input.remove', { ch });
            if (act === 'rename' && c) {
                const n = prompt('Name this input', c.name);
                if (n && n.trim()) cmd('input.rename', { ch, name: n.trim() });
            }
        });
        $('#duckOn').addEventListener('change', (e) => cmd('mix.duck', { on: e.target.checked }));
        $('#duckLevel').addEventListener('change', (e) => cmd('mix.duck', { level: +e.target.value }));
        $('#resumeCalls').addEventListener('change', (e) => cmd('mix.resumeAfterCalls', { on: e.target.checked }));
        if ($('#monOn')) {
            $('#monOn').addEventListener('change', (e) => cmd('mix.monitor', { on: e.target.checked }));
            $('#autodjMon').addEventListener('change', (e) => {
                cmd('mix.autodjMonitor', { on: e.target.checked });
                if (e.target.checked && !(S && S.config.station.listenUrl)) LT.toast('Set the Listen URL in Settings → Station first.', 'warn');
            });
            $('#alertsOn').addEventListener('change', (e) => cmd('mix.alerts', { on: e.target.checked }));
            $('#hearFx').addEventListener('change', (e) => cmd('mix.hearFx', { on: e.target.checked }));
            $('#recCalls').addEventListener('change', (e) => {
                cmd('mix.recordCalls', { on: e.target.checked });
                LT.toast(e.target.checked ? 'Every call will be recorded on its own, start to finish.' : 'Calls are no longer recorded separately.', 'ok');
            });
            $('#monGain').addEventListener('input', (e) => cmd('mix.monitor', { gain: +e.target.value }));
            $('#progSink').addEventListener('change', (e) => {
                // Problems (a feedback loop, a device that will not open) come back as a toast and stay under the picker.
                cmd('mix.programOut', { id: e.target.value });
                LT.toast(e.target.value ? 'Program out on — checking it does not feed back into an input…' : 'Program out off', 'ok');
            });
            $('#monSink').addEventListener('change', (e) => { cmd('mix.monitorSink', { id: e.target.value }); LT.toast('Monitor output changed', 'ok'); });
            $('#echoBtn').addEventListener('click', (e) => {
                LT.flash(e.currentTarget, 'Listening…');
                const out = $('#echoResult'); out.hidden = true;
                cmd('mix.echoCheck');
            });
        }
        if ($('#devAdd')) $('#devAdd').addEventListener('click', (e) => {
            const sel = $('#devSel');
            cmd('input.add', { deviceId: sel.value, kind: $('#devKind').value, label: sel.options[sel.selectedIndex] ? sel.options[sel.selectedIndex].text : '' });
            LT.flash(e.currentTarget, 'Adding…');
        });

        // Deck
        $('#deckPlay').addEventListener('click', () => cmd(S && S.studio.deck && S.studio.deck.playing ? 'deck.pause' : 'deck.play'));
        $('#deckRestart').addEventListener('click', () => cmd('deck.restart'));
        $('#deckNext').addEventListener('click', () => cmd('deck.next'));
        $('#deckFade').addEventListener('click', () => cmd('deck.fade', { sec: 3 }));
        $('#deckStop').addEventListener('click', () => cmd('deck.stop'));
        $('#deckPauseAfter').addEventListener('click', () => cmd('deck.pauseAfter'));
        $('.progress').addEventListener('click', (e) => {
            const d = S && S.studio.deck; if (!d || !d.dur) return;
            const r = e.currentTarget.getBoundingClientRect();
            cmd('deck.seek', { t: d.dur * (e.clientX - r.left) / r.width });
        });
        $$('[data-mtab]').forEach(b => b.addEventListener('click', () => musicTab(b.dataset.mtab)));
        $('#queueList').addEventListener('click', (e) => {
            const b = e.target.closest('button'); if (!b) return;
            const li = b.closest('li');
            const i = +li.dataset.i;
            if (b.dataset.act === 'rm') cmd('queue.remove', { i });
            if (b.dataset.act === 'up' && i > 0) cmd('queue.move', { from: i, to: i - 1 });
            if (b.dataset.act === 'top') cmd('queue.move', { from: i, to: 0 });
            if (b.dataset.act === 'fill') fillDialog(S.studio.deck.queue[i]);
        });
        const sendAutoFill = () => cmd('deck.autoFill', { mode: $('#afMode').value, playlist: $('#afList').value, shuffle: $('#afShuffle').checked });
        $('#afMode').addEventListener('change', async () => {
            if ($('#afMode').value === 'playlist') {
                await loadAfLists();
                if (!$('#afList').value) { LT.toast('Make a playlist first — or choose the library.', 'warn'); $('#afMode').value = 'off'; }
            }
            sendAutoFill();
            LT.toast({ off: 'When the queue runs out, the music stops.', playlist: 'When the queue runs out, the playlist keeps it going.', library: 'When the queue runs out, random songs from your library keep it going.' }[$('#afMode').value], 'ok');
        });
        $('#afList').addEventListener('change', sendAutoFill);
        $('#afShuffle').addEventListener('change', sendAutoFill);
        $('#deadAirOn').addEventListener('change', (e) => cmd('mix.deadAirFailover', { on: e.target.checked }));
        $('#queueShuffle').addEventListener('click', () => {
            const on = !(S && S.studio.deck && S.studio.deck.shuffle && S.studio.deck.shuffle.on);
            cmd('queue.shuffle', { on });
            LT.toast(on ? 'Shuffle on — every song plays once, in a random order. Requests stay at the front.' : 'Shuffle off — the queue keeps its current order.', 'ok');
        });
        $('#playedList').addEventListener('click', (e) => {
            const b = e.target.closest('button'); if (!b) return;
            const id = b.closest('li').dataset.id;
            if (b.dataset.act === 'again') { cmd('queue.add', { ids: [id], front: true }); LT.flash(b, 'Up next ✓'); }
            if (b.dataset.act === 'add') { cmd('queue.add', { ids: [id] }); LT.flash(b, 'Queued ✓'); }
        });
        $('#offAirToggle').addEventListener('click', (e) => {
            const box = $('#offAirFrame');
            if (box.firstChild) { box.innerHTML = ''; e.currentTarget.textContent = 'Show it'; return; }
            box.innerHTML = `<iframe class="chattable-frame" title="Chattable" src="https://iframe.chat/embed?chat=${encodeURIComponent(S.config.station.chattable)}"></iframe>`;
            // Style it with css/chattable.css (times always shown, among other things).
            // Chattable's own ⚙ button also crashes unless a stylesheet has been sent,
            // so something is always sent, even if the file is missing.
            const fr = box.firstChild;
            const css = fetch('/css/chattable.css').then(r => r.ok ? r.text() : '').catch(() => '');
            fr.addEventListener('load', async () => {
                const text = (await css) || '/* SelfCast Studio */';
                try { fr.contentWindow.postMessage(text, 'https://iframe.chat'); } catch {}
            });
            e.currentTarget.textContent = 'Hide it';
        });
        $('#queueClear').addEventListener('click', () => {
            if (S && S.studio.deck && S.studio.deck.queue.length && !confirm('Clear the whole queue, requests included?')) return;
            cmd('queue.clear');
        });
        let libT;
        $('#libSearch').addEventListener('input', () => { clearTimeout(libT); libT = setTimeout(searchLib, 200); });
        $('#libList').addEventListener('click', (e) => {
            const b = e.target.closest('button'); if (!b) return;
            const li = b.closest('li');
            const id = li.dataset.id;
            if (b.dataset.act === 'play') { cmd('deck.play', { id }); LT.flash(b, 'Playing'); }
            if (b.dataset.act === 'next') { cmd('queue.add', { ids: [id], front: true }); LT.flash(b, 'Up next ✓'); }
            if (b.dataset.act === 'add') { cmd('queue.add', { ids: [id] }); LT.flash(b, 'Queued ✓'); }
            if (b.dataset.act === 'pl') { plAddTracks([{ id, title: li.dataset.title, artist: li.dataset.artist }]); LT.flash(b, 'Added ✓'); }
        });
        $('#libQueueAll').addEventListener('click', (e) => {
            if (!libShown.length) return;
            if (libShown.length > 50 && !confirm(`Add all ${libShown.length} songs to the queue?`)) return;
            cmd('queue.add', { ids: libShown.map(t => t.id) });
            LT.flash(e.currentTarget, `Queued ${libShown.length} ✓`);
        });
        $('#libPlAll').addEventListener('click', addAllToPlaylist);
        $('#plNew').addEventListener('click', () => plOpen({ id: '', name: 'New playlist', tracks: [] }));
        $('#plList').addEventListener('click', async (e) => {
            const b = e.target.closest('button'); if (!b) return;
            const id = b.closest('li').dataset.id;
            if (b.dataset.act === 'play') { cmd('queue.playlist', { id, mode: 'play' }); LT.flash(b, 'Playing'); }
            if (b.dataset.act === 'shuffle') { cmd('queue.playlist', { id, mode: 'play', shuffle: true }); LT.flash(b, 'Shuffled'); }
            if (b.dataset.act === 'add') { cmd('queue.playlist', { id, mode: 'add' }); LT.flash(b, 'Queued ✓'); }
            if (b.dataset.act === 'edit') plOpen(await LT.api('/api/playlists/' + id));
            if (b.dataset.act === 'del' && confirm('Delete this playlist? The music files are not touched.')) {
                await LT.api('/api/playlists/' + id, { method: 'DELETE' }); loadPlaylists(); LT.toast('Playlist deleted', 'ok');
            }
        });

        // Calls
        $('#linesBtn').addEventListener('click', () => cmd('calls.open', { open: !(S && S.config.calls.open) }));
        $('#passBtn').addEventListener('click', passDialog);
        const priv = $('#privBtn');
        const privOn = (e) => { e.preventDefault(); cmd('mix.private', { on: true }); priv.classList.add('hot'); };
        const privOff = () => { if (!priv.classList.contains('hot')) return; cmd('mix.private', { on: false }); priv.classList.remove('hot'); };
        priv.addEventListener('pointerdown', privOn);
        ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => priv.addEventListener(ev, privOff));
        // Talkback: hold 🎙 Talk on someone on air or backstage to talk to them alone. Their card redraws while
        // you hold it, so letting go anywhere ends it.
        let talkTo = null;
        $('#people').addEventListener('pointerdown', (e) => {
            const b = e.target.closest('button[data-act="talk"]'); if (!b || e.button) return;
            e.preventDefault();
            talkTo = b.closest('[data-id]').dataset.id;
            cmd('mix.private', { on: true, id: talkTo });
            b.classList.add('hot');
        });
        const talkOff = () => { if (!talkTo) return; talkTo = null; cmd('mix.private', { on: false }); for (const x of document.querySelectorAll('#people [data-act="talk"].hot')) x.classList.remove('hot'); };
        ['pointerup', 'pointercancel', 'blur'].forEach(ev => window.addEventListener(ev, talkOff));
        document.addEventListener('visibilitychange', () => { if (document.hidden) talkOff(); });
        $('#people').addEventListener('click', (e) => {
            const b = e.target.closest('button'); if (!b) return;
            const id = b.closest('[data-id]').dataset.id;
            const p = S.people.find(x => x.id === id);
            const a = b.dataset.act;
            if (a === 'drop' && !confirm(`Hang up on ${p ? p.name : 'this caller'}?`)) return;
            if (a === 'onair') cmd('call.state', { id, state: 'onair' });
            if (a === 'swap') cmd('call.state', { id, state: 'onair', swap: true });
            if (a === 'off') cmd('call.state', { id, state: p && p.lane === 'caller' ? 'queued' : 'backstage' });
            if (a === 'screen') cmd('call.state', { id, state: 'screen' });
            if (a === 'front') cmd('call.front', { id });
            if (a === 'mute') cmd('call.mute', { id, muted: !(p && p.muted) });
            if (a === 'promote') cmd('call.promote', { id });
            if (a === 'drop') cmd('call.drop', { id });
        });

        // Voicemail
        $('#vmList').addEventListener('click', async (e) => {
            const b = e.target.closest('button'); if (!b) return;
            const id = b.closest('li').dataset.id;
            const v = vmItems.find(x => x.id === id); if (!v) return;
            const act = b.dataset.vact;
            if (act === 'pad') {
                try {
                    const r = await LT.api(`/api/voicemail/${id}/to-pad`, { method: 'POST' });
                    await LT.PadEditor.assign(r.file, r.label);
                } catch (err) { LT.toast(err.message, 'bad'); }
                return;
            }
            if (act === 'listen') {
                // Pressing it again (it says Stop) stops it; another one switches to that one.
                vmPlay(vmPlaying === id ? '' : id);
                if (opts.role === 'studio') cmd('vm.preview', { id });       // the host's monitor, never on air
                else remotePreview(id, b);
                if (!v.heard) LT.api(`/api/voicemail/${id}/mark`, { body: { heard: true } }).catch(() => {});
            }
            if (act === 'next' || act === 'queue') {
                cmd('queue.vm', { id, name: v.name, note: v.note, next: act === 'next' });
                LT.flash(b, act === 'next' ? 'Up next ✓' : 'Queued ✓');
                if (!v.heard) LT.api(`/api/voicemail/${id}/mark`, { body: { heard: true } }).catch(() => {});
            }
            if (act === 'star') await LT.api(`/api/voicemail/${id}/mark`, { body: { star: !v.star } });
            if (act === 'save') downloadVm(id, v);
            if (act === 'del' && confirm(`Delete the voicemail from ${v.name}? This cannot be undone.`)) {
                await LT.api('/api/voicemail/' + id, { method: 'DELETE' });
                LT.toast('Voicemail deleted', 'ok');
            }
            loadVm();
        });

        // Chat
        const chatBox = LT.chatInput ? LT.chatInput($('#chatText')) : null;      // :emoji: suggestions, Shift+↑ history
        if (LT.emojiPicker) LT.emojiPicker($('#chatText'), $('#chatEmoji'));         // 🙂: pick one instead of remembering its :code:
        $('#chatForm').addEventListener('submit', (e) => {
            e.preventDefault();
            const t = $('#chatText'), text = LT.emojiCodes ? LT.emojiCodes(t.value) : t.value;
            if (text.trim()) { opts.send({ t: 'chat', text }); if (chatBox) chatBox.sent(t.value); }
            t.value = '';
        });
        $('#chatLog').addEventListener('click', (e) => {
            const b = e.target.closest('button'); if (!b) return;
            const mid = b.closest('li').dataset.mid;
            if (b.dataset.act === 'hide') cmd('chat.hide', { mid });
            if (b.dataset.act === 'pin') cmd('chat.pin', { mid });
            if (b.dataset.act === 'find') findDialog(chatMsgs.get(mid));
            if (b.dataset.act === 'reqnext') {
                const m = chatMsgs.get(mid);
                cmd('queue.nextReq', { reqId: m.req.reqId });
                LT.flash(b, 'Up next ✓');
            }
        });
        // Pins: up to five notes at the top of the chat, written here or picked from chat.
        const ed = { box: $('#pinEditor'), text: $('#pinText'), name: $('#pinName'), pid: null };
        const pinPreview = () => {
            $('#pinPreview').innerHTML = ed.text.value.trim() ? LT.richText(ed.text.value) : '<span class="hint">Preview</span>';
            $('#pinLeft').textContent = `${600 - ed.text.value.length} left`;
        };
        const pinOpen = (p) => {
            ed.pid = p ? p.id : null;
            ed.text.value = p ? p.text : '';
            ed.name.value = p ? p.name || '' : '';
            $('#pinSave').textContent = p ? 'Save pin' : 'Pin it';
            ed.box.hidden = false;
            pinPreview();
            ed.text.focus();
        };
        const pinClose = () => { ed.box.hidden = true; ed.pid = null; };
        /* ---- LED banner: host and guest DJs ---- */
        {
            const bx = { text: $('#bannerText'), color: $('#bannerColor'), speed: $('#bannerSpeed'), font: $('#bannerFont'), effect: $('#bannerEffect'), caps: $('#bannerCaps'), on: $('#bannerOn') };
            bx.color.innerHTML = (LT.LED_COLORS || ['amber']).map(c => `<option value="${c}">${c[0].toUpperCase() + c.slice(1)}</option>`).join('');
            bx.speed.innerHTML = (LT.LED_SPEEDS || ['normal']).map(c => `<option value="${c}">${c[0].toUpperCase() + c.slice(1)}</option>`).join('');
            bx.font.innerHTML = (LT.LED_FONTS || ['block']).map(c => `<option value="${c}">${c[0].toUpperCase() + c.slice(1)}</option>`).join('');
            bx.effect.innerHTML = (LT.LED_EFFECTS || ['none']).map(c => `<option value="${c}">${c[0].toUpperCase() + c.slice(1)}</option>`).join('');
            const preview = LT.LedBanner ? LT.LedBanner($('#bannerPreview')) : null;
            const lines = () => bx.text.value.split('\n').map(s => s.trim()).filter(Boolean).slice(0, 10);
            const look = () => ({ items: lines(), color: bx.color.value, speed: bx.speed.value, font: bx.font.value, effect: bx.effect.value, caps: bx.caps.checked });
            // The preview fills shortcuts with what the studio knows now (or a stand-in).
            const sample = () => {
                const st = S || {}, live = st.live && st.live.on, np = (st.studio && st.studio.nowPlaying) || null;
                const v = {
                    current: np ? [np.artist, np.title].filter(Boolean).join(' — ') : 'Artist — Song title',
                    artist: (np && np.artist) || 'Artist', title: (np && np.title) || 'Song title',
                    dj: live ? (st.live.by || 'DJ') : 'AutoDJ', show: live ? (st.live.show || '') : '',
                    listeners: 12, station: (st.config && st.config.station.name) || 'Station',
                    time: new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
                };
                (pinList || []).slice(0, 5).forEach((p, i) => { v['pin' + (i + 1)] = LT.bannerPlain ? LT.bannerPlain(p.text) : p.text; });
                return v;
            };
            const showPreview = () => {
                if (!preview) return;
                const l = look();
                preview.set({ ...l, items: LT.bannerFill ? LT.bannerFill(l.items, sample()) : l.items, on: true });
            };
            UI.bannerDirty = false;
            for (const el of Object.values(bx)) {
                el.addEventListener('input', () => { UI.bannerDirty = true; showPreview(); });
                el.addEventListener('change', () => { UI.bannerDirty = true; showPreview(); });
            }
            $('#bannerBox').addEventListener('toggle', () => { if ($('#bannerBox').open) showPreview(); });
            $('#bannerForm').addEventListener('submit', (e) => {
                e.preventDefault();
                const b = { ...look(), on: bx.on.checked };
                if (b.on && !b.items.length) { LT.toast('Write a message first — one per line.', 'warn'); return; }
                cmd('banner.set', b);
                UI.bannerDirty = false;
                LT.flash(e.submitter || $('#bannerForm .btn-primary'), 'Updated ✓');
                LT.toast(b.on ? 'Banner is up on the listener pages.' : 'Banner is off.', 'ok');
            });
            UI.bannerPreview = showPreview;
        }

        /* ---- Current Events: links to projects and threads (host and guest DJs) ---- */
        {
            const list = $('#eventsList');
            const row = (x) => {
                const li = document.createElement('li');
                li.className = 'events-row';
                li.innerHTML = '<input class="ev-title" maxlength="100" placeholder="Title, e.g. Albume 37 thread" aria-label="Title">' +
                    '<input class="ev-url" maxlength="500" placeholder="https://example.com/…" aria-label="Link">' +
                    '<input class="ev-note" maxlength="160" placeholder="A note (optional)" aria-label="Note">' +
                    '<span class="ev-btns"><button type="button" class="btn btn-sm" data-ev="up" title="Move up">▲</button>' +
                    '<button type="button" class="btn btn-sm" data-ev="down" title="Move down">▼</button>' +
                    '<button type="button" class="btn btn-sm" data-ev="x" title="Remove">✕</button></span>';
                li.querySelector('.ev-title').value = (x && x.title) || '';
                li.querySelector('.ev-url').value = (x && x.url) || '';
                li.querySelector('.ev-note').value = (x && x.note) || '';
                return li;
            };
            UI.eventsDirty = false;
            UI.eventsFill = (items) => { list.innerHTML = ''; (items || []).forEach(x => list.appendChild(row(x))); };
            $('#eventsAdd').addEventListener('click', () => {
                if (list.children.length >= 20) { LT.toast('Up to 20 links — remove one first.', 'warn'); return; }
                const li = row(null); list.appendChild(li); UI.eventsDirty = true; li.querySelector('.ev-title').focus();
            });
            list.addEventListener('input', () => { UI.eventsDirty = true; });
            list.addEventListener('click', (e) => {
                const b = e.target.closest('[data-ev]'); if (!b) return;
                const li = b.closest('li');
                if (b.dataset.ev === 'x') li.remove();
                if (b.dataset.ev === 'up' && li.previousElementSibling) list.insertBefore(li, li.previousElementSibling);
                if (b.dataset.ev === 'down' && li.nextElementSibling) list.insertBefore(li.nextElementSibling, li);
                UI.eventsDirty = true;
            });
            $('#eventsForm').addEventListener('submit', (e) => {
                e.preventDefault();
                const items = [];
                for (const li of list.children) {
                    const x = { title: li.querySelector('.ev-title').value.trim(), url: li.querySelector('.ev-url').value.trim(), note: li.querySelector('.ev-note').value.trim() };
                    if (!x.title && !x.url && !x.note) continue;
                    if (!/^https?:\/\/\S+$/i.test(x.url)) { LT.toast('Each link must start with https:// (or http://).', 'warn'); li.querySelector('.ev-url').focus(); return; }
                    items.push(x);
                }
                cmd('events.set', { items });
                UI.eventsDirty = false;
                LT.flash(e.submitter || $('#eventsForm .btn-primary'), 'Updated ✓');
                LT.toast(items.length ? 'Current Events are up on the listener pages.' : 'Current Events are empty — the 📰 button is hidden.', 'ok');
            });
        }

        $('#pinNew').addEventListener('click', () => {
            if (pinList.length >= 5 && !ed.pid) { LT.toast('Up to 5 pins — unpin one first.', 'warn'); return; }
            pinOpen(null);
        });
        $('#pinCancel').addEventListener('click', pinClose);
        ed.text.addEventListener('input', pinPreview);
        ed.text.addEventListener('keydown', (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); ed.box.requestSubmit(); }
            if (e.key === 'Escape') { e.stopPropagation(); pinClose(); }
            const k = (e.ctrlKey || e.metaKey) && { b: '**', i: '*', u: '__' }[e.key.toLowerCase()];
            if (k) { e.preventDefault(); wrapSel(k); }
        });
        function wrapSel(mark) {
            const t = ed.text, a = t.selectionStart, b = t.selectionEnd, sel = t.value.slice(a, b) || 'text';
            t.setRangeText(mark + sel + mark, a, b, 'select');
            t.setSelectionRange(a + mark.length, a + mark.length + sel.length);
            t.focus(); pinPreview();
        }
        ed.box.addEventListener('click', (e) => {
            const b = e.target.closest('button'); if (!b) return;
            if (b.dataset.wrap) wrapSel(b.dataset.wrap);
            if ('link' in b.dataset) {
                const url = prompt('Link address (https://…)', 'https://');
                if (!url || !/^https?:\/\/\S+$/.test(url.trim())) { if (url && url !== 'https://') LT.toast('Links must start with https:// or http://', 'warn'); return; }
                const t = ed.text, a = t.selectionStart, z = t.selectionEnd, label = t.value.slice(a, z).replace(/[\[\]]/g, '') || 'link';
                t.setRangeText(`[${label}](${url.trim()})`, a, z, 'end');
                t.focus(); pinPreview();
            }
        });
        ed.box.addEventListener('submit', (e) => {
            e.preventDefault();
            const text = ed.text.value.trim();
            if (!text) { LT.toast('Write something to pin.', 'warn'); return; }
            if (ed.pid) cmd('chat.pinEdit', { pid: ed.pid, text, name: ed.name.value.trim() });
            else cmd('chat.pinAdd', { text, name: ed.name.value.trim() });
            pinClose();
        });
        $('#pinned').addEventListener('click', (e) => {
            const b = e.target.closest('button'); if (!b) return;
            const pid = b.closest('[data-pid]').dataset.pid;
            const act = b.dataset.pact;
            if (act === 'edit') pinOpen(pinList.find(p => p.id === pid));
            if (act === 'up' || act === 'down') cmd('chat.pinMove', { pid, dir: act === 'up' ? -1 : 1 });
            if (act === 'unpin') cmd('chat.unpin', { pid });
        });
        $('#slowSel').addEventListener('change', (e) => cmd('chat.slow', { sec: +e.target.value }));
        $$('[data-share]').forEach(b => b.addEventListener('click', () => {
            const d = new Date(); d.setHours(0, 0, 0, 0);
            cmd('chat.share', { since: b.dataset.share === 'all' ? 0 : d.getTime() - 864e5 });
        }));

        // Emotes: add by link or file (or a picture dropped on the box), rename, remove.
        const emoteSend = async (body, btn) => {
            try {
                const r = await LT.api('/api/emotes', { body });
                LT.toast(`:${r.name}: added`, 'ok');
                $('#emoteName').value = ''; $('#emoteUrl').value = ''; $('#emoteFile').value = '';
                if (btn) LT.flash(btn, 'Added ✓');
            } catch (e) { LT.toast(e.message || String(e), 'warn'); }
        };
        const emoteFile = (file) => new Promise((res, rej) => {
            if (file.size > 2 * 1024 * 1024) return rej(new Error('That picture is over 2 MB.'));
            const fr = new FileReader();
            fr.onload = () => res(fr.result);
            fr.onerror = () => rej(new Error('Couldn’t read that file.'));
            fr.readAsDataURL(file);
        });
        const nameFrom = (file) => file.name.replace(/\.[^.]*$/, '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30);
        $('#emoteAdd').addEventListener('submit', async (e) => {
            e.preventDefault();
            const name = $('#emoteName').value.trim(), url = $('#emoteUrl').value.trim(), file = $('#emoteFile').files[0];
            if (!file && !url) { LT.toast('Paste a picture link or pick a file.', 'warn'); return; }
            try { await emoteSend(file ? { name, data: await emoteFile(file) } : { name, url }, e.submitter); }
            catch (er) { LT.toast(er.message, 'warn'); }
        });
        $('#emoteFile').addEventListener('change', (e) => {
            const f = e.target.files[0];
            if (f && !$('#emoteName').value.trim()) $('#emoteName').value = nameFrom(f);
            if (f) { $('#emoteUrl').value = ''; LT.toast(`Picked ${f.name} — press Add.`, 'ok'); }
        });
        $('#emoteBox').addEventListener('dragover', (e) => { e.preventDefault(); });
        $('#emoteBox').addEventListener('drop', async (e) => {
            e.preventDefault();
            const f = [...(e.dataTransfer.files || [])].find(x => /^image\//.test(x.type));
            const link = !f && (e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain') || '').trim();
            const name = $('#emoteName').value.trim() || (f ? nameFrom(f) : prompt('Name for this emote (letters, numbers, _):', '') || '');
            if (!name) return;
            try {
                if (f) await emoteSend({ name, data: await emoteFile(f) });
                else if (/^https?:\/\//.test(link)) await emoteSend({ name, url: link });
            } catch (er) { LT.toast(er.message, 'warn'); }
        });
        $('#emoteList').addEventListener('click', async (e) => {
            const b = e.target.closest('[data-eact]'); if (!b) return;
            const name = b.closest('[data-name]').dataset.name;
            try {
                if (b.dataset.eact === 'remove') {
                    if (!confirm(`Remove :${name}:?`)) return;
                    await LT.api('/api/emotes/' + name, { method: 'DELETE' });
                } else {
                    const to = prompt(`New name for :${name}:`, name);
                    if (!to || to === name) return;
                    await LT.api('/api/emotes/' + name, { body: { name: to } });
                }
            } catch (er) { LT.toast(er.message || String(er), 'warn'); }
        });

        // Pads
        $('#pads').addEventListener('click', (e) => {
            const b = e.target.closest('[data-pad]'); if (!b) return;
            const i = +b.dataset.pad;
            if (document.body.classList.contains('pad-editing')) LT.PadEditor.open(S, i);
            else cmd('sfx.play', { i });
        });
        $('#bankSel').addEventListener('change', (e) => {
            if (e.target.value === 'new') { LT.PadEditor.newBank(S); return; }
            cmd('sfx.bank', { i: +e.target.value });
        });
        $('#padEdit').addEventListener('click', () => {
            const on = document.body.classList.toggle('pad-editing');
            $('#padEdit').textContent = on ? 'Done editing' : 'Edit';
            if (on) LT.toast('Tap a pad to set its sound, label, key and colour.', 'ok');
        });
        $('#padStop').addEventListener('click', () => cmd('sfx.stop'));

        // Tabs (phones)
        $$('[data-go]').forEach(b => b.addEventListener('click', () => showPanel(b.dataset.go)));

        // Hotkeys — never while typing, never under a dialog.
        document.addEventListener('keydown', (e) => {
            if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
            const tag = (e.target.tagName || '').toLowerCase();
            if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable) return;
            if ($('#dlg').open) return;
            const bank = S && S.studio.sfx && S.studio.sfx.banks[S.studio.sfx.bank];
            if (bank) {
                const i = bank.slots.findIndex((s, n) => s && s.file && (s.key || PAD_KEYS[n]) === e.key.toLowerCase());
                if (i >= 0) { e.preventDefault(); cmd('sfx.play', { i }); flashPad(i); return; }
            }
            if (e.key === 'Escape') cmd('sfx.stop');
            else if (e.key === 'm' || e.key === 'M') cmd('mix.muteHost');
            else if (e.key === 'k' || e.key === 'K') clip();
        });
    }

    function togglePanel(btn, cls) {
        const strip = btn.closest('.strip');
        const on = strip.classList.toggle(cls);
        btn.classList.toggle('on', on);
    }

    function fmtDb(v) { return (v > 0 ? '+' : '') + v + ' dB'; }

    /* Live alerts go out by hand, every time: the host chooses when. */
    function pingDialog() {
        if (!S) return;
        const st = S.config.station, al = S.alerts || {}, live = S.live && S.live.on;
        const who = (live && S.live.by) || st.hostName || 'We';
        const show = live && S.live.show ? ` — ${S.live.show}` : '';
        const opens = (S.config.alerts && S.config.alerts.url) || st.url || '';
        const last = al.last;
        UI.dialog(`
<h3>📣 Ping listeners</h3>
<form id="pingForm" class="form">
  <label>Title <input name="title" maxlength="80" value="${esc(`${st.name || 'The station'} is live`)}"></label>
  <label>Message <textarea name="body" maxlength="200" rows="2">${esc(`${who}${show} is on air now — tap to listen.`)}</textarea></label>
  <p class="hint">${al.ntfy ? `Goes to the ntfy topic <b>${esc(al.ntfy)}</b>: everyone subscribed gets it on their phone.` : 'Set an ntfy topic under Settings → Alerts first: that is how people get it on their phones.'} Live or not — send one whenever you like.
  ${opens ? `Tapping it opens <b>${esc(opens)}</b>.` : 'Set your site address in Settings → Alerts so tapping it opens your page.'}</p>
  ${live ? '' : '<p class="hint">You are not live, so people who click it will hear AutoDJ.</p>'}
  ${last ? `<p class="hint">Last alert ${new Date(last.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}: “${esc(last.title)}” ${last.sent ? ` — reached ${last.sent} browser${last.sent === 1 ? '' : 's'}${last.ntfy ? ' + ntfy' : ''}` : ''}.</p>` : ''}
  <div class="row"><button class="btn btn-primary">Send alert</button><button type="button" class="btn" data-close>Cancel</button></div>
</form>`);
        $('#pingForm').addEventListener('submit', (e) => {
            e.preventDefault();
            const f = e.target;
            cmd('push.send', { title: f.title.value.trim(), body: f.body.value.trim() });
            UI.closeDialog();
            LT.toast('Sending the alert…', 'ok');
        });
    }

    function clip() {
        if (!S || !S.rec.active) { LT.toast('Start recording first — markers go in the recording.', 'warn'); return; }
        cmd('rec.mark', {});
        LT.toast('Clip marked', 'ok');
    }

    function flashPad(i) {
        const p = $(`[data-pad="${i}"]`);
        if (!p) return;
        p.classList.remove('flash'); void p.offsetWidth; p.classList.add('flash');
        clearTimeout(p._flash);
        p._flash = setTimeout(() => p.classList.remove('flash'), 160);
    }

    /* =========================================================
       LAYOUT — which panels show, in which column, folded or not,
       and each panel's ⚙ options (the set-once settings) tucked away.
       Kept per browser (and copied to the engine with the other prefs).
       ========================================================= */
    const PANELS = [
        { id: 'mix', name: 'Mixer' }, { id: 'pads', name: 'Soundboard' }, { id: 'music', name: 'Music' },
        { id: 'calls', name: 'Calls' }, { id: 'chat', name: 'Chat' }, { id: 'hall', name: LT.hallName() }, { id: 'daw', name: 'Tracks', wide: true }
    ];
    const LAYOUT0 = { n: 3, cols: { mix: 1, pads: 1, music: 2, calls: 3, chat: 3, hall: 1 }, order: ['mix', 'pads', 'hall', 'music', 'calls', 'chat'], hide: ['daw'], fold: [] };
    const MAX_COLS = 5;              // one for each panel (Tracks always goes across the bottom)
    function lay() {
        const l = Object.assign({}, LAYOUT0, LT.pref('layout', {}));
        l.n = Math.max(1, Math.min(MAX_COLS, Math.round(Number(l.n)) || 3));
        l.cols = Object.assign({}, LAYOUT0.cols, l.cols);
        for (const id in l.cols) l.cols[id] = Math.max(1, Math.min(l.n, Number(l.cols[id]) || 1));     // fewer columns: the extra ones fold into the last
        l.order = l.order.filter(id => LAYOUT0.order.includes(id)).concat(LAYOUT0.order.filter(id => !l.order.includes(id)));
        return l;
    }
    const setLay = (patch) => { LT.setPref('layout', Object.assign(lay(), patch)); layout(); };
    const section = (id) => $(`section[data-panel="${id}"]`);
    const shown = (id) => !!section(id) && !lay().hide.includes(id);

    function layout() {
        const l = lay(), main = $('.panels');
        // The columns there are (the page has three; more are made when asked for), in order before Tracks.
        for (let n = 1; n <= MAX_COLS; n++) if (!$(`.col[data-col="${n}"]`)) {
            const c = document.createElement('div'); c.className = 'col'; c.dataset.col = String(n);
            $(`.col[data-col="${n - 1}"]`).after(c);
        }
        const cols = Array.from({ length: MAX_COLS }, (_, i) => $(`.col[data-col="${i + 1}"]`));
        for (const id of l.order) { const el = section(id); if (el) cols[(l.cols[id] || 1) - 1].appendChild(el); }
        const daw = section('daw'); if (daw) main.appendChild(daw);
        for (const p of PANELS) {
            const el = section(p.id); if (!el) continue;
            el.hidden = l.hide.includes(p.id);
            el.classList.toggle('folded', l.fold.includes(p.id));
            const tab = $(`[data-go="${p.id}"]`); if (tab) tab.hidden = el.hidden;
        }
        // Wide screens: as many columns as have something showing (the music column a little wider).
        // Four or five columns share the window between them (zoom out with Shift + wheel if it's tight).
        const used = cols.filter(c => [...c.children].some(x => !x.hidden));
        cols.forEach(c => { c.hidden = !used.includes(c); });
        main.style.setProperty('--cols', used.map(c => l.n > 3 ? 'minmax(200px, 1fr)' : c.dataset.col === '2' ? 'minmax(320px, 1.1fr)' : 'minmax(300px, 1fr)').join(' ') || '1fr');
        if (typeof applyZoom === 'function') applyZoom();
        if ($('#tracksBtn')) $('#tracksBtn').classList.toggle('on', shown('daw'));
        // The open panel on a phone is hidden now: show the first one that isn't.
        const cur = document.body.dataset.panel;
        if (cur && !shown(cur)) { const f = PANELS.find(p => shown(p.id)); if (f) showPanel(f.id); }
    }

    function bindLayout() {
        // ⚙ on a panel: its options (open ones are remembered).
        const openOpts = () => LT.pref('openOpts', []);
        $$('.opts').forEach(o => { const id = o.dataset.optsFor; o.hidden = !openOpts().includes(id); const b = $(`[data-opts="${id}"]`); if (b) { b.classList.toggle('on', !o.hidden); b.setAttribute('aria-expanded', String(!o.hidden)); } });
        $$('[data-opts]').forEach(b => b.addEventListener('click', (e) => {
            e.stopPropagation();
            const id = b.dataset.opts, o = $(`[data-opts-for="${id}"]`);
            o.hidden = !o.hidden;
            b.classList.toggle('on', !o.hidden); b.setAttribute('aria-expanded', String(!o.hidden));
            if (!o.hidden) { const sec = section(id); if (sec && sec.classList.contains('folded')) setLay({ fold: lay().fold.filter(x => x !== id) }); }
            LT.setPref('openOpts', o.hidden ? openOpts().filter(x => x !== id) : [...new Set([...openOpts(), id])]);
        }));
        // A panel's title folds it down to the title (wide screens).
        $$('[data-fold]').forEach(h => h.addEventListener('click', () => {
            const id = h.dataset.fold, f = lay().fold;
            setLay({ fold: f.includes(id) ? f.filter(x => x !== id) : [...f, id] });
        }));
        if ($('#tracksBtn')) $('#tracksBtn').addEventListener('click', () => {
            const on = !shown('daw');
            setLay({ hide: on ? lay().hide.filter(x => x !== 'daw') : [...new Set([...lay().hide, 'daw'])] });
            if (on) { showPanel('daw'); section('daw').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
        });
        $('#layoutBtn').addEventListener('click', layoutDialog);
    }

    function layoutDialog() {
        const l = lay();
        const colName = (n) => l.n === 3 ? ['Left', 'Middle', 'Right'][n - 1] : l.n === 2 ? ['Left', 'Right'][n - 1] : l.n === 1 ? 'The column' : 'Column ' + n;
        const colSel = (id) => `<select data-lcol="${id}" aria-label="Column">${Array.from({ length: l.n }, (_, i) => i + 1).map(n => `<option value="${n}"${l.cols[id] === n ? ' selected' : ''}>${colName(n)}</option>`).join('')}</select>`;
        const rows = [...l.order, 'daw'].map(id => PANELS.find(p => p.id === id)).filter(p => p && section(p.id)).map(p => `<div class="lay-row">
  <label class="chk grow"><input type="checkbox" data-lshow="${p.id}"${l.hide.includes(p.id) ? '' : ' checked'}> ${p.name}</label>
  ${p.wide ? '<span class="hint">full width, at the bottom</span>' : colSel(p.id) + `<button type="button" class="btn btn-sm" data-lup="${p.id}" title="Higher in its column">↑</button><button type="button" class="btn btn-sm" data-ldown="${p.id}" title="Lower in its column">↓</button>`}
</div>`).join('');
        UI.dialog(`<div id="layDlg"><h3>Layout</h3>
<p class="hint">Which panels show, and in which column. Click a panel's title to fold it; its ⚙ holds the settings you rarely touch. On a phone, each panel is a tab.</p>
<label class="lay-n">Columns <select id="layN">${Array.from({ length: MAX_COLS }, (_, i) => i + 1).map(n => `<option value="${n}"${l.n === n ? ' selected' : ''}>${n}</option>`).join('')}</select>
  <span class="hint">5 puts every panel side by side. <b>Shift + mouse wheel</b> sizes the panel under the pointer, or everything from anywhere else.</span></label>
<div class="lay-list">${rows}</div>
<div class="row"><button type="button" class="btn btn-sm" id="layReset" title="Three columns, the usual places, and every size back to 100%">Back to the usual layout</button><span class="grow"></span><button type="button" class="btn btn-primary btn-sm" id="layDone">Done</button></div></div>`);
        const body = $('#layDlg');
        body.onchange = (e) => {
            const t = e.target, L = lay();
            if (t.dataset.lshow) setLay({ hide: t.checked ? L.hide.filter(x => x !== t.dataset.lshow) : [...new Set([...L.hide, t.dataset.lshow])] });
            if (t.dataset.lcol) setLay({ cols: Object.assign(L.cols, { [t.dataset.lcol]: Number(t.value) }) });
            if (t.id === 'layN') {
                // More columns: spread the panels out, one each from the left; fewer: the extra ones fold into the last.
                const n = Number(t.value), cols = {};
                L.order.forEach((id, i) => { cols[id] = n >= L.order.length ? i + 1 : Math.min(n, L.cols[id]); });
                setLay({ n, cols: n > L.n ? cols : L.cols });
                layoutDialog();
            }
        };
        body.onclick = (e) => {
            const t = e.target.closest('button'); if (!t) return;
            if (t.id === 'layDone') return UI.closeDialog();
            if (t.id === 'layReset') {
                LT.setPref('layout', {});
                try { for (const k of Object.keys(localStorage)) if (k === ZOOM_KEY || k.startsWith(ZOOM_KEY + '.')) localStorage.removeItem(k); } catch { /* none */ }
                layout(); return layoutDialog();
            }
            const id = t.dataset.lup || t.dataset.ldown; if (!id) return;
            const L = lay(), same = L.order.filter(x => L.cols[x] === L.cols[id]), i = same.indexOf(id), j = i + (t.dataset.lup ? -1 : 1);
            if (j < 0 || j >= same.length) return;
            const o = L.order.slice(), a = o.indexOf(id), b = o.indexOf(same[j]);
            [o[a], o[b]] = [o[b], o[a]];
            setLay({ order: o });
            layoutDialog();
        };
    }

    function showPanel(name) {
        document.body.dataset.panel = name;
        $$('[data-go]').forEach(b => b.classList.toggle('on', b.dataset.go === name));
        LT.setPref('panel', name);
        if (name === 'chat') { unread = 0; $('#chatBadge').textContent = ''; }
    }

    function musicTab(name) {
        $$('[data-mtab]').forEach(b => b.classList.toggle('on', b.dataset.mtab === name));
        $$('[data-mview]').forEach(v => { v.hidden = v.dataset.mview !== name; });
        if (name === 'lib') searchLib();
        if (name === 'lists') loadPlaylists();
    }

    let afLists = null;
    async function loadAfLists() {
        try { afLists = await LT.api('/api/playlists'); } catch { afLists = []; }
        const sel = $('#afList'), cur = (S && S.studio.deck && S.studio.deck.autoFill && S.studio.deck.autoFill.playlist) || sel.value;
        sel.innerHTML = afLists.map(p => `<option value="${esc(p.id)}">${esc(p.name)} (${p.count})</option>`).join('');
        if (cur) sel.value = cur;
    }

    /* =========================================================
       VOICEMAIL BOX
       ========================================================= */
    let vmItems = [], vmSig = '', remoteAudio = null;
    let vmPlaying = '';          // the voicemail playing now (its Listen button says Stop)
    function vmPlay(id) { vmPlaying = id || ''; renderVm(); }
    // The studio's preview finished (or couldn't start): vm-studio.js calls this.
    UI.previewEnded = () => vmPlay('');

    async function loadVm() {
        try {
            const r = await LT.api('/api/voicemail');
            vmItems = r.items;
            renderVm();
        } catch {}
    }

    function renderVm() {
        const ready = vmItems.filter(v => v.status === 'ready');
        const pending = vmItems.filter(v => v.status === 'pending');
        const fmtAt = (t) => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
        const studioUp = S && S.studioOnline;
        $('#vmCount').textContent = ready.length ? `${ready.filter(v => !v.heard).length} new · ${ready.length}` : '';
        $('#vmList').innerHTML = pending.map(v => `
<li class="vm-pending"><div class="li-main"><div class="li-title">${esc(v.name)}</div><div class="li-sub">${fmtAt(v.at)} · ${studioUp ? 'being checked and cleaned…' : 'waiting — it is checked and cleaned when the studio is open'}</div></div></li>`).join('')
        + ready.map(v => `
<li data-id="${esc(v.id)}" class="${v.heard ? '' : 'vm-new'}">
  <button class="btn btn-sm vm-star${v.star ? ' on' : ''}" data-vact="star" title="${v.star ? 'Unstar' : 'Star to keep track of it'}">${v.star ? '★' : '☆'}</button>
  <div class="li-main"><div class="li-title">${esc(v.name)} <span class="hint">${LT.fmtTime(v.seconds)}</span></div>
    <div class="li-sub">${v.note ? '“' + esc(v.note) + '” · ' : ''}${fmtAt(v.at)}</div></div>
  <div class="li-acts">
    ${vmPlaying === v.id ? '<button class="btn btn-sm on" data-vact="listen" title="Stop listening">■ Stop</button>'
        : `<button class="btn btn-sm" data-vact="listen" title="${opts.role === 'studio' ? 'Listen in your monitor — not on air' : 'Listen on this device'}">▶ Listen</button>`}
    <button class="btn btn-sm" data-vact="next" title="Play it on air next">Next</button>
    <button class="btn btn-sm" data-vact="queue" title="Add to the bottom of the queue">+ Queue</button>
    <button class="btn btn-sm" data-vact="pad" title="Put it on a soundboard pad">→ Pad</button>
    <button class="btn btn-sm" data-vact="save" title="Download the MP3">⤓</button>
    <button class="btn btn-sm" data-vact="del" title="Delete">✕</button>
  </div>
</li>`).join('') || (pending.length ? '' : '<li class="empty">No voicemail yet.</li>');
    }

    async function remotePreview(id, btn) {
        if (remoteAudio) { remoteAudio.pause(); URL.revokeObjectURL(remoteAudio.src); const was = remoteAudio.dataset.id; remoteAudio = null; if (was === id) return vmPlay(''); }
        const res = await fetch('/api/voicemail/file/' + id, { headers: { Authorization: 'Bearer ' + LT.session() } });
        const a = new Audio(URL.createObjectURL(await res.blob()));
        a.dataset.id = id;
        a.onended = () => { if (remoteAudio === a) { remoteAudio = null; vmPlay(''); } };
        a.play().catch(() => { if (remoteAudio === a) { remoteAudio = null; vmPlay(''); } });
        remoteAudio = a;
        vmPlay(id);
    }

    async function downloadVm(id, v) {
        const res = await fetch('/api/voicemail/file/' + id, { headers: opts.role === 'studio' ? {} : { Authorization: 'Bearer ' + LT.session() } });
        const url = URL.createObjectURL(await res.blob());
        const a = document.createElement('a');
        a.href = url;
        a.download = v.file || `${v.id}.mp3`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
    }

    /* =========================================================
       FIND & QUEUE FROM CHAT
       Whatever someone typed — a request slot, or just "play
       some boards of canada" — becomes a search; one tap queues it.
       ========================================================= */
    const chatMsgs = new Map();

    function queryFrom(m) {
        if (m.req && m.req.song) return m.req.song;
        return String(m.text || '').replace(/^🎵\s*/, '').replace(/\s*\((queued|asked for)\).*$/, '').trim();
    }

    async function findDialog(m) {
        if (!m) return;
        const slot = m.req && m.req.slot;
        UI.dialog(`
<h3>${slot ? 'Fill this request' : 'Find it in the library'}</h3>
<p class="hint"><b>${esc(m.name)}</b>: ${esc(m.text)}</p>
<form id="findForm" class="form" data-no-dirty="1">
  <input name="q" type="search" value="${esc(queryFrom(m))}" autocomplete="off" aria-label="Search">
</form>
<ul class="list" id="findList"><li class="empty">Searching…</li></ul>
<div class="row"><button class="btn" data-close>Close</button></div>`);
        const f = $('#findForm');
        const run = async () => {
            const r = await LT.api('/api/library/match?q=' + encodeURIComponent(f.q.value));
            $('#findList').innerHTML = r.map(t => `
<li data-id="${esc(t.id)}"><div class="li-main"><div class="li-title">${esc(t.title)}</div><div class="li-sub">${esc(t.artist)}${t.album ? ' · ' + esc(t.album) : ''}</div></div>
<div class="li-acts">
  <button class="btn btn-sm btn-primary" data-fact="queue">${slot ? 'Fill request' : '+ Queue'}</button>
  <button class="btn btn-sm" data-fact="next">${slot ? 'Fill &amp; play next' : 'Next'}</button>
</div></li>`).join('') || '<li class="empty">Nothing close in the library. Try fewer or different words.</li>';
        };
        let t;
        f.q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(run, 200); });
        f.addEventListener('submit', (e) => { e.preventDefault(); run(); });
        $('#findList').addEventListener('click', (e) => {
            const b = e.target.closest('button'); if (!b) return;
            const id = b.closest('li').dataset.id;
            const next = b.dataset.fact === 'next';
            if (slot) cmd('queue.fill', { reqId: m.req.reqId, id, by: m.name, next });
            else if (next) cmd('queue.add', { ids: [id], front: true });
            else cmd('queue.add', { ids: [id] });
            UI.closeDialog();
            LT.toast(slot ? `Filled ${m.name}’s request${next ? ' — playing next' : ''}` : next ? 'Up next' : 'Queued', 'ok');
        });
        run();
    }

    /* =========================================================
       LIBRARY + PLAYLISTS
       ========================================================= */
    async function searchLib() {
        try {
            const r = await LT.api('/api/library?q=' + encodeURIComponent($('#libSearch').value));
            const i = r.info;
            $('#libInfo').textContent = i.folders.length
                ? `${i.count} tracks${i.scanning ? ' — scanning…' : ''}${plDraft ? ' — “+ Playlist” adds to the playlist you are editing' : ''}`
                : (opts.role === 'studio' ? 'No music folders yet — add them in Settings.' : 'The host has not added music folders yet.');
            const editing = !!plDraft;
            libShown = r.tracks;
            const searching = !!$('#libSearch').value.trim();
            $('#libAll').hidden = !searching || !r.tracks.length;
            $('#libQueueAll').textContent = `+ Queue all ${r.tracks.length}${r.tracks.length >= 200 ? ' (first 200)' : ''}`;
            $('#libPlAll').textContent = editing ? `+ Add all ${r.tracks.length} to “${plDraft.name}”` : `+ Playlist all ${r.tracks.length}…`;
            $('#libList').innerHTML = r.tracks.map(t => `
<li data-id="${esc(t.id)}" data-title="${esc(t.title)}" data-artist="${esc(t.artist)}">
  <div class="li-main"><div class="li-title">${esc(t.title)}</div><div class="li-sub">${esc(t.artist)}${t.album ? ' · ' + esc(t.album) : ''}</div></div>
  <div class="li-acts">
    <button class="btn btn-sm" data-act="play" title="Play this now">Play now</button>
    <button class="btn btn-sm" data-act="next" title="Put it at the top of the queue">Next</button>
    <button class="btn btn-sm" data-act="add" title="Add to the bottom of the queue">+ Queue</button>
    ${editing ? '<button class="btn btn-sm btn-primary" data-act="pl" title="Add to the playlist being edited">+ Playlist</button>' : ''}
  </div>
</li>`).join('') || '<li class="empty">Nothing found.</li>';
        } catch (e) { $('#libInfo').textContent = e.message; }
    }

    async function loadPlaylists() {
        try {
            const pls = await LT.api('/api/playlists');
            $('#plList').innerHTML = pls.map(p => `
<li data-id="${esc(p.id)}">
  <div class="li-main"><div class="li-title">${esc(p.name)}</div><div class="li-sub">${p.count} tracks</div></div>
  <div class="li-acts">
    <button class="btn btn-sm" data-act="play" title="Play now (replaces the queue, keeps requests)">Play</button>
    <button class="btn btn-sm" data-act="shuffle" title="Shuffle and play">Shuffle</button>
    <button class="btn btn-sm" data-act="add" title="Add to the bottom of the queue">+ Queue</button>
    <button class="btn btn-sm" data-act="edit">Edit</button>
    <button class="btn btn-sm" data-act="del" title="Delete">✕</button>
  </div>
</li>`).join('') || '<li class="empty">No playlists yet.</li>';
        } catch (e) { LT.toast(e.message, 'bad'); }
    }

    let libShown = [];

    /** Every song in the current search into a playlist — the one being edited, an existing one, or a new one. */
    async function addAllToPlaylist() {
        const list = libShown.map(t => ({ id: t.id, title: t.title, artist: t.artist }));
        if (!list.length) return;
        if (plDraft) { plAddTracks(list); LT.toast(`Added ${list.length} to “${plDraft.name}” — remember to save.`, 'ok'); return; }
        let pls = [];
        try { pls = await LT.api('/api/playlists'); } catch {}
        UI.dialog(`
<h3>Add ${list.length} songs to a playlist</h3>
<form id="plAllForm" class="form">
  <label>Playlist <select name="pl">
    <option value="">+ A new playlist…</option>
    ${pls.map(p => `<option value="${esc(p.id)}">${esc(p.name)} (${p.count})</option>`).join('')}
  </select></label>
  <label id="plAllNew">Name of the new playlist <input name="name" maxlength="60" value="${esc($('#libSearch').value.trim())}"></label>
  <div class="row"><button class="btn btn-primary">Add them</button><button type="button" class="btn" data-close>Cancel</button></div>
</form>`);
        const f = $('#plAllForm');
        const sync = () => { $('#plAllNew').hidden = !!f.pl.value; };
        f.pl.addEventListener('change', sync); sync();
        f.addEventListener('submit', async (e) => {
            e.preventDefault();
            try {
                let body;
                if (f.pl.value) {
                    const pl = await LT.api('/api/playlists/' + encodeURIComponent(f.pl.value));
                    const have = new Set(pl.tracks.map(t => t.id));
                    body = { id: pl.id, name: pl.name, tracks: pl.tracks.map(t => t.id).concat(list.map(t => t.id).filter(id => !have.has(id))) };
                } else {
                    body = { name: f.name.value.trim() || 'New playlist', tracks: list.map(t => t.id) };
                }
                const r = await LT.api('/api/playlists', { body });
                UI.closeDialog();
                LT.toast(`“${r.name}” now has ${r.count} songs`, 'ok');
                loadPlaylists();
            } catch (err) { LT.toast(err.message, 'bad'); }
        });
    }

    let plDraft = null, plDirty = false;
    function plOpen(pl) {
        if (plDraft && plDirty) plSave(true);
        plDraft = { id: pl.id, name: pl.name, tracks: pl.tracks.map(t => ({ id: t.id, title: t.title, artist: t.artist })) };
        plDirty = false;
        plRender();
        if ($('[data-mview="lib"]').hidden === false) searchLib();
    }
    function plAddTracks(list) {
        if (!plDraft) return;
        plDraft.tracks.push(...list);
        plDirty = true;
        plRender();
        plSave();
    }

    /* Every change to a playlist is kept as it happens — no Save button to forget. */
    let plSaveT = null, plSaving = Promise.resolve();
    function plSave(now) {
        clearTimeout(plSaveT);
        const run = async () => {
            if (!plDraft || !plDirty) return;
            const draft = plDraft;
            plDirty = false;
            try {
                const r = await LT.api('/api/playlists', { body: { id: draft.id, name: draft.name || 'Untitled', tracks: draft.tracks.map(t => t.id) } });
                draft.id = r.id;
                loadPlaylists();
                const el = $('#plSaved'); if (el && plDraft === draft) el.textContent = `${draft.tracks.length} tracks · saved`;
            } catch (err) { plDirty = true; LT.toast('Playlist not saved: ' + err.message, 'bad'); }
        };
        // One save at a time, so a new playlist is never created twice.
        const queue = () => (plSaving = plSaving.then(run, run));
        if (now) return queue();
        plSaveT = setTimeout(queue, 500);
    }
    async function plRender() {
        const box = $('#plEdit');
        box.hidden = !plDraft;
        if (!plDraft) return;
        box.innerHTML = `
<div class="row"><input id="plName" value="${esc(plDraft.name)}" maxlength="60" aria-label="Playlist name"></div>
<div class="row wrap"><select id="plDir"><option value="">Add a whole folder…</option></select><button class="btn btn-sm" data-pact="dir">Add folder</button></div>
<p class="hint">Or use <b>+ Playlist</b> on any song in the Library tab.</p>
<ol class="list">${plDraft.tracks.map((t, i) => `<li data-i="${i}"><span class="idx">${i + 1}</span><div class="li-main"><div class="li-title">${esc(t.title)}</div><div class="li-sub">${esc(t.artist || '')}</div></div>
<div class="li-acts"><button class="btn btn-sm" data-pact="up" title="Move up">↑</button><button class="btn btn-sm" data-pact="down" title="Move down">↓</button><button class="btn btn-sm" data-pact="rm" title="Remove from this playlist">✕</button></div></li>`).join('') || '<li class="empty">Empty so far.</li>'}</ol>
<div class="row"><button class="btn" data-pact="cancel">Done</button><span class="hint" id="plSaved">${plDraft.tracks.length} tracks · ${plDirty ? 'saving…' : 'saved'}</span></div>`;
        $('#plName').addEventListener('input', (e) => { plDraft.name = e.target.value; plDirty = true; plSave(); });
        LT.api('/api/library/dirs').then(dirs => {
            const sel = $('#plDir'); if (!sel) return;
            sel.innerHTML = '<option value="">Add a whole folder…</option>' + dirs.map(d => `<option value="${esc(d.dir)}">${esc(d.label)} (${d.count})</option>`).join('');
        }).catch(() => {});
        box.onclick = async (e) => {
            const b = e.target.closest('button'); if (!b) return;
            const li = b.closest('li'); const i = li ? +li.dataset.i : -1;
            plDraft.name = $('#plName').value;
            const act = b.dataset.pact;
            if (act === 'rm') {
                const [gone] = plDraft.tracks.splice(i, 1); plDirty = true;
                const draft = plDraft;
                LT.toast(`Removed “${gone.title}”`, 'ok', { label: 'Undo', run: () => { if (plDraft !== draft) return; draft.tracks.splice(i, 0, gone); plDirty = true; plRender(); plSave(); } });
            }
            if (act === 'up' && i > 0) { plDraft.tracks.splice(i - 1, 0, plDraft.tracks.splice(i, 1)[0]); plDirty = true; }
            if (act === 'down' && i < plDraft.tracks.length - 1) { plDraft.tracks.splice(i + 1, 0, plDraft.tracks.splice(i, 1)[0]); plDirty = true; }
            if (act === 'dir') {
                const dir = $('#plDir').value;
                if (!dir) { LT.toast('Pick a folder first.', 'warn'); return; }
                const r = await LT.api('/api/library?dir=' + encodeURIComponent(dir));
                plAddTracks(r.tracks.map(t => ({ id: t.id, title: t.title, artist: t.artist })));
                LT.toast(`Added ${r.tracks.length} tracks.`, 'ok');
                return;
            }
            if (act === 'cancel') {
                await plSave(true);
                plDraft = null; plDirty = false;
                searchLib();
            }
            plRender();
            if (plDirty) plSave();
        };

    }

    /* =========================================================
       REQUEST SLOTS — fill with an upload or a link
       ========================================================= */
    function fillDialog(item) {
        if (!item || !item.slot) return;
        UI.dialog(`
<h3>Fill a request</h3>
<p><b>${esc(item.requestedBy || 'A listener')}</b> asked for <b>${esc(item.text)}</b>.</p>
<form id="fillForm" class="form">
  <label>Upload the song <input type="file" name="file" accept="audio/*"></label>
  <label>…or paste a link <input name="url" type="url" placeholder="https://… (an audio file, or a YouTube / Bandcamp page)"></label>
  <p class="hint">Direct audio links always work. Pages like YouTube need <code>yt-dlp</code> on the host PC. The file is kept in the station's library.</p>
  <div class="row"><button class="btn btn-primary">Fill the slot</button><button type="button" class="btn" data-close>Cancel</button></div>
</form>`);
        $('#fillForm').addEventListener('submit', async (e) => {
            e.preventDefault();
            const f = e.target, btn = f.querySelector('.btn-primary');
            const file = f.file.files[0], url = f.url.value.trim();
            if (!file && !url) { LT.toast('Choose a file or paste a link.', 'warn'); return; }
            btn.disabled = true; btn.textContent = file ? 'Uploading…' : 'Fetching…';
            try {
                const q = '/api/requests/fill?reqId=' + encodeURIComponent(item.reqId) + (file ? '&name=' + encodeURIComponent(file.name) : '');
                const r = await LT.api(q, file ? { method: 'POST', body: file } : { body: { url } });
                UI.markClean();
                UI.closeDialog();
                LT.toast(`Filled with “${r.title}”`, 'ok');
            } catch (err) {
                btn.disabled = false; btn.textContent = 'Fill the slot';
                LT.toast(err.message, 'bad');
            }
        });
    }

    /* =========================================================
       GUEST PASS
       ========================================================= */
    function passDialog() {
        UI.dialog(`
<h3>Guest pass</h3>
<p class="hint">A co-host pass puts someone in the co-host lane — tagged, and straight to the front. Give them the code or let them scan the QR.</p>
<form id="passForm" class="form">
  <label>Their name <input name="name" maxlength="32" placeholder="Guest" autofocus></label>
  <label>Good for <select name="hours"><option value="1">1 hour</option><option value="6" selected>6 hours</option><option value="24">24 hours</option></select></label>
  <div class="row"><button class="btn btn-primary">Make pass</button><button type="button" class="btn" data-close>Cancel</button></div>
</form>`);
        $('#passForm').addEventListener('submit', (e) => {
            e.preventDefault();
            const f = e.target;
            UI.markClean();
            cmd('pass.create', { name: f.name.value || 'Guest', hours: +f.hours.value });
        });
    }

    UI.showPass = function (p) {
        const base = publicBase();
        const link = `${base}/?pass=${p.code}`;
        let qr = '';
        try { const q = window.qrcode(0, 'M'); q.addData(link); q.make(); qr = q.createSvgTag({ cellSize: 5, margin: 2, scalable: true }); } catch {}
        UI.dialog(`
<h3>Pass for ${esc(p.name)}</h3>
<div class="pass-code">${p.code.slice(0, 3)} ${p.code.slice(3)}</div>
<div class="qr">${qr}</div>
<p class="hint">Scan, or open the station page and choose <b>I have a code</b>. Expires ${new Date(p.expires).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. Works once.</p>
<div class="row"><input readonly value="${esc(link)}" id="passLink"><button class="btn" id="passCopy">Copy link</button></div>
${/127\.0\.0\.1|localhost/.test(base) ? '<p class="warn">The tunnel is not up, so this link only works on this PC. Turn on the tunnel in Settings for guests elsewhere.</p>' : ''}
<div class="row"><button class="btn" data-close>Done</button></div>`);
        $('#passCopy').addEventListener('click', (e) => { navigator.clipboard && navigator.clipboard.writeText(link); LT.flash(e.currentTarget, 'Copied ✓'); });
    };

    function publicBase() {
        if (S && S.tunnel && S.tunnel.state === 'up' && S.tunnel.url) return S.tunnel.url;
        if (S && S.config.tunnel.publicUrl) return S.config.tunnel.publicUrl;
        if (opts.role !== 'studio') return location.origin;
        return 'http://127.0.0.1:7701';
    }
    UI.publicBase = publicBase;

    /* =========================================================
       DIALOG
       Esc or a click outside closes it. If a form inside has
       unsaved edits, ask first: save them, throw them away, or
       keep editing.
       ========================================================= */
    const dirty = new Set();

    function bindDialog() {
        const d = $('#dlg'), body = $('#dlgBody');
        body.addEventListener('input', (e) => {
            const f = e.target.closest('form');
            if (f && !e.target.readOnly && !f.dataset.noDirty) dirty.add(f);
        });
        body.addEventListener('submit', (e) => dirty.delete(e.target), true);
        body.addEventListener('click', (e) => {
            // A section opened near the bottom unfolds out of sight: bring it up, its heading at the top.
            const sum = e.target.closest('details.set > summary');
            if (sum) setTimeout(() => { if (sum.parentNode.open) sum.scrollIntoView({ block: 'start' }); }, 0);
            if (e.target.closest('[data-close]')) { e.preventDefault(); UI.requestClose(); }
            const g = e.target.closest('[data-guard]');
            if (!g) return;
            if (g.dataset.guard === 'save') {
                const forms = [...dirty];
                dirty.clear();
                forms.forEach(f => f.requestSubmit());
                setTimeout(() => d.close(), 350);
            }
            if (g.dataset.guard === 'discard') { dirty.clear(); d.close(); }
            if (g.dataset.guard === 'keep') $('#guardBar').remove();
        });
        d.addEventListener('cancel', (e) => { e.preventDefault(); UI.requestClose(); });   // Esc
        d.addEventListener('mousedown', (e) => {
            if (e.target !== d) return;
            const r = d.getBoundingClientRect();
            const outside = e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
            if (outside) UI.requestClose();
        });
        d.addEventListener('close', () => dirty.clear());
    }

    UI.requestClose = function () {
        const d = $('#dlg');
        for (const f of [...dirty]) if (!f.isConnected) dirty.delete(f);
        if (!dirty.size) { d.close(); return; }
        if ($('#guardBar')) { $('#guardBar').classList.remove('nudge'); void $('#guardBar').offsetWidth; $('#guardBar').classList.add('nudge'); return; }
        const bar = document.createElement('div');
        bar.id = 'guardBar';
        bar.className = 'guard';
        bar.innerHTML = `<b>You have unsaved changes.</b>
<button class="btn btn-sm btn-primary" data-guard="save">Save</button>
<button class="btn btn-sm" data-guard="discard">Discard</button>
<button class="btn btn-sm" data-guard="keep">Keep editing</button>`;
        $('#dlgBody').prepend(bar);
        bar.scrollIntoView({ block: 'nearest' });
    };

    UI.markClean = () => dirty.clear();

    UI.dialog = function (html) {
        const d = $('#dlg');
        dirty.clear();
        $('#dlgBody').innerHTML = html;
        if (!d.open) d.showModal();
        const af = $('#dlgBody [autofocus]'); if (af) af.focus();
    };
    UI.closeDialog = () => { dirty.clear(); $('#dlg').close(); };

    /* =========================================================
       ENGINE LINK — if the station program stops, say so plainly
       and dim the board until it is back.
       ========================================================= */
    let downTimer = null, stoodDown = false;
    UI.setLink = function (up) {
        clearTimeout(downTimer);
        if (stoodDown) return;     // another window has the studio; that screen stays
        if (up) { $('#linkdown').hidden = true; document.body.classList.remove('link-down'); return; }
        // A blip is not worth a curtain; a second and a half is.
        downTimer = setTimeout(() => {
            $('#linkdownTitle').textContent = opts.role === 'studio' ? 'The station engine stopped' : 'Lost the station';
            $('#linkdownText').textContent = opts.role === 'studio'
                ? 'Restart it (on a server it restarts by itself; on this computer, start it again). Music keeps playing here meanwhile. Listeners hear AutoDJ and callers are dropped until it is back; restart within 10 minutes and the show goes back on air and keeps recording by itself.'
                : 'The station PC is off, restarting, or offline. This page reconnects on its own as soon as it is back.';
            $('#linkdown').hidden = false;
            document.body.classList.add('link-down');
        }, 1500);
    };

    /** This window lost the studio to another one. */
    UI.standDown = function (takeBack) {
        stoodDown = true;
        clearTimeout(downTimer);
        $('#linkdownTitle').textContent = 'The studio is open in another window';
        $('#linkdownText').innerHTML = 'This window has gone quiet so two mixers never play at once. '
            + 'Carry on in the other window, or <button class="btn btn-primary" id="takeBack">Use this window instead</button>';
        $('#linkdown').hidden = false;
        document.body.classList.add('link-down');
        $('#takeBack').addEventListener('click', () => {
            stoodDown = false;
            $('#linkdown').hidden = true;
            document.body.classList.remove('link-down');
            takeBack();
        });
    };

    /** The engine is now serving newer files than this page loaded. */
    UI.staleBuild = function () {
        if ($('#staleBar')) return;
        const bar = document.createElement('div');
        bar.id = 'staleBar';
        bar.className = 'notice stale';
        bar.innerHTML = 'The station software was updated. <button class="btn btn-sm btn-primary">Reload this page</button>'
            + (opts.role === 'studio' ? ' <span class="hint">Callers reconnect by themselves; music restarts from the queue.</span>' : '');
        bar.querySelector('button').addEventListener('click', () => location.reload());
        $('.bar').after(bar);
    };

    /* =========================================================
       RENDER
       ========================================================= */
    const render = {};

    UI.update = function (state) {
        S = state;
        introEnd = S.intro ? Date.now() + S.intro.left : 0;
        if (state.rec.active) recBase = { at: Date.now(), sec: state.rec.seconds };
        // Each part draws on its own: a surprise in one (say, state from
        // a studio running older code) must never freeze the rest.
        for (const part of ['bar', 'strips', 'deck', 'people', 'pads', 'chatMod', 'banner', 'events', 'emotes']) {
            try { render[part](); } catch (e) { console.error('render.' + part, e); }
        }
        if (UI.onUpdate) UI.onUpdate(state);
        if (LT.hallPanel) try { LT.hallPanel(state); } catch (e) { console.error('hallPanel', e); }
    };

    render.bar = function () {
        if (!S) return;
        const live = S.live.on, src = S.source.state;
        const lamp = $('#lamp');
        lamp.className = 'lamp ' + (live ? (src === 'live' ? 'is-live' : 'is-trying') : 'is-auto');
        $('#stName').textContent = S.config.station.name;
        const n = S.listeners;
        $('#listenCount').textContent = n != null ? `${n} listening` : '';
        let sub;
        if (!S.studioOnline) sub = 'Studio closed on the host PC';
        else if (live && src === 'live') sub = `ON AIR · ${S.live.by} · ${fmtTime((Date.now() - S.source.since) / 1000)}`;
        else if (live) sub = S.source.state === 'retrying' ? 'Reconnecting… ' + (S.source.error || '') : 'Connecting to the server…';
        else sub = S.autodj && S.autodj.song ? `AutoDJ · ${S.autodj.song}` : S.offAir ? 'Offline — nothing to play between shows (add MP3s in Settings → Music folders)' : 'Off air — AutoDJ has the station';
        $('#stSub').textContent = sub;
        $('#stSub').title = sub;

        const gl = $('#goLive');
        const armed = Date.now() - liveArm < 3000;
        if (S.intro) {
            gl.textContent = 'Live in ' + Math.max(0, Math.ceil((introEnd - Date.now()) / 1000)) + ' · Cancel';
            gl.classList.add('armed');
        } else if (!armed) {
            gl.textContent = live ? 'End show' : 'Go live';
            gl.classList.remove('armed');
        }
        gl.classList.toggle('is-live', live);
        // Hand off: only for a live show on a station that has a network directory set.
        $('#handoffBtn').hidden = !live || !(S.config && S.config.network && S.config.network.directory);
        gl.disabled = !S.studioOnline;

        const rb = $('#recBtn');
        rb.classList.toggle('on', S.rec.active);
        $('#recLabel').textContent = S.rec.active ? fmtTime(recBase.sec + (Date.now() - recBase.at) / 1000) : 'Rec';

        const mics = (S.studio.channels || []).filter(c => c.kind === 'mic');
        const allMuted = mics.length && mics.every(c => c.muted);
        const mb = $('#micBtn');
        mb.textContent = !mics.length ? 'No mic' : allMuted ? 'Mic muted' : 'Mic on';
        mb.classList.toggle('muted', !!allMuted);
        mb.disabled = !mics.length;

        const note = $('#notice');
        const msg = !S.studioOnline ? (opts.role === 'studio' ? '' : 'The studio page is not open on the host PC. Ask whoever runs it to open it — until then, nothing can play.')
            : live && src === 'retrying' ? 'Lost the connection to the broadcast server — retrying. Listeners are hearing AutoDJ until it comes back. Recording continues.'
            : S.source.state === 'off' && S.source.error ? S.source.error
            : S.studio.encoder && S.studio.encoder.on && !S.studio.encoder.socket ? 'Audio link from the studio to the engine is reconnecting…' : '';
        note.hidden = !msg; note.textContent = msg;

        // Things that are going wrong on air right now. Loud on purpose.
        const st = S.studio || {}, alarms = [];
        if (live && st.deadAir && st.deadAir.on) {
            const secs = Math.max(0, Math.round((Date.now() - st.deadAir.since) / 1000));
            alarms.push(`DEAD AIR — nothing is going out (${secs}s).` + (st.deadAir.failover ? ' The music starts by itself at 30 s.' : ''));
        }
        if ((st.lostInputs || []).length) alarms.push(`${st.lostInputs.join(', ')} disconnected — not reaching the show. Switch it back on or plug it in; it reconnects by itself.`);
        if (st.monitorFellBack) alarms.push('Your monitor output disappeared — you are hearing the system default output instead.');
        const al = $('#alarm');
        al.hidden = !alarms.length;
        al.innerHTML = alarms.map(a => `<div>${esc(a)}</div>`).join('');
    };
    setInterval(() => render.bar(), 1000);

    const stripEls = new Map();
    let lastEcho = 0;
    render.strips = function () {
        const chans = (S.studio.channels || []);
        const box = $('#strips');
        const seen = new Set();
        for (const c of chans) {
            seen.add(c.id);
            let el = stripEls.get(c.id);
            const local = c.kind === 'mic' || c.kind === 'line';
            const sig = [c.kind, !!c.eq, !!c.fx, local].join('|');
            if (el && el.dataset.sig !== sig) { el.remove(); stripEls.delete(c.id); el = null; }
            if (!el) {
                el = document.createElement('div');
                el.className = 'strip';
                el.dataset.ch = c.id;
                el.dataset.sig = sig;
                el.innerHTML = `
<div class="strip-head">
  <span class="tag" style="background:${esc(c.color || kindColor(c.kind))}"></span>
  ${local && opts.role === 'studio' ? '<button class="strip-name linklike" data-act="rename" title="Rename"></button>' : '<span class="strip-name"></span>'}
  <span class="strip-state"></span>
  <div class="strip-btns">
    <button class="btn btn-sm" data-act="mute">Mute</button>
    ${c.kind === 'mic' && opts.role === 'studio' ? '<button class="btn btn-sm clean-btn" data-act="clean" title="Clean voice: no echo cancelling, noise suppression or auto gain — for a looper, mixer or interface that does its own processing. Still ducks the music.">🧼</button>' : ''}
    ${local && opts.role === 'studio' ? '<button class="btn btn-sm hear-btn" data-act="hear" title="Hear this input in your monitor — for testing. Leave off if your device already lets you hear yourself.">🎧</button>' : ''}
    ${c.eq ? '<button class="btn btn-sm" data-act="eq" title="EQ and limiter">EQ</button>' : ''}
    ${c.fx ? '<button class="btn btn-sm" data-act="fx" title="Voice effects">FX</button><button class="btn btn-sm fx-toggle" data-act="fxon" title="Effects on/off — keeps your settings"></button>' : ''}
    ${local && opts.role === 'studio' ? '<button class="btn btn-sm" data-act="remove" title="Remove input">✕</button>' : ''}
  </div>
</div>
<div class="meter"><i></i></div>
<input type="range" min="0" max="1.5" step="0.01" data-k="gain" aria-label="${esc(c.name)} level">
${c.eq ? `<div class="eq">
  <label>Low <input type="range" min="-12" max="12" step="1" data-eq="low"><output></output></label>
  <label>Mid <input type="range" min="-12" max="12" step="1" data-eq="mid"><output></output></label>
  <label>High <input type="range" min="-12" max="12" step="1" data-eq="high"><output></output></label>
  <div class="row wrap"><label class="chk"><input type="checkbox" data-eq="limit"> Limiter — stops this channel clipping</label><button class="btn btn-sm" data-act="eqflat">Flat</button></div>
</div>` : ''}
${c.fx ? `<div class="fx">
  <label class="chk fx-on"><input type="checkbox" data-fx="on"> Effects on</label>
  <label>Echo <input type="range" min="0" max="1" step="0.05" data-fx="echo"></label>
  <label>Delay ms <input type="range" min="60" max="1200" step="10" data-fx="delayMs"></label>
  <label>Reverb <input type="range" min="0" max="1" step="0.05" data-fx="reverb"></label>
  <label class="chk"><input type="checkbox" data-fx="tele"> Telephone</label>
  <label class="chk"><input type="checkbox" data-fx="robot"> Robot</label>
</div>` : ''}`;
                box.appendChild(el);
                stripEls.set(c.id, el);
            }
            const nameEl = $('.strip-name', el);
            nameEl.textContent = c.name;
            nameEl.title = local && opts.role === 'studio' ? `${c.name} — click to rename` : c.name;
            $('.strip-state', el).textContent = c.kind === 'peer' ? (c.onAir ? 'on air' : 'off air') : c.kind === 'daw' ? (c.onAir ? 'on air' : 'cue only') : c.kind === 'line' ? 'line' : c.kind === 'mic' && c.clean ? 'clean voice' : '';
            const cb = $('[data-act="clean"]', el);
            if (cb) { cb.classList.toggle('on', !!c.clean); cb.setAttribute('aria-pressed', c.clean ? 'true' : 'false'); }
            el.classList.toggle('muted', !!c.muted);
            const hb = $('[data-act="hear"]', el);
            if (hb) { hb.classList.toggle('on', !!c.hearing); hb.setAttribute('aria-pressed', c.hearing ? 'true' : 'false'); }
            el.classList.toggle('offair', (c.kind === 'peer' || c.kind === 'daw') && !c.onAir);
            $('[data-act="mute"]', el).textContent = c.muted ? 'Unmute' : 'Mute';
            const g = $('[data-k="gain"]', el);
            if (document.activeElement !== g) g.value = c.gain;
            if (c.fx) {
                const fxUsed = c.fx.echo > 0 || c.fx.reverb > 0 || c.fx.tele || c.fx.robot;
                const t = $('[data-act="fxon"]', el);
                t.hidden = !fxUsed;
                t.textContent = c.fx.on === false ? 'FX off' : 'FX on';
                t.classList.toggle('on', c.fx.on !== false);
                for (const k of ['echo', 'delayMs', 'reverb', 'tele', 'robot', 'on']) {
                    const i = $(`[data-fx="${k}"]`, el);
                    if (!i || document.activeElement === i) continue;
                    if (i.type === 'checkbox') i.checked = k === 'on' ? c.fx.on !== false : !!c.fx[k]; else i.value = c.fx[k];
                }
            }
            if (c.eq) {
                const shaped = c.eq.low || c.eq.mid || c.eq.high || c.eq.limit;
                $('[data-act="eq"]', el).classList.toggle('lit', !!shaped);
                for (const k of ['low', 'mid', 'high', 'limit']) {
                    const i = $(`[data-eq="${k}"]`, el);
                    if (!i || document.activeElement === i) continue;
                    if (i.type === 'checkbox') i.checked = !!c.eq[k];
                    else { i.value = c.eq[k]; i.parentNode.querySelector('output').textContent = fmtDb(c.eq[k]); }
                }
            }
        }
        for (const [id, el] of stripEls) if (!seen.has(id)) { el.remove(); stripEls.delete(id); }

        const d = S.studio.duck || {};
        $('#duckOn').checked = !!d.on;
        if (document.activeElement !== $('#duckLevel')) $('#duckLevel').value = d.level || 0.25;
        $('#resumeCalls').checked = S.studio.resumeAfterCalls !== false;
        const mon = S.studio.monitor;
        if ($('#monOn') && mon) {
            $('#monOn').checked = !!mon.on;
            if (document.activeElement !== $('#monGain')) $('#monGain').value = mon.gain;
            const sel = $('#monSink');
            const html = (mon.sinks || []).map(d => `<option value="${esc(d.id)}">${esc(d.label)}</option>`).join('') || '<option value="">System default</option>';
            if (sel.innerHTML !== html) sel.innerHTML = html;
            if (document.activeElement !== sel) sel.value = mon.sink || '';
            sel.disabled = !mon.canPickSink;
            if (!mon.canPickSink) sel.title = 'Choosing an output needs Chrome or Edge.';
        }
        if ($('#progSink') && mon) {
            const po = S.studio.programOut || {};
            const sel = $('#progSink');
            const html = '<option value="">Off</option>' + (mon.sinks || []).filter(d => d.id && d.id !== mon.sink)
                .map(d => `<option value="${esc(d.id)}">${esc(d.label)}</option>`).join('');
            if (sel.innerHTML !== html) sel.innerHTML = html;
            if (document.activeElement !== sel) sel.value = po.sink || '';
            sel.disabled = !mon.canPickSink;
            $('#progErr').hidden = !po.error;
            $('#progErr').textContent = po.error || '';
        }
        if ($('#autodjMon')) {
            const am = S.studio.autodjMonitor || {};
            $('#autodjMon').checked = !!am.on;
            $('#autodjMon').parentNode.title = am.on ? (S.live.on ? 'Paused while you are live' : am.playing ? 'Playing AutoDJ in your monitor' : 'Waiting…') : 'Plays the station\'s stream on the monitor while you are not live — never on air';
        }
        if ($('#recCalls')) $('#recCalls').checked = !!S.studio.recordCalls;
        if ($('#alertsOn')) $('#alertsOn').checked = S.studio.alerts !== false;
        if ($('#hearFx')) $('#hearFx').checked = S.studio.hearFx !== false;
        const ec = S.studio.echoCheck;
        if ($('#echoResult') && ec && ec.at !== lastEcho) {
            lastEcho = ec.at;
            const out = $('#echoResult');
            out.hidden = false;
            if (ec.looping.length) {
                out.className = 'warn';
                out.textContent = `Echo found: ${ec.looping.join(', ')} picks up the monitor and sends it back on air. Pick different headphones under “Plays on”, or turn off the device's option that sends the computer's sound back to the computer (on an RC-505: its USB audio routing / loopback setting).`;
            } else {
                out.className = 'ok-text';
                out.textContent = `No echo: none of your inputs (${ec.checked.join(', ')}) hear the monitor.`;
            }
        }
        if ($('#devSel') && S.studio.devices) {
            const sel = $('#devSel'), cur = sel.value;
            const html = S.studio.devices.map(d => `<option value="${esc(d.id)}">${esc(d.label)}</option>`).join('');
            if (sel.innerHTML !== html) { sel.innerHTML = html; if (cur) sel.value = cur; }
        }
    };

    function kindColor(k) {
        return { mic: '#ffb347', line: '#4ecdff', deck: '#5ee8a0', sfx: '#ff7ad9', peer: '#b18cff', daw: '#f7d154' }[k] || '#888';
    }

    UI.levels = function (l) {
        for (const [id, el] of stripEls) {
            const v = l[id] || 0;
            const bar = el.querySelector('.meter i');
            if (bar) {
                bar.style.width = Math.min(100, Math.sqrt(v) * 100) + '%';
                bar.classList.toggle('hot', v > 0.9);
            }
        }
        if (l.pos != null && S && S.studio.deck) { S.studio.deck.pos = l.pos; render.deckPos(); }
    };

    render.deck = function () {
        const d = S.studio.deck || { queue: [] };
        $('#deckTitle').textContent = d.track ? d.track.title : 'Nothing playing';
        $('#deckArtist').textContent = d.track
            ? [d.track.artist, d.track.requestedBy ? `requested by ${d.track.requestedBy}` : ''].filter(Boolean).join(' · ')
            : (d.queue.length ? 'Press ▶ to start the queue' : 'Queue something from the Library');
        $('#deckPlay').textContent = d.playing ? '❚❚' : '▶';
        const artEl = $('#deckArt');
        const want = d.track && d.track.id ? '/art/' + encodeURIComponent(d.track.id) : '';
        if (artEl.dataset.src !== want) {
            artEl.dataset.src = want;
            artEl.hidden = true;
            if (want) { artEl.onload = () => { artEl.hidden = false; }; artEl.onerror = () => { artEl.hidden = true; }; artEl.src = want; }
        }
        const pa = $('#deckPauseAfter');
        pa.classList.toggle('on', !!d.pauseAfter);
        pa.textContent = d.pauseAfter ? 'Will pause after this track' : 'Pause after this track';
        const sh = d.shuffle || {};
        $('#queueShuffle').classList.toggle('on', !!sh.on);
        $('#queueShuffle').textContent = sh.on ? '🔀 Shuffle: on' : '🔀 Shuffle';
        $('#shuffleHint').textContent = sh.on && sh.played ? `${sh.played} played this shuffle` : '';
        if ($('#deadAirOn') && S.studio.deadAir) $('#deadAirOn').checked = S.studio.deadAir.failover !== false;
        const af = d.autoFill || { mode: 'off' };
        if (document.activeElement !== $('#afMode')) $('#afMode').value = af.mode;
        $('#afList').hidden = af.mode !== 'playlist';
        $('#afShuffleWrap').hidden = af.mode !== 'playlist';
        $('#afShuffle').checked = af.shuffle !== false;
        if (af.mode === 'playlist' && !afLists) loadAfLists();
        else if (af.playlist && document.activeElement !== $('#afList')) $('#afList').value = af.playlist;
        paint($('#playedList'), (d.history || []).map(h => `
<li data-id="${esc(h.id)}"><span class="idx played-at">${new Date(h.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span><div class="li-main"><div class="li-title">${esc(h.title)}</div><div class="li-sub">${esc(h.artist)}${h.requestedBy ? ` · 🎵 ${esc(h.requestedBy)}` : ''}${h.auto ? ' · <span class="auto-tag">auto</span>' : ''}</div></div>
<div class="li-acts"><button class="btn btn-sm" data-act="again" title="Play it again next">Again</button><button class="btn btn-sm" data-act="add" title="Add to the bottom of the queue">+ Queue</button></div></li>`).join('')
            || '<li class="empty">Nothing played yet this session.</li>');
        const ad = S.autodj || {};
        const adRows = !S.live.on && (ad.title || ad.song) ? [{ title: ad.title || ad.song, artist: ad.title ? ad.artist : '', requestedBy: ad.requestedBy, note: ad.note, at: ad.startedAt, now: true }].concat(ad.recent || []) : [];
        $('#autodjPlayed').hidden = !adRows.length;
        paint($('#autodjList'), adRows.map(h => `
<li><span class="idx played-at">${h.now ? 'now' : h.at ? new Date(h.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}</span><div class="li-main"><div class="li-title">${esc(h.title)}</div><div class="li-sub">${esc(h.artist)}${h.requestedBy ? ` · 🎵 ${esc(h.requestedBy)}` : ''}${h.note ? ` — “${esc(h.note)}”` : ''}</div></div></li>`).join(''));
        const offAir = !S.live.on && !!S.config.station.chattable;
        $('#offAirChat').hidden = !offAir;
        if (!offAir && $('#offAirFrame').firstChild) { $('#offAirFrame').innerHTML = ''; $('#offAirToggle').textContent = 'Show it'; }
        const open = d.queue.filter(q => q.slot).length;
        $('#qCount').textContent = d.queue.length ? `(${d.queue.length})` : '';
        $('#reqBadge').textContent = open || '';
        render.deckPos();
        paint($('#queueList'), d.queue.map((t, i) => t.slot ? `
<li data-i="${i}" class="q-slot"><span class="idx">${i + 1}</span><div class="li-main"><div class="li-title">🎵 ${esc(t.text)}</div><div class="li-sub">Request from ${esc(t.requestedBy || 'a listener')} — not in the library yet</div></div>
<div class="li-acts"><button class="btn btn-sm btn-primary" data-act="fill">Fill</button><button class="btn btn-sm" data-act="up" title="Move up">↑</button><button class="btn btn-sm" data-act="rm" title="Remove">✕</button></div></li>` : `
<li data-i="${i}" class="${t.requestedBy ? 'q-req' : ''}${t.auto ? ' q-auto' : ''}"><span class="idx">${i + 1}</span><div class="li-main"><div class="li-title">${esc(t.title)}</div><div class="li-sub">${esc(t.artist)}${t.requestedBy ? ` · 🎵 requested by ${esc(t.requestedBy)}` : ''}${t.auto ? ' · <span class="auto-tag">auto</span>' : ''}</div></div>
<div class="li-acts"><button class="btn btn-sm" data-act="top" title="Play next">Next</button><button class="btn btn-sm" data-act="up" title="Move up">↑</button><button class="btn btn-sm" data-act="rm" title="Remove">✕</button></div></li>`).join('')
            || `<li class="empty">The queue is empty.${af.mode !== 'off' ? ' It will keep going by itself.' : ''}</li>`);
    };

    render.deckPos = function () {
        const d = S.studio.deck || {};
        $('#deckFill').style.width = d.dur ? Math.min(100, d.pos / d.dur * 100) + '%' : '0';
        $('#deckPos').textContent = fmtTime(d.pos);
        $('#deckDur').textContent = fmtTime(d.dur);
    };

    render.people = function () {
        const open = S.config.calls.open;
        const lb = $('#linesBtn');
        lb.textContent = open ? 'Close the lines' : 'Open the lines';
        lb.classList.toggle('on', open);
        $('#linesHint').textContent = open && !S.live.on ? 'Lines are open — listeners see the Call in button once you go live.' : '';
        const people = S.people || [];
        const groups = [
            ['onair', 'On air'], ['screen', 'Screening'], ['backstage', 'Backstage — co-hosts'], ['queued', 'In the queue']
        ];
        $('#privBtn').hidden = !people.some(p => p.state === 'screen');
        const waiting = people.filter(p => p.state === 'queued').length;
        const vmNew = (S.voicemail && S.voicemail.unheard) || 0;
        $('#callBadge').textContent = (waiting ? waiting : '') + (vmNew ? ` 📼${vmNew}` : '');
        const sig = S.voicemail ? `${S.voicemail.ready}|${S.voicemail.unheard}|${S.voicemail.pending}|${S.studioOnline}` : '';
        if (sig !== vmSig) { vmSig = sig; loadVm(); }

        const callersOnAir = people.filter(p => p.lane === 'caller' && p.state === 'onair').length;
        const card = (p) => {
            const lane = { host: 'DJ', cohost: 'Co-host', caller: 'Caller' }[p.lane];
            const acts = [];
            if (p.state === 'onair' || p.state === 'backstage') acts.push(['talk', '🎙 Talk']);
            if (p.state === 'onair') acts.push(['off', 'Off air']);
            else if (p.lane !== 'host') {
                // "On air" adds them to whoever is already talking; "Swap in" replaces the caller on air.
                acts.push(['onair', callersOnAir && p.lane === 'caller' ? 'Add to air' : 'On air']);
                if (callersOnAir && p.lane === 'caller') acts.push(['swap', 'Swap in']);
            }
            if (p.state === 'queued') acts.push(['screen', 'Screen'], ['front', 'To front']);
            if (p.state === 'screen') acts.push(['off', 'Back to queue']);
            if (p.lane === 'caller') acts.push(['promote', 'Make co-host']);
            acts.push(['mute', p.muted ? 'Unmute' : 'Mute'], ['drop', 'Hang up']);
            return `
<div class="person ${p.state}" data-id="${esc(p.id)}" style="--tag:${esc(p.color || '#888')}">
  <div class="person-head">
    <span class="lane">${lane}</span>
    <b class="person-name">${esc(p.name)}</b>
    ${p.selfMuted ? '<span class="pill">muted themselves</span>' : ''}${p.muted ? '<span class="pill">muted</span>' : ''}
    ${(S.studio.callRecs || []).includes(p.id) ? '<span class="pill pill-rec" title="This call is being recorded on its own">● rec</span>' : ''}
    ${p.reconnecting ? '<span class="pill pill-warn" title="Their connection dropped. Their place is held for a minute.">reconnecting…</span>'
      : p.away ? '<span class="pill pill-warn" title="Their phone paused the mic — they switched apps or locked the screen. It comes back when they return.">📵 switched away</span>' : ''}
    <span class="wait" data-since="${p.since}"></span>
  </div>
  ${p.topic ? `<div class="topic">“${esc(p.topic)}”</div>` : ''}
  <div class="meter"><i data-peer="${esc(p.id)}"></i></div>
  <div class="row wrap">${acts.map(([a, t]) => `<button class="btn btn-sm${a === 'onair' || a === 'swap' ? ' btn-air' : ''}${a === 'drop' ? ' btn-drop' : ''}${a === 'talk' && S.studio && S.studio.privateTo === p.id ? ' hot' : ''}" data-act="${a}"${a === 'talk' ? ' title="Hold to talk to them alone: you and they are off air while you hold it, and the music plays on"' : ''}>${t}</button>`).join('')}</div>
</div>`;
        };

        let html = '';
        for (const [st, title] of groups) {
            const list = people.filter(p => p.state === st);
            if (!list.length) continue;
            html += `<h3 class="group">${title} <span class="hint">${list.length}</span></h3>` + list.map(card).join('');
        }
        paint($('#people'), html || `<p class="empty">${open ? 'Lines are open. Nobody has called yet.' : 'Lines are closed. Co-hosts with a pass can still join.'}</p>`);
        tickWaits();
    };

    function tickWaits() { $$('#people .wait[data-since]').forEach(w => { w.textContent = fmtTime((Date.now() - +w.dataset.since) / 1000); }); }
    setInterval(tickWaits, 1000);

    UI.peerLevels = function (l) {
        $$('[data-peer]').forEach(i => { const v = l['peer-' + i.dataset.peer] || 0; i.style.width = Math.min(100, Math.sqrt(v) * 100) + '%'; });
    };

    render.pads = function () {
        const sfx = S.studio.sfx || { banks: [], bank: 0, playing: [] };
        const sel = $('#bankSel');
        const opts2 = sfx.banks.map((b, i) => `<option value="${i}">${esc(b.name)}</option>`).join('') + '<option value="new">+ New bank…</option>';
        if (sel.innerHTML !== opts2) sel.innerHTML = opts2;
        sel.value = String(sfx.bank);
        const bank = sfx.banks[sfx.bank] || { slots: [] };
        let html = '';
        for (let i = 0; i < PADS; i++) {
            const s = bank.slots[i] || {};
            const key = s.key || PAD_KEYS[i];
            html += `<button class="pad${s.file ? '' : ' empty'}${sfx.playing.includes(i) ? ' playing' : ''}" data-pad="${i}" style="--pad:${esc(s.color || '#2a2a3a')}">
<span class="pad-label">${esc(s.label || (s.file ? s.file : 'Empty'))}</span><kbd>${esc(key)}</kbd>${s.loop ? '<span class="pad-loop">loop</span>' : ''}</button>`;
        }
        paint($('#pads'), html);
    };

    /* The banner form follows the station's banner, unless someone is
       halfway through editing it here. */
    let bannerAt = -1;
    render.banner = function () {
        const b = S.config.banner;
        if (!b) return;
        $('#bannerState').textContent = b.on && (b.items || []).length ? '— on' : '— off';
        $('#bannerBy').textContent = b.at ? `Last set by ${b.by || 'someone'} at ${new Date(b.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : '';
        if (b.at === bannerAt || UI.bannerDirty) return;
        bannerAt = b.at;
        $('#bannerText').value = (b.items || []).join('\n');
        $('#bannerColor').value = b.color || 'amber';
        $('#bannerSpeed').value = b.speed || 'normal';
        $('#bannerFont').value = b.font || 'block';
        $('#bannerEffect').value = b.effect || 'none';
        $('#bannerCaps').checked = b.caps !== false;
        $('#bannerOn').checked = !!b.on;
        if ($('#bannerBox').open && UI.bannerPreview) UI.bannerPreview();
    };

    /* Current Events: the form follows the station's list, unless someone is editing it here. */
    let eventsAt = -1;
    render.events = function () {
        const e = S.config.events;
        if (!e) return;
        const n = (e.items || []).length;
        $('#eventsState').textContent = n ? '— ' + n + (n === 1 ? ' link' : ' links') : '— none';
        $('#eventsBy').textContent = e.at ? `Last set by ${e.by || 'someone'} at ${new Date(e.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : '';
        if (e.at === eventsAt || UI.eventsDirty) return;
        eventsAt = e.at;
        UI.eventsFill(e.items);
    };

    /* Emotes: the list in the Emotes box, and the chat drawn with them. */
    let emotesKey = null;
    render.emotes = function () {
        const map = S.emotes || {};
        const key = JSON.stringify(map);
        if (key === emotesKey) return;
        emotesKey = key;
        LT.setEmotes(map, '');
        const names = Object.keys(map);
        $('#emoteCount').textContent = names.length ? `(${names.length})` : '';
        paint($('#emoteList'), names.map(n => `
<div class="emote" data-name="${esc(n)}">${LT.emoteImg(n, 32)}<button type="button" class="emote-name" data-eact="rename" title="Rename">:${esc(n)}:</button><button type="button" class="btn btn-sm emote-x" data-eact="remove" title="Remove :${esc(n)}:" aria-label="Remove :${esc(n)}:">✕</button></div>`).join('')
            || '<p class="hint">No emotes yet.</p>');
        // Messages already on screen get their pictures too.
        $$('#chatLog .text').forEach(el => { el.innerHTML = LT.emoteHtml(el.innerHTML); });
    };

    render.chatMod = function () {
        const sel = $('#slowSel');
        if (document.activeElement !== sel) sel.value = String(S.config.chat.slowModeSec || 0);
    };

    /* =========================================================
       CHAT
       ========================================================= */
    let unread = 0;
    // A line with the date whenever the day changes, so every message can be placed without clicking anything.
    let chatDay = '';
    const dayOf = (ts) => new Date(ts).toDateString();
    function dayLabel(ts) {
        const d = new Date(ts), today = new Date(), y = new Date(today); y.setDate(today.getDate() - 1);
        const date = d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
        return d.toDateString() === today.toDateString() ? 'Today · ' + date : d.toDateString() === y.toDateString() ? 'Yesterday · ' + date : date;
    }
    UI.chatReset = function (msgs) {
        $('#chatLog').innerHTML = ''; chatDay = '';
        (msgs || []).forEach(m => UI.chatAdd(m, true));
        if (LT.stickToBottom) LT.stickToBottom($('#chatLog')).bottom();          // the newest at the bottom, in view
    };
    UI.chatAdd = function (m, quiet) {
        const log = $('#chatLog');
        const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
        if (m.ts && dayOf(m.ts) !== chatDay) {
            chatDay = dayOf(m.ts);
            const sep = document.createElement('li');
            sep.className = 'chat-day'; sep.textContent = dayLabel(m.ts);
            log.appendChild(sep);
        }
        const li = document.createElement('li');
        li.dataset.mid = m.id;
        li.className = 'msg msg--' + m.role;
        const t = new Date(m.ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
        const when = `<time class="msg-time" datetime="${new Date(m.ts).toISOString()}" title="${esc(new Date(m.ts).toLocaleString())}">${t}</time>`;
        const roleLabel = { host: 'DJ', cohost: 'co-host', caller: 'caller', request: 'request' }[m.role];
        // /me in italics; /roll and /fortune (the station's own: engine/chat-commands.js) in bold, in their colour.
        const lineHtml = (x) => {
            const h = LT.chatHtml ? LT.chatHtml(x.text) : esc(x.text);
            if (x.me) return '<i>' + h + '</i>';
            if (x.dice) return '<strong' + (/^#[0-9a-f]{6}$/i.test(x.tint || '') ? ' style="color:' + x.tint + '"' : '') + '>' + h + '</strong>';
            return h;
        };
        li.innerHTML = m.role === 'system'
            ? `${when}<span class="sys">${esc(m.text)}</span>`
            : `${when}<span class="who" style="color:${esc(m.color || 'inherit')}">${esc(m.name)}</span>${roleLabel ? `<span class="role">${roleLabel}</span>` : ''} <span class="text">${lineHtml(m)}</span>
${reqButton(m)}<span class="msg-acts"><button data-act="find" title="Find this in the library and queue it">♫</button><button data-act="pin" title="Pin">📌</button><button data-act="hide" title="Hide">✕</button></span>`;
        chatMsgs.set(m.id, m);
        if (chatMsgs.size > 400) chatMsgs.delete(chatMsgs.keys().next().value);
        log.appendChild(li);
        while (log.children.length > 420) log.firstChild.remove();            // (the date lines count too)
        while (log.firstChild && log.firstChild.classList.contains('chat-day') && log.firstChild.nextSibling && log.firstChild.nextSibling.classList.contains('chat-day')) log.firstChild.remove();
        // Trimmed from the top: the oldest line left still gets its date over it.
        const first = log.firstChild, m0 = first && !first.classList.contains('chat-day') && chatMsgs.get(first.dataset.mid);
        if (m0 && m0.ts) { const sep = document.createElement('li'); sep.className = 'chat-day'; sep.textContent = dayLabel(m0.ts); log.insertBefore(sep, first); }
        if (atBottom || quiet) log.scrollTop = log.scrollHeight;
        if (!quiet && document.body.dataset.panel !== 'chat') { unread++; $('#chatBadge').textContent = unread; }
    };
    function reqButton(m) {
        if (!m.req) return '';
        return m.req.slot
            ? ' <button class="btn btn-sm btn-primary req-act" data-act="find">Find &amp; fill</button>'
            : ' <button class="btn btn-sm req-act" data-act="reqnext">Play next</button>';
    }
    UI.chatHide = function (id) { const li = $(`[data-mid="${id}"]`); if (li) li.remove(); };
    let pinList = [];
    UI.chatPins = function (list) {
        pinList = list || [];
        const p = $('#pinned');
        p.innerHTML = pinList.map((x, i) => `
<div class="pin" data-pid="${esc(x.id)}">
  <div class="pin-body">📌 ${x.name ? `<b>${esc(x.name)}:</b> ` : ''}${LT.richText(x.text)}</div>
  <span class="pin-acts">${i > 0 ? '<button class="btn btn-sm" data-pact="up" title="Move up">↑</button>' : ''}${i < pinList.length - 1 ? '<button class="btn btn-sm" data-pact="down" title="Move down">↓</button>' : ''}<button class="btn btn-sm" data-pact="edit" title="Edit">✎</button><button class="btn btn-sm" data-pact="unpin" title="Unpin">✕</button></span>
</div>`).join('');
        $('#pinHint').textContent = pinList.length ? `${pinList.length} of 5 pinned — listeners see them above the chat` : '';
    };

    UI.onPass = (p) => UI.showPass(p);
    UI.state = () => S;
    UI.cmd = cmd;

    /* =========================================================
       ZOOM — Shift + mouse wheel (up bigger, down smaller). Over a
       panel: just that panel; anywhere else: the whole studio. So
       more fits (the bottom of the chat, say), and what you need
       can be bigger. Remembered on this computer; the badge it
       shows takes that one back to 100%.
       ========================================================= */
    const ZOOM_KEY = 'ltc.zoom', ZMIN = 0.5, ZMAX = 1.5;
    function zoomOf(id) { try { return Number(localStorage.getItem(id ? ZOOM_KEY + '.' + id : ZOOM_KEY)) || 1; } catch { return 1; } }
    function setZoom(id, z) {
        z = Math.round(Math.min(ZMAX, Math.max(ZMIN, z)) * 20) / 20;
        try { localStorage.setItem(id ? ZOOM_KEY + '.' + id : ZOOM_KEY, String(z)); } catch { /* full */ }
        applyZoom();
        return z;
    }
    function applyZoom() {
        const all = zoomOf('');
        document.documentElement.style.zoom = all === 1 ? '' : String(all);
        for (const p of PANELS) { const el = section(p.id), z = zoomOf(p.id); if (el) el.style.zoom = z === 1 ? '' : String(z); }
    }
    let zoomBadge = null, zoomHide = 0;
    function showZoom(id, z) {
        if (!zoomBadge) {
            zoomBadge = document.createElement('button');
            zoomBadge.type = 'button'; zoomBadge.className = 'zoom-badge';
            zoomBadge.onclick = () => showZoom(zoomBadge.dataset.id, setZoom(zoomBadge.dataset.id, 1));
            document.body.appendChild(zoomBadge);
        }
        const name = id ? (PANELS.find(p => p.id === id) || { name: id }).name : 'Everything';
        zoomBadge.dataset.id = id;
        zoomBadge.textContent = '🔍 ' + name + ' ' + Math.round(z * 100) + '%' + (z !== 1 ? ' — click for 100%' : '');
        zoomBadge.hidden = false;
        clearTimeout(zoomHide);
        zoomHide = setTimeout(() => { zoomBadge.hidden = true; }, 2500);
    }
    window.addEventListener('wheel', (e) => {
        if (!e.shiftKey || e.ctrlKey || e.metaKey) return;
        const d = e.deltaY || e.deltaX;                // some browsers turn Shift+wheel into a sideways scroll
        if (!d) return;
        e.preventDefault();
        const sec = e.target.closest && e.target.closest('section.panel[data-panel]'), id = sec ? sec.dataset.panel : '';
        showZoom(id, setZoom(id, zoomOf(id) + (d < 0 ? 0.05 : -0.05)));
    }, { passive: false });
    applyZoom();
})();
