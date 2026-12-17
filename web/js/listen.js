/* =============================================================
   LISTENER PAGE
   Play, the live light, chat, requests, and the call-in booth.
   Plain ES5 on purpose: this page has to run on a ten-year-old
   phone and inside any site that embeds it. No framework, no
   build, one request for the script.

   Two modes, switched by whether someone is live:

     LIVE      the station engine: its chat, requests into the
               DJ's queue, call-in, and what the studio played.
     OFF AIR   nobody is live (or the station PC is off): the
               hosting panel answers directly — AutoDJ song and
               history, requests the AutoDJ plays — and chat is
               the community's Chattable room.

   Served by the engine, or saved as one file ("standalone") and
   hosted anywhere; then window.LT_STATION says where the engine
   and the panel are, and the page works with the PC switched off.

   URL options (all optional):
     ?compact=1        just the light, the title and play
     ?theme=light      force light (default follows the device)
     ?stream=URL       stream to use if the station is unreachable
     ?pass=123456      open the co-host check-in with this code
     ?listen=1         start playing straight away
     ?look=amber       preview a look (classic teletext msdos win95 amber comic)
   ============================================================= */
(function () {
    'use strict';

    var LT = window.LT = window.LT || {};
    function $(id) { return document.getElementById(id); }
    function esc(s) {
        return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }
    function pref(k, d) { try { var v = localStorage.getItem('ltl.' + k); return v == null ? d : v; } catch (e) { return d; } }
    /** Your look in the Hall, if you've been: it goes with a call or a voicemail, for the speaker box. */
    function hallLook() { try { var l = JSON.parse(pref('hallLook', 'null')); return l && typeof l === 'object' ? l : null; } catch (e) { return null; } }
    function setPref(k, v) { try { localStorage.setItem('ltl.' + k, v); } catch (e) {} }
    function qs(k) { var m = new RegExp('[?&]' + k + '=([^&]*)').exec(location.search); return m ? decodeURIComponent(m[1].replace(/\+/g, ' ')) : ''; }
    function trim(s) { return String(s || '').replace(/^\s+|\s+$/g, ''); }
    function clock(ts) {
        var d = new Date(ts), h = d.getHours(), m = d.getMinutes();
        return (h % 12 || 12) + ':' + (m < 10 ? '0' : '') + m + (h < 12 ? ' am' : ' pm');
    }
    function getJSON(url, ok, fail) {
        var x = new XMLHttpRequest();
        x.open('GET', url);
        x.onload = function () {
            if (x.status < 200 || x.status >= 300) return fail && fail(x);
            var j;
            try { j = JSON.parse(x.responseText); } catch (e) { return fail && fail(x); }
            ok(j, x);
        };
        x.onerror = function () { fail && fail(x); };
        x.send();
    }

    /* ---------- the time ----------
       Song times come from the station's server. A computer whose clock
       is minutes out would show every song as not started yet (or long
       over), so the page goes by the web host's clock, read from the
       Date on its answers, and the computer's only between readings. */
    var clockSkew = 0;
    function serverNow() { return Date.now() + clockSkew; }
    function learnClock(x, sentAt) {
        var d = Date.parse((x && x.getResponseHeader && x.getResponseHeader('Date')) || '');
        if (isNaN(d)) return;
        // The Date is to the second (so +500 ms on average), at about halfway through the trip.
        clockSkew = d + 500 - (sentAt + Date.now()) / 2;
    }

    /* ---------- where things are ---------- */
    var CFG = window.LT_STATION || null;          // present only in the standalone file
    var ENGINE = CFG ? (CFG.engine || '') : '';   // '' = this page came from the engine itself
    var HAS_ENGINE = !CFG || !!CFG.engine;
    // A page on a static host learns where the studio is from a small JSON
    // file the engine re-publishes every time its address changes.
    var POINTER = (CFG && CFG.pointer) || '';
    var FIXED = (CFG && CFG.fixed) || {};         // station fields the host page keeps as its own
    var hooks = LT.hooks || {};
    var station = (CFG && CFG.station) || null;
    if (!station) { try { station = JSON.parse(pref('station', 'null')); } catch (e) { station = null; } }
    setStation(station || {});

    /** What the station calls its room and its video channel (station settings hallName, tvName). */
    function hallName() { return (station && station.hallName) || 'The Hall'; }
    function tvName() { return (station && station.tvName) || 'TV'; }
    function nameHall() {
        var b = document.getElementById('hallBtn');
        if (b) b.textContent = '🕺 ' + hallName();
    }

    function setStation(s) {
        station = s || {};
        for (var k in FIXED) if (FIXED.hasOwnProperty(k)) station[k] = FIXED[k];
        nameHall();
        showBanner();
        showTv();
        showEvents();
    }

    /* Current Events: links to projects and threads, set in the studio.
       The page hears 'selfcast:events' with [{ title, url, note }] whenever they change (LT.events). */
    var eventsKey;                   // no initialiser: setStation runs before this line does
    function showEvents() {
        var e = (station.events || []).filter(function (x) { return x && /^https?:\/\//i.test(x.url || ''); });
        var k = JSON.stringify(e);
        if (k === eventsKey) return;
        eventsKey = k;
        LT.events = e;
        emit('events', e);
    }

    /* The station's video stream (the video channel): the page hears 'selfcast:tv' with
       { live, videoId, title, replay } whenever it starts, stops or changes
       (replay: the video playing is a recording, not a live stream). */
    var tvKey;                       // no initialiser: setStation runs before this line does
    function showTv() {
        var t = station.tv && station.tv.live && station.tv.videoId ? { live: true, videoId: station.tv.videoId, title: station.tv.title || '', replay: !!station.tv.replay } : { live: false, videoId: '', title: '', replay: false };
        var k = JSON.stringify(t);
        if (k === tvKey) return;
        tvKey = k;
        LT.tv = t;
        emit('tv', t);
    }

    /* The LED sign: drawn here if the page has a #ledBanner and led-banner.js;
       either way the page hears about it ('selfcast:banner'). */
    var sign, bannerKey;             // no initialisers: setStation runs before this line does
    function showBanner() {
        var b = station.banner || null;
        // Shortcuts (%current, %pin1 …) filled in with what this page knows right now.
        if (b && LT.bannerFill) b = { on: b.on, color: b.color, speed: b.speed, font: b.font, effect: b.effect, caps: b.caps, items: LT.bannerFill(b.items, bannerVars()) };
        signNow = b;                      // for the Hall's ticker
        var k = JSON.stringify(b);
        if (k === bannerKey) return;
        bannerKey = k;
        if (!sign && LT.LedBanner && document.getElementById('ledBanner')) sign = LT.LedBanner(document.getElementById('ledBanner'));
        if (sign) sign.set(b);
        emit('banner', b);
    }

    var pinList, lastCount, signNow = null;          // filled in later; showBanner can run before they are
    function bannerVars() {
        var live = isLive(), a = live ? null : autodj();
        var np = live ? (status && status.nowPlaying) : (a && a.current);
        var v = {
            current: np ? [np.artist, np.title].filter(Boolean).join(' — ') : '',
            artist: (np && np.artist) || '', title: (np && np.title) || '',
            dj: live ? (status.dj || '') : 'AutoDJ',
            show: live ? (status.show || '') : '',
            listeners: typeof lastCount === 'number' ? lastCount : '',
            station: station.name || '',
            time: clock(Date.now())
        };
        var pl = pinList || [];
        for (var i = 0; i < 5; i++) v['pin' + (i + 1)] = pl[i] ? (LT.bannerPlain ? LT.bannerPlain(pl[i].text) : pl[i].text) : '';
        return v;
    }
    setInterval(function () { if (station.banner && /%time/i.test((station.banner.items || []).join(' '))) showBanner(); }, 20000);

    /** Tell the host page what happened (it may ignore all of it). */
    function emit(name, detail) {
        try { document.dispatchEvent(new CustomEvent('selfcast:' + name, { detail: detail })); } catch (e) {}
    }

    var status = null;            // last status from the engine
    var engineUp = false;
    var panelNow = null;          // off-air info fetched straight from the panel
    var panelLiveDj = '';         // the panel says this DJ is on the stream (before the studio answers)
    var ws = null, wsWait = 1000;
    var audio = $('audio');
    var playing = false, wasPlayingBeforeCall = false;
    var call = null;
    var myName = pref('name', '');
    /* Newcomers chat straight away as Anonymous#NNNN (kept for next time)
       until they pick a name. Roll repeating digits and the page notices. */
    var rolledName = false;
    if (!myName) {
        myName = 'Anonymous#' + ('000' + Math.floor(Math.random() * 10000)).slice(-4);
        setPref('name', myName);
        setPref('nameAuto', '1');
        rolledName = true;
    }
    function nameIsRolled() { return pref('nameAuto', '') === '1'; }
    /** 'dubs', 'trips' or 'quads' for a number ending in repeating digits, else ''. */
    function repeats(n) {
        var m = /(\d)\1+$/.exec(n);
        return m ? ['', '', 'dubs', 'trips', 'quads'][m[0].length] : '';
    }
    var myColor = pref('color', '');          // name colour in chat and the Hall ('' = the usual)
    var pendingPassCall = false;
    var shownMode = '';

    /* ---------- look ---------- */
    if (qs('compact')) document.body.className += ' compact';
    if (qs('theme')) document.documentElement.setAttribute('data-theme', qs('theme'));
    if (window.self !== window.top) document.body.className += ' embedded';

    /* The station's look (web/css/listen.css LOOKS): body.look-<id>, with its two colours for Classic. */
    var LOOKS = ['classic', 'teletext', 'msdos', 'win95', 'amber', 'comic'];
    var shownLook = '';
    function applyLook(st) {
        var want = qs('look') || st.look || 'classic';
        if (LOOKS.indexOf(want) < 0) want = 'classic';
        var hex = /^#[0-9a-f]{6}$/i;
        if (hex.test(st.accent || '')) document.body.style.setProperty('--a1', st.accent);
        if (hex.test(st.autoAccent || '')) document.body.style.setProperty('--a2', st.autoAccent);
        if (want === shownLook) return;
        document.body.className = document.body.className.replace(/(^|\s)look(-\w+)?(?=\s|$)/g, '') + ' look look-' + want;
        shownLook = want;
        var meta = document.querySelector('meta[name=theme-color]');
        if (meta) meta.setAttribute('content', { classic: '#ffc4d4', teletext: '#000000', msdos: '#0000aa', win95: '#008080', amber: '#120a00', comic: '#fffbe6' }[want]);
    }

    function isLive() { return engineUp && status && status.live; }

    /* =========================================================
       ENGINE CONNECTION
       ========================================================= */
    function wsUrl() {
        if (ENGINE) return ENGINE.replace(/^http/, 'ws') + '/ws';
        return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
    }

    var retryT = null;
    function connect() {
        retryT = null;
        if (ws || !HAS_ENGINE || !window.WebSocket) return;
        try { ws = new WebSocket(wsUrl()); } catch (e) { ws = null; return retry(); }
        ws.onopen = function () {
            wsWait = 1000;
            if (myName) send({ t: 'hello', name: myName, color: myColor });
            // Back after a drop in the middle of a call: pick it up again.
            if (call && call.token) send({ t: 'resume', token: call.token });
            send({ t: 'hall-tv-get' });             // the video channel video requests: on or off (engine/tv-requests.js)
            hallEmit('connected');
        };
        ws.onmessage = function (e) { var m; try { m = JSON.parse(e.data); } catch (x) { return; } onMessage(m); };
        ws.onclose = function () {
            ws = null;
            if (engineUp) { engineUp = false; render(); }
            // A call is held for a minute on the studio side; get back quickly.
            if (call) { showBooth('Reconnecting to the studio… stay on this page.'); wsWait = 1000; }
            retry();
        };
    }
    function retry() {
        if (retryT || !HAS_ENGINE) return;
        retryT = setTimeout(connect, wsWait);
        // Capped low: a show can start any minute, and a failed try costs nothing.
        wsWait = Math.min(wsWait * 2, 8000);
    }

    /** Something says the studio may be there now: look straight away. */
    function findStudioNow() {
        if (engineUp) return;
        if (POINTER) loadPointer();
        if (HAS_ENGINE && !ws) {
            if (retryT) { clearTimeout(retryT); retryT = null; }
            wsWait = 1000;
            connect();
        }
    }

    /** Where is the studio right now? ('' = the PC is off.) */
    function loadPointer(then) {
        if (!POINTER) { if (then) then(); return; }
        var sentAt = Date.now();
        getJSON(POINTER + (POINTER.indexOf('?') < 0 ? '?' : '&') + 't=' + Date.now(), function (j, x) {
            learnClock(x, sentAt);
            var e = String((j && j.engine) || '').replace(/\/+$/, '');
            if (j && j.station && !engineUp) { setStation(j.station); render(); }
            if (j && j.hall) noteHall(j.hall);
            if (e !== ENGINE) {
                ENGINE = e; HAS_ENGINE = !!e; wsWait = 1000;
                if (retryT) { clearTimeout(retryT); retryT = null; }
                if (ws) { try { ws.close(); } catch (x) {} }     // onclose reconnects to the new address
                else connect();
            }
            if (then) then();
        }, function () { if (then) then(); });
    }

    function send(o) { if (ws && ws.readyState === 1) { ws.send(JSON.stringify(o)); return true; } return false; }

    function onMessage(m) {
        switch (m.t) {
            case 'welcome':
                if (ignored().length) send({ t: 'ignore', names: ignored() });
                if (m.hall) noteHall(m.hall);
                resetChat(m.chat);
                hallEmit('chat', { reset: m.chat || [] });
                if (m.pins) { gotPins = true; pins(m.pins); }
                if (m.role === 'cohost' && pendingPassCall) { pendingPassCall = false; startCall(true); }
                break;
            case 'status':
                status = m;
                engineUp = true;
                setEmotes(m.emotes);
                if (m.station) { setStation(m.station); setPref('station', JSON.stringify(station)); }
                render();
                break;
            case 'chat':
                addChat(m.msg); emit('chat', m.msg); hallEmit('chat', { add: m.msg });
                if (chatSound && m.msg && m.msg.role !== 'system' && m.msg.name !== myName && LT.chime) LT.chime();      // 🔔 on: a chime for others' messages
                break;
            case 'chat-hide': chatKept = chatKept.filter(function (x) { return x.id !== m.id; }); var li = document.querySelector('[data-mid="' + m.id + '"]'); if (li) li.parentNode.removeChild(li); hallEmit('chat', { hide: m.id }); break;
            case 'chat-pins': gotPins = true; pins(m.pins); break;
            case 'chat-pin': if (!gotPins) pins(m.msg ? [m.msg] : []); break;
            case 'ignore': setPref('ignore', JSON.stringify(m.names || [])); break;
            case 'named': myName = m.name; if (m.nick) setPref('name', m.name); paintNameBtn(); break;      // nick: /nick (engine/chat-commands.js)
            case 'call': onCall(m); break;
            case 'rtc': if (call) call.onRtc(m.data); break;
            case 'rtc-restart': if (call && call.pc) call.restart(); break;
            case 'resumed-call': if (call) { call.restart(); toast('Back on the line.'); } break;
            default: if (typeof m.t === 'string' && m.t.indexOf('hall-') === 0) { tvMsg(m); hallEmit('hall', m); } break;
            case 'error': toast(m.message); pendingPassCall = false; if (tvBusy) tvDone(); break;
            case 'requested': toast(m.bumped ? '“' + m.title + '” was already queued — it’s now up next.' : m.queued ? '“' + m.title + '” is in the queue.' : 'Request sent — the DJ will try to find it.'); break;
        }
    }

    /* =========================================================
       THE PANEL — straight from the hosting service, for when
       the engine is not there to ask
       ========================================================= */
    function panel() { return station.panel || null; }

    // Station IDs carry only raw metadata: "DJ: artist - title - album".
    function panelSong(r) {
        var meta = String(r.metadata || '');
        if (r.dj_name && meta.indexOf(r.dj_name + ':') === 0) meta = meta.slice(r.dj_name.length + 1);
        var parts = meta.split(' - ').map(trim);
        var req = splitRequest(r.title || parts[1] || parts[2] || parts[0] || 'Unknown');
        return { title: req.title, artist: r.author || (parts.length > 1 ? parts[0] : ''),
                 requestedBy: req.by, note: req.note,
                 at: r.ts || 0, length: r.length || 0, img: r.img_medium_url || r.img_url || '', id: r.all_music_id || 0,
                 // AutoDJ rows carry a library id and a length (and AutoDJ's own "DJ" name);
                 // a live DJ's rows carry neither.
                 live: !!(r.dj_name && !r.all_music_id && !r.jingle_id && !r.length), dj: r.dj_name || '' };
    }

    // The panel writes "[Requested by NAME: MESSAGE]" into the title (colon and all).
    function splitRequest(title) {
        var m = /^(.*?)\s*\[Requested by ([^\]:]*?)\s*(?::\s*([^\]]*?))?\s*\]\s*$/i.exec(String(title || ''));
        if (!m) return { title: String(title || ''), by: '', note: '' };
        return { title: m[1] || String(title), by: trim(m[2]), note: trim(m[3] || '') };
    }

    function artUrl(p) { return p ? (/^https?:/.test(p) ? p : ENGINE + p) : ''; }

    function pollPanel() {
        setTimeout(pollPanel, 20000);
        pollNow();
    }
    function pollNow() {
        var p = panel();
        // With the engine up it already polls the panel for everyone.
        if (!p || engineUp) return;
        var api = String(p.api).replace(/\/+$/, ''), sid = p.server || 1;
        getJSON(api + '/history/?limit=6&offset=0&server=' + sid, function (j) {
            var rows = (j.results || []).map(panelSong);
            panelNow = panelNow || {};
            panelNow.current = rows[0] || null;
            panelNow.recent = rows.slice(1, 6);
            // A DJ is on the stream. Say so now, and go and find the studio
            // rather than waiting for the next scheduled look.
            var top = rows[0], was = panelLiveDj;
            panelLiveDj = top && top.live && serverNow() - top.at < 3 * 3600e3 ? top.dj : '';
            if (panelLiveDj && !was) findStudioNow();
            render();
        });
        getJSON(api + '/channels/?server=' + sid, function (j) {
            if (!j || !j.length) return;
            panelNow = panelNow || {};
            panelNow.listeners = j.reduce(function (n, c) { return n + (Number(c.listeners_current) || 0); }, 0);
            render();
        });
    }

    /** What AutoDJ is doing, from whichever source is available. */
    function autodj() {
        if (engineUp && status && status.autodj && (status.autodj.title || status.autodj.song)) {
            var a = status.autodj;
            return { current: { title: a.title || a.song, artist: a.title ? a.artist : '', img: a.img || '', requestedBy: a.requestedBy || '', note: a.note || '',
                                at: a.startedAt || 0, length: a.length || 0, id: a.musicId || 0 },
                     recent: a.recent || [], listeners: a.listeners };
        }
        if (panelNow) return { current: panelNow.current, recent: panelNow.recent || [], listeners: panelNow.listeners };
        return null;
    }

    /* =========================================================
       RENDER
       ========================================================= */
    function render() {
        var live = isLive();
        var st = station;
        var a = live ? null : autodj();
        // The panel can see a DJ on the stream before the studio answers (or when
        // they broadcast with something else): the light says so meanwhile.
        var hint = !live && !engineUp ? panelLiveDj : '';
        var onAir = live || !!hint, who = live ? status.dj : hint;
        // Nobody live and nothing playing: the station says so (it plays its own music, and
        // either has none to play or its computer is off). A panel's AutoDJ plays without it.
        var offline = !onAir && (engineUp ? !!(status && status.offAir) : st.autodj === 'station');
        if (offline) a = null;
        document.title = (onAir ? '● LIVE — ' : '') + (st.name || 'Radio');
        $('stName').textContent = st.name || 'Radio';
        applyLook(st);

        var light = $('light');
        light.className = 'light ' + (onAir ? 'is-live' : offline ? 'is-off' : 'is-auto');
        light.style.background = onAir ? (st.accent || '#ff3d6e') : offline ? '#666' : (st.autoAccent || '#4ecdff');
        light.style.color = light.style.background;
        $('state').textContent = onAir ? 'Live' + (who ? ' with ' + who : '') : offline ? 'Offline' : 'AutoDJ';
        $('state').style.color = onAir ? (st.accent || '') : '';

        var main = '', sub = '', img = '';
        if (live) {
            main = status.show || (status.dj ? status.dj + ' is on the air' : 'On the air');
            if (status.nowPlaying) {
                sub = '♪ ' + [status.nowPlaying.artist, status.nowPlaying.title].filter(Boolean).join(' — ') + credit(status.nowPlaying);
                img = artUrl(status.nowPlaying.art);
            }
        } else if (offline) {
            main = (st.name || 'The station') + ' is currently offline';
        } else if (a && a.current) {
            main = a.current.title;
            sub = a.current.artist + credit(a.current);
            img = a.current.img;
        } else {
            main = st.tagline || (st.name ? 'Music around the clock' : 'The station is resting.');
        }
        $('nowMain').textContent = main;
        $('nowSub').textContent = sub;
        var art = $('art');
        if (img) { if (art.getAttribute('src') !== img) art.src = img; art.hidden = false; }
        else art.hidden = true;

        renderTrackExtras(live ? null : (a && a.current));
        renderSkip(live ? null : (a && a.current));

        var on = live ? (status.onAir || []).filter(function (p) { return p.lane !== 'host'; }) : [];
        $('onAir').innerHTML = on.length ? 'On the line: ' + on.map(function (p) {
            return '<b style="color:' + esc(p.color) + '">' + esc(p.name) + '</b>';
        }).join(', ') : '';

        var n = live ? status.listeners : (a && typeof a.listeners === 'number' ? a.listeners : (status ? status.listeners : null));
        $('count').textContent = typeof n === 'number' && !offline ? n + ' listening' : '';

        // The last show handed its listeners on to another station in the network.
        var ho = !onAir && status && status.handoff, hoEl = $('handoff');
        if (ho && /^https?:\/\//.test(ho.url)) {
            hoEl.href = ho.url;
            hoEl.textContent = 'The show is over. Head over to ' + ho.name + '? →';
            hoEl.hidden = false;
        } else hoEl.hidden = true;
        lastCount = n;

        renderPlayed(live ? (status.history || []) : (a ? a.recent : []));

        // Buttons
        $('callBtn').hidden = !(live && status.callsOpen && LT.callSupported && LT.callSupported()) || !!call;
        $('reqBtn').hidden = !(requestMode() || tvOn());
        $('codeBtn').hidden = !engineUp;
        // Voicemail needs the station PC on (live or not); off, the button goes away.
        $('vmBtn').hidden = !(engineUp && status.voicemail) || !!call;
        // The Hall lives on the station's PC: only while it's on.
        if ($('hallBtn')) $('hallBtn').hidden = !engineUp;

        renderChatMode();

        if ('mediaSession' in navigator && window.MediaMetadata) {
            try { navigator.mediaSession.metadata = new MediaMetadata({ title: main, artist: sub || st.name || '' }); } catch (e) {}
        }
        showBanner();                // %current and friends follow the song
        emit('status', { live: !!live, onAir: onAir, engineUp: engineUp, requests: requestMode(), calls: !$('callBtn').hidden, dj: who || '' });
        if (hallCore) hallEmit('state', hallCore.state);
        if (typeof paintHallBar === 'function') paintHallBar();
    }

    /* =========================================================
       AUTODJ EXTRAS — how far into the song, and votes
       (the hosting panel's own: the same calls its widget makes)
       ========================================================= */
    var progSong = null;
    function renderTrackExtras(cur) {
        progSong = cur && cur.at && cur.length > 0 ? cur : null;
        tickProgress();
        var box = $('vote');
        if (!box) return;
        var id = cur && cur.id && panel() ? String(cur.id) : '';
        box.hidden = !id;
        if (!id || box.getAttribute('data-id') === id) return;
        box.setAttribute('data-id', id);
        box.className = 'vote' + (hasVoted(id) ? ' done' : '');
        box.innerHTML = '<button type="button" data-v="like" title="I like this one">👍 <span></span></button>' +
            '<button type="button" data-v="dislike" title="Not for me">👎 <span></span></button>';
    }

    function tickProgress() {
        var box = $('prog');
        if (!box) return;
        if (!progSong || isLive()) { box.hidden = true; return; }
        // Still "not started" by our reckoning: the clock here is behind. Count from now.
        if (progSong.at > serverNow() + 2000) clockSkew = progSong.at - Date.now();
        var len = progSong.length, t = Math.max(0, Math.min(len, serverNow() - progSong.at));
        box.hidden = false;
        box.querySelector('i').style.width = (t / len * 100).toFixed(1) + '%';
        box.querySelector('span').textContent = mmss(t / 1000) + ' / ' + mmss(len / 1000);
        // The song should be over: ask what is on now instead of waiting.
        if (serverNow() - progSong.at > len + 4000) { progSong = null; if (!engineUp) pollNow(); }
    }
    setInterval(tickProgress, 1000);

    function votedList() { try { return JSON.parse(pref('voted', '[]')) || []; } catch (e) { return []; } }
    function hasVoted(id) { return votedList().indexOf(String(id)) >= 0; }
    function rememberVote(id) { var l = votedList(); l.push(String(id)); setPref('voted', JSON.stringify(l.slice(-60))); }

    if ($('vote')) $('vote').onclick = function (e) {
        var b = e.target.closest ? e.target.closest('button') : null;
        var box = $('vote'), id = box.getAttribute('data-id'), p = panel();
        if (!b || !id || !p) return;
        if (hasVoted(id)) { toast('You already voted for this one.'); return; }
        var x = new XMLHttpRequest();
        x.open('POST', String(p.api).replace(/\/+$/, '') + '/music/' + encodeURIComponent(id) + '/' + b.getAttribute('data-v') + '/');
        x.onload = function () {
            var d = {}; try { d = JSON.parse(x.responseText); } catch (er) {}
            if (x.status >= 200 && x.status < 300) {
                rememberVote(id);
                if (box.getAttribute('data-id') !== id) return;
                box.className = 'vote done';
                var s = box.querySelectorAll('span');
                if (typeof d.up === 'number') s[0].textContent = d.up;
                if (typeof d.down === 'number') s[1].textContent = d.down;
                toast(b.getAttribute('data-v') === 'like' ? 'Thanks — vote counted.' : 'Noted — vote counted.');
            } else if (d.result === 'already_voted') { rememberVote(id); box.className = 'vote done'; toast('You already voted for this one.'); }
            else toast('The vote did not go through.');
        };
        x.onerror = function () { toast('Could not reach the station to vote.'); };
        x.send();
    };

    /* =========================================================
       SKIP VOTES — when more than half of the people listening
       press ⏭, the station's PC skips the AutoDJ song. A bar under
       the player shows everyone how close a vote is.
       ========================================================= */
    var skipNow = null;           // { id, votes, needed, listeners, skipped } while a vote is possible
    function skipVoter() {
        var k = pref('voter', '');
        if (!/^[\w-]{12,80}$/.test(k)) {
            var a = new Uint8Array(16); (window.crypto || window.msCrypto).getRandomValues(a);
            k = 'web-' + Array.prototype.map.call(a, function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
            setPref('voter', k);
        }
        return k;
    }
    function skippedList() { try { return JSON.parse(pref('skipVoted', '[]')) || []; } catch (e) { return []; } }
    function hasSkipped(id) { return skippedList().indexOf(String(id)) >= 0; }
    function skipParts() {
        var vote = $('vote');
        if (!vote) return null;
        var btn = $('skipBtn');
        if (!btn) {
            if (!document.getElementById('skipCss')) {
                var css = document.createElement('style'); css.id = 'skipCss';
                css.textContent = '.skipbar{display:flex;align-items:center;gap:8px;font-size:.85em;margin:4px 0 0}.skipbar[hidden],#skipWrap[hidden]{display:none}' +
                    '.skipbar b{flex:1;min-width:40px;height:4px;border-radius:2px;background:rgba(127,127,127,.3);overflow:hidden}' +
                    '.skipbar i{display:block;height:100%;width:0;background:currentColor;transition:width .3s}';
                document.head.appendChild(css);
            }
            // In a box like the 👍/👎 one, so it takes the page's own look for those.
            var wrap = document.createElement('div');
            wrap.className = 'vote'; wrap.id = 'skipWrap'; wrap.hidden = true;
            btn = document.createElement('button');
            btn.type = 'button'; btn.id = 'skipBtn'; btn.textContent = '⏭';
            btn.title = 'Vote to skip this song (more than half of the listeners skips it)';
            wrap.appendChild(btn);
            vote.parentNode.insertBefore(wrap, vote.nextSibling);
            var bar = document.createElement('div');
            bar.id = 'skipBar'; bar.className = 'skipbar'; bar.hidden = true;
            bar.innerHTML = '<span></span><b><i></i></b>';
            vote.parentNode.parentNode.insertBefore(bar, vote.parentNode.nextSibling);
            btn.onclick = skipVote;
        }
        return { wrap: $('skipWrap'), bar: $('skipBar') };
    }
    function renderSkip(cur) {
        var sk = engineUp && status && status.skip;
        skipNow = sk && sk.on && cur && cur.id && sk.musicId === cur.id ? { id: cur.id, votes: sk.votes, needed: sk.needed, listeners: sk.listeners, skipped: !!sk.skipped } : null;
        var p = skipParts();
        if (!p) return;
        p.wrap.hidden = !skipNow || skipNow.skipped;
        p.wrap.className = 'vote' + (skipNow && hasSkipped(skipNow.id) ? ' done' : '');
        p.bar.hidden = !skipNow || (!skipNow.votes && !skipNow.skipped);
        if (p.bar.hidden) return;
        p.bar.querySelector('span').textContent = skipNow.skipped ? '⏭ Skipped by vote' : '⏭ Skip vote: ' + skipNow.votes + ' of ' + skipNow.needed;
        p.bar.querySelector('i').style.width = Math.min(100, Math.round((skipNow.skipped ? 1 : skipNow.votes / Math.max(1, skipNow.needed)) * 100)) + '%';
        p.bar.title = skipNow.skipped ? 'Listeners voted this song off.' : skipNow.votes + ' of the ' + skipNow.needed + ' votes needed (more than half of the ' + skipNow.listeners + ' listening). Press ⏭ to join.';
    }
    function skipVote() {
        var s = skipNow;
        if (!s) return;
        if (hasSkipped(s.id)) { toast('You’ve voted to skip this one.'); return; }
        var x = new XMLHttpRequest();
        x.open('POST', ENGINE + '/api/skip');
        x.setRequestHeader('Content-Type', 'text/plain');
        x.onload = function () {
            var d = {}; try { d = JSON.parse(x.responseText); } catch (er) {}
            if (d.error) { toast(d.error); return; }
            var l = skippedList(); l.push(String(s.id)); setPref('skipVoted', JSON.stringify(l.slice(-60)));
            if (status && d.on) status.skip = d;
            toast(d.skipped ? 'Skipped. ⏭' : 'Vote counted: ' + d.votes + ' of ' + d.needed + ' to skip.');
            render();
        };
        x.onerror = function () { toast('Could not reach the station to vote.'); };
        x.send(JSON.stringify({ voter: skipVoter(), musicId: s.id }));
    }

    function credit(t) {
        if (!t || !t.requestedBy) return '';
        return ' · requested by ' + t.requestedBy + (t.note ? ' (“' + t.note + '”)' : '');
    }

    function renderPlayed(list) {
        list = (list || []).slice(0, 5);
        $('playedBox').hidden = !list.length;
        $('played').innerHTML = list.map(function (h) {
            var pic = artUrl(h.art || h.img);
            return '<li>' + (pic ? '<img class="thumb" loading="lazy" alt="" src="' + esc(pic) + '">' : '<span class="thumb"></span>') +
                '<span class="what"><b>' + esc(h.title) + '</b>' + (h.artist ? ' — ' + esc(h.artist) : '') +
                (h.requestedBy ? ' <span class="tag">🎵 ' + esc(h.requestedBy) + '</span>' : '') + '</span>' +
                '<span class="when">' + (h.at ? clock(h.at) : '') + '</span></li>';
        }).join('');
    }

    /* =========================================================
       CHAT — the station's own whenever the studio PC is on (live
       or AutoDJ); Chattable only while it's off
       ========================================================= */
    function renderChatMode() {
        var room = station.chattable;
        var mode = engineUp ? 'station' : room ? 'chattable' : 'none';
        if (mode === shownMode) return;
        shownMode = mode;
        $('chatBox').hidden = mode !== 'station';
        $('offChat').hidden = mode !== 'chattable';
        if (mode === 'chattable' && !$('offChat').firstChild) {
            // Built only when first needed: a listener who never sees
            // the off-air chat never loads it.
            $('offChat').innerHTML = '<iframe class="chattable" title="Chat" loading="lazy" src="https://iframe.chat/embed?chat=' +
                encodeURIComponent(room) + '"></iframe>';
            // Chattable's settings button (⚙) crashes unless the page around it has
            // sent a stylesheet, so send an empty one on every load. This listener
            // is added first, so a host page's own stylesheet still arrives after it.
            var cf = $('offChat').firstChild;
            cf.addEventListener('load', function () { try { cf.contentWindow.postMessage('/* SelfCast Studio */', 'https://iframe.chat'); } catch (e) {} });
            emit('chattable', $('offChat').firstChild);       // the host page may want to style it
        } else if (mode === 'chattable' && $('offChat').firstChild) {
            // Back after the studio PC was on. Chattable sizes itself when it loads, and while it
            // was hidden its window had no size at all: load it again so it fits.
            var f = $('offChat').firstChild;
            f.src = f.src;
        }
        emit('chatmode', mode);
    }

    // The station's picture emotes: when the list changes, draw the chat again with them.
    var emotesKey = '';
    function setEmotes(map) {
        if (!LT.setEmotes) return;
        var key = ENGINE + JSON.stringify(map || {});      // a new address for the studio PC means new links
        if (key === emotesKey) return;
        emotesKey = key;
        LT.setEmotes(map, ENGINE);
        resetChat(chatKept.slice());
    }

    // The recent conversation, for the Hall when it opens.
    var chatKept = [];
    /** Whose messages you've hidden (/ignore, engine/chat-commands.js), lower case. */
    function ignored() { try { var a = JSON.parse(pref('ignore', '[]')); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
    /** A line's words: /me in italics; /roll and /fortune (the station's own) in bold, in their colour. */
    function lineHtml(m) {
        var h = LT.chatHtml ? LT.chatHtml(m.text) : esc(m.text);
        if (m.me) return '<i>' + h + '</i>';
        if (m.dice) return '<strong' + (/^#[0-9a-f]{6}$/i.test(m.tint || '') ? ' style="color:' + m.tint + '"' : '') + '>' + h + '</strong>';
        return h;
    }
    LT.lineHtml = lineHtml;                     // the Hall's chat too (web/hall/hall.js)
    function resetChat(list) {
        $('log').innerHTML = ''; chatKept = []; chatDay = '';
        list = (list || []).filter(function (x) { return ignored().indexOf(String(x.name || '').toLowerCase()) < 0; });
        for (var i = 0; i < list.length; i++) addChat(list[i]);
        if (LT.stickToBottom) LT.stickToBottom($('log')).bottom();               // the newest at the bottom, in view
    }
    // Each message shows its time, and a date line goes in whenever the day changes (as in the console).
    var chatDay = '';
    function dayLabel(ts) {
        var d = new Date(ts), today = new Date(), y = new Date(today.getTime()); y.setDate(today.getDate() - 1);
        var date = d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric' });
        return d.toDateString() === today.toDateString() ? 'Today · ' + date : d.toDateString() === y.toDateString() ? 'Yesterday · ' + date : date;
    }
    function daySep(ts) {
        var sep = document.createElement('li');
        sep.className = 'chat-day';
        sep.setAttribute('data-ts', ts);
        sep.textContent = dayLabel(ts);
        return sep;
    }
    // Every date line sticks to the top, so they'd pile up there: once the next day's line
    // reaches the top, the one before it steps aside.
    var dayWatch = false;
    function stackDays() {
        var log = $('log'); if (!log) return;
        if (!dayWatch) { dayWatch = true; log.addEventListener('scroll', stackDays, { passive: true }); }
        var seps = log.querySelectorAll('.chat-day'), top = log.getBoundingClientRect().top;
        for (var i = 0; i < seps.length; i++) {
            var next = seps[i + 1], prev = next && next.previousElementSibling;
            var reached = prev && prev.getBoundingClientRect().bottom < top + seps[i].offsetHeight + 12;
            seps[i].classList.toggle('chat-day--under', !!reached);
        }
    }
    function addChat(m) {
        chatKept.push(m); if (chatKept.length > 150) chatKept.shift();
        var log = $('log');
        var atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
        if (m.ts && new Date(m.ts).toDateString() !== chatDay) {
            chatDay = new Date(m.ts).toDateString();
            log.appendChild(daySep(m.ts));
        }
        var li = document.createElement('li');
        li.setAttribute('data-mid', m.id);
        if (m.ts) li.setAttribute('data-ts', m.ts);
        li.className = 'msg msg--' + m.role;
        var when = m.ts ? '<time class="msg-time" datetime="' + new Date(m.ts).toISOString() + '" title="' + esc(new Date(m.ts).toLocaleString()) + '">' +
            new Date(m.ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + '</time>' : '';
        if (m.role === 'system') li.innerHTML = when + '<span class="sys">' + esc(m.text) + '</span>';
        else li.innerHTML = when + '<b style="color:' + esc(m.color || '') + '">' + esc(m.name) + '</b>' +
            (m.role === 'host' || m.role === 'cohost' ? '<span class="tag">' + (m.role === 'host' ? 'DJ' : 'co-host') + '</span>' : '') +
            (m.role === 'request' ? '<span class="tag">request</span>' : '') + ' ' + lineHtml(m);
        log.appendChild(li);
        while (log.children.length > 160) log.removeChild(log.firstChild);       // (the date lines count too)
        // Trimmed from the top: the oldest message left still gets its date over it.
        var first = log.firstChild;
        if (first && first.className.indexOf('chat-day') < 0 && first.getAttribute('data-ts')) log.insertBefore(daySep(+first.getAttribute('data-ts')), first);
        if (atBottom) log.scrollTop = log.scrollHeight;
        stackDays();
    }
    var gotPins = false;
    function pins(list) {
        list = list || [];
        pinList = list;
        showBanner();
        $('pinned').hidden = !list.length;
        $('pinned').innerHTML = list.map(function (p) {
            return '<div class="pin">📌 ' + (p.name ? '<b>' + esc(p.name) + ':</b> ' : '') + LT.richText(p.text) + '</div>';
        }).join('');
    }
    var sayBox = LT.chatInput ? LT.chatInput($('sayText')) : null;     // :emoji: suggestions, Shift+↑ history
    var chatSound = false;
    try { chatSound = localStorage.getItem('ltl.chatSound') === '1'; } catch (e) { /* off */ }
    $('sayForm').onsubmit = function (e) {
        e.preventDefault();
        var t = $('sayText');
        var typed = t.value, text = LT.emojiCodes ? LT.emojiCodes(typed) : typed;
        if (!text.replace(/\s/g, '')) return;
        if (openRequestCmd(text)) { t.value = ''; return; }
        var go = function () { if (send({ t: 'chat', text: text })) { t.value = ''; if (sayBox) sayBox.sent(typed); } else toast('Chat is reconnecting…'); };
        if (!myName) askName(go); else go();
    };

    /* =========================================================
       PLAYER
       ========================================================= */
    function streamUrl() {
        var u = station.listenUrl || qs('stream');
        // An https page cannot play an http stream; servers that offer both answer on https too.
        if (u && location.protocol === 'https:' && /^http:/i.test(u)) u = 'https:' + u.slice(5);
        return u;
    }

    function play() {
        lostTries = 0; heard = false;
        playStream();
    }
    function playStream() {
        var url = streamUrl();
        if (!url) { toast('No stream address yet.'); return; }
        clearTimeout(lostT); lostT = null; clearTimeout(stuckT);
        audio.src = url + (url.indexOf('?') < 0 ? '?' : '&') + 't=' + Date.now();   // never a stale buffer
        var p = audio.play();
        // Only a refused start needs a tap; a stream that fails to open is onerror's business.
        if (p && p.catch) p.catch(function (e) { if (playing && e && e.name === 'NotAllowedError') { stop(); toast('Tap play again to start.'); } });
        setPlaying(true);
    }

    /* Keep the radio on. A stream that drops (a phone asleep, Wi-Fi napping, a laptop
       waking up, the server letting go) connects again from what's on now instead of
       going quiet, waiting a little longer each time; eight tries and it gives up. */
    var heard = false, lostTries = 0, lostT = null, stuckT = null;
    function streamLost() {
        if (!playing || lostT) return;
        clearTimeout(stuckT);
        if (++lostTries > 8) { stop(); toast('Lost the stream. Tap play to try again.'); return; }
        lostT = setTimeout(function () { lostT = null; if (playing) playStream(); }, Math.min(1000 * lostTries, 8000));
    }
    audio.addEventListener('playing', function () { heard = true; lostTries = 0; clearTimeout(stuckT); });
    audio.addEventListener('ended', streamLost);
    // Waiting for sound that doesn't come: after 12 s, a fresh connection.
    function armStuck() { if (!playing) return; clearTimeout(stuckT); stuckT = setTimeout(streamLost, 12000); }
    audio.addEventListener('waiting', armStuck);
    audio.addEventListener('stalled', armStuck);
    // Back online: don't wait out the timer.
    window.addEventListener('online', function () { if (playing && (lostT || audio.paused || audio.readyState < 3)) { lostTries = 0; playStream(); } });

    function stop() {
        clearTimeout(lostT); lostT = null; clearTimeout(stuckT);
        audio.pause();
        audio.removeAttribute('src');     // stop downloading while paused
        try { audio.load(); } catch (e) {}
        setPlaying(false);
    }
    function setPlaying(on) {
        var was = playing;
        playing = on;
        $('playIcon').innerHTML = on ? '<path d="M6 4h4v16H6zM14 4h4v16h-4z"/>' : '<path d="M7 4l13 8-13 8z"/>';
        $('play').setAttribute('aria-label', on ? 'Pause' : 'Play');
        $('play').className = 'play' + (on ? ' on' : '');
        var hp = document.querySelector('#hallPage [data-play]');
        if (hp) hp.textContent = on ? '❚❚' : '▶';
        if (was !== on && hallCore) hallEmit('state', hallCore.state);   // the room follows the radio (TV sound)
    }
    $('play').onclick = function () { playing ? stop() : play(); };
    audio.onerror = function () {
        if (!playing || !audio.getAttribute('src')) return;
        if (heard || lostTries > 0) return streamLost();     // it was playing, or still getting it back
        stop(); toast('The stream did not open.');
    };

    var vol = $('vol');
    vol.value = pref('vol', '0.8');
    audio.volume = +vol.value;
    vol.oninput = function () { audio.volume = +vol.value; if (call) call.setVolume(+vol.value); setPref('vol', vol.value); };
    /* iPhones and iPads won't let a page set the volume (only their own buttons do), so there the
       sliders are a mute button instead — muting is the one thing they allow. */
    var NO_VOLUME = (function () { try { var a = new Audio(); a.volume = 0.5; return a.volume !== 0.5; } catch (e) { return false; } })();
    var muteBtns = [];
    function paintMute() {
        muteBtns.forEach(function (b) { b.textContent = audio.muted ? '🔇' : '🔊'; b.title = audio.muted ? 'Unmute the radio' : 'Mute the radio (your phone’s buttons set the volume)'; b.setAttribute('aria-pressed', audio.muted ? 'true' : 'false'); });
    }
    function muteButton(cls) {
        var b = document.createElement('button');
        b.type = 'button'; b.className = cls;
        b.onclick = function () { audio.muted = !audio.muted; paintMute(); };
        muteBtns.push(b); paintMute();
        return b;
    }
    if (NO_VOLUME) { vol.hidden = true; vol.parentNode.insertBefore(muteButton('volmute'), vol); }

    if ('mediaSession' in navigator) {
        try {
            navigator.mediaSession.setActionHandler('play', play);
            navigator.mediaSession.setActionHandler('pause', stop);
        } catch (e) {}
    }

    /* =========================================================
       SHEET — the one dialog
       ========================================================= */
    function sheet(html, onSubmit) {
        $('sheetBody').innerHTML = html;
        $('sheet').hidden = false;
        var f = $('sheetBody').querySelector('form');
        var first = $('sheetBody').querySelector('input,textarea');
        if (first) first.focus();
        $('sheetBody').onclick = function (e) { if (e.target.getAttribute('data-close') != null) closeSheet(); };
        if (f) f.onsubmit = function (e) { e.preventDefault(); onSubmit(f); };
    }
    var onSheetClose = null;
    function closeSheet() {
        if (onSheetClose) { var f = onSheetClose; onSheetClose = null; f(); }
        $('sheet').hidden = true; $('sheetBody').innerHTML = '';
    }
    $('sheet').onclick = function (e) { if (e.target === $('sheet')) closeSheet(); };
    document.addEventListener('keydown', function (e) {
        if ((e.key === 'Escape' || e.key === 'Esc') && !$('sheet').hidden) closeSheet();
    });

    /** Your name, saved here and sent to the station (it may tidy it up; 'named' says what it kept). */
    function setMyName(n) {
        n = trim(n).slice(0, 32);
        if (!n) return false;
        myName = n;
        setPref('name', n);
        setPref('nameAuto', '');
        send({ t: 'hello', name: n, color: myColor });
        paintNameBtn();
        return true;
    }
    function askName(then) {
        // A rolled name is a placeholder: typing starts fresh, and Cancel keeps it.
        var rolled = nameIsRolled();
        sheet('<form><h2>What should we call you?</h2><input name="n" maxlength="32" value="' + (rolled ? '' : esc(myName)) + '"' +
            (rolled ? ' placeholder="' + esc(myName) + '"' : '') + ' required>' +
            '<div class="row"><button class="act act-go">OK</button><button type="button" class="act act-quiet" data-close>Cancel</button></div></form>',
            function (f) {
                if (!setMyName(f.n.value)) return;
                closeSheet();
                if (then) then();
            });
    }
    // Who you are in chat, at the start of the chat box: tap it to change your name.
    var nameBtn = null;
    function paintNameBtn() {
        if (!nameBtn) return;
        // Just the head (the chat box needs the room): who you are is in its tooltip, and a tap changes it.
        nameBtn.textContent = '👤';
        nameBtn.title = myName ? 'You’re “' + myName + '” — tap to change your name' : 'Pick a name for chat';
        nameBtn.setAttribute('aria-label', nameBtn.title);
    }
    if ($('sayForm')) {
        nameBtn = document.createElement('button');
        nameBtn.type = 'button';
        nameBtn.className = 'name-btn';
        nameBtn.onclick = function () { askName(); };
        $('sayForm').insertBefore(nameBtn, $('sayForm').firstChild);
        paintNameBtn();
        // 🔔: a sound for new chat messages (off until you switch it on; remembered in this browser).
        var soundBtn = document.createElement('button');
        soundBtn.type = 'button';
        soundBtn.className = 'name-btn sound-btn';
        var paintSound = function () {
            soundBtn.textContent = chatSound ? '🔔' : '🔕';
            soundBtn.title = chatSound ? 'A sound plays for new chat messages — tap to turn it off' : 'Tap for a sound when new chat messages come in';
            soundBtn.setAttribute('aria-label', soundBtn.title);
            soundBtn.setAttribute('aria-pressed', String(chatSound));
        };
        soundBtn.onclick = function () {
            chatSound = !chatSound;
            try { localStorage.setItem('ltl.chatSound', chatSound ? '1' : '0'); } catch (e) { /* private mode: just this visit */ }
            if (chatSound && LT.chime) LT.chime();                // what it sounds like (and the browser lets it play from now on)
            paintSound();
        };
        $('sayForm').insertBefore(soundBtn, nameBtn.nextSibling);
        paintSound();
    }
    if (rolledName && repeats(myName)) {
        setTimeout(function () { toast('You rolled ' + myName + ' — ' + repeats(myName) + '! 🎲'); }, 1500);
    }
    function withName(fn) { if (!myName) askName(fn); else fn(); }

    /* =========================================================
       REQUESTS
       Live: the studio's library, into the DJ's queue.
       Off air: the panel's library, played by AutoDJ.
       ========================================================= */
    function requestMode() {
        if (isLive()) return status.requests && status.requests !== 'off' ? 'station' : '';
        var p = panel();
        if (p && p.requests) return 'autodj';
        if (engineUp && status.requests && status.requests !== 'off') return 'station';   // saved for the next show
        return '';
    }

    $('reqBtn').onclick = function () {
        if (!requestMode()) return tvRequestSheet();      // only the video channel's requests are open
        // A host page with its own AutoDJ request box can take these over.
        if (requestMode() === 'autodj' && hooks.autodjRequest) hooks.autodjRequest();
        else if (requestMode() === 'autodj') autodjRequest();
        else stationRequest();
    };

    /* ---- off air: the hosting panel's library (yesstreaming-style panels) ---- */
    function autodjRequest() {
        sheet('<div class="rq-sheet"><h2>Request a song</h2><p class="hint">AutoDJ plays requests from the station library.</p>' +
            '<div id="rqHere"></div><div class="row"><button type="button" class="act act-quiet" data-close>Close</button></div></div>', function () {});
        requestBrowser($('rqHere'));
    }

    /* ---------- the library index: type, and songs and albums appear ---------- */
    // Every requestable AutoDJ song (titles, artists, albums), from the station PC while it's on,
    // or the copy it publishes next to this file. Fetched once, then searched right here.
    var libData = null, libWaiting = null;
    function loadLibrary(done) {
        if (libData) return done(libData);
        if (libWaiting) { libWaiting.push(done); return; }
        libWaiting = [done];
        var urls = [];
        if (engineUp && ENGINE) urls.push(ENGINE + '/api/autodj-library');
        if (HERE) urls.push(HERE + 'library.json?v=' + Math.floor(Date.now() / 3600000));
        (function next() {
            var u = urls.shift();
            var finish = function (d) { var w = libWaiting; libWaiting = null; libData = d; w.forEach(function (f) { f(d); }); };
            if (!u) return finish(null);
            getJSON(u, function (j) { if (j && j.tracks && j.tracks.length) finish(j); else next(); }, next);
        })();
    }
    /**
     * The request picker (LT.songPicker, in rtc-client.js): type part of a song,
     * artist or album and choose; or browse the albums. Requests go to the hosting
     * panel, like the panel's own widget. Falls back to the panel's own
     * (page-by-page) search without the index.
     */
    function requestBrowser(box, opts) {
        if (!box) return;
        if (!(opts && opts.noTv)) box = requestKinds(box);      // 🎵 Song / 📺 Video, while the video channel takes requests
        var p = panel();
        if (!p || !p.api) { box.innerHTML = '<p class="hint">Requests are not available right now.</p>'; return; }
        box.innerHTML = '<p class="hint">Loading the music…</p>';
        loadLibrary(function (lib) {
            if (!lib || !LT.songPicker) return requestBrowserPaged(box);
            var api = String(p.api).replace(/\/+$/, ''), sid = p.server || 1;
            LT.songPicker(box, {
                lib: lib, toast: toast,
                name: function () { return myName; },
                setName: function (n) { myName = n; setPref('name', n); paintNameBtn(); },
                send: function (t, message, ok, again) { sendPanelRequest(api, sid, t.id, message, ok, again); }
            });
        });
    }

    /** One request to the hosting panel: the same fields its own request widget sends. */
    function sendPanelRequest(api, sid, id, message, ok, again) {
        var x = new XMLHttpRequest();
        x.open('POST', api + '/track_requests/');
        x.setRequestHeader('Content-Type', 'application/json');
        x.onload = function () {
            var d = {}; try { d = JSON.parse(x.responseText); } catch (er) {}
            if (x.status >= 200 && x.status < 300) ok();
            else if (d.track_blocked) again('That one was played or asked for recently. Pick another.');
            else if (d.ip_blocked) again('You have requested recently — try again a little later.');
            else again('The request did not go through. Try again.');
        };
        x.onerror = function () { again('Could not reach the request line.'); };
        x.send(JSON.stringify({ server_id: sid, person: myName, message: message, music_id: id, ip_timeout: 0, track_timeout: 0 }));
    }

    /**
     * Without the index: the panel's own search, page by page.
     * Draws into any element (LT.requestBrowser(el)).
     */
    var RQ_PAGE = 10;
    function requestBrowserPaged(box) {
        if (!box) return;
        var p = panel();
        if (!p || !p.api) { box.innerHTML = '<p class="hint">Requests are not available right now.</p>'; return; }
        var api = String(p.api).replace(/\/+$/, ''), sid = p.server || 1;
        var page = 0, pages = 1, total = 0, q = '', rows = [], seq = 0, timer = null, open = -1, done = {};
        box.innerHTML = '<div class="rq">' +
            '<input class="rq-q" type="search" maxlength="80" placeholder="Search by title, artist or album…" autocomplete="off" aria-label="Search the station’s music">' +
            '<p class="rq-count" aria-live="polite"></p>' +
            '<ul class="rq-list"></ul>' +
            '<div class="rq-pager"><button type="button" class="act act-quiet" data-go="-1">‹ Prev</button>' +
            '<span class="rq-page"></span><button type="button" class="act act-quiet" data-go="1">Next ›</button></div></div>';
        function el(c) { return box.querySelector('.' + c); }

        function load() {
            var my = ++seq;
            el('rq-list').innerHTML = '<li class="rq-note">Loading…</li>';
            getJSON(api + '/music/?limit=' + RQ_PAGE + '&offset=' + (page * RQ_PAGE) + '&search_q=' + encodeURIComponent(q) +
                '&server=' + sid + '&with_tags_only=true&requestable=true&order=1', function (j) {
                if (my !== seq) return;                                   // a newer search is on its way
                rows = j.results || [];
                total = typeof j.count === 'number' ? j.count : rows.length;
                pages = Math.max(1, Math.ceil(total / RQ_PAGE));
                open = -1;
                draw();
                el('rq-list').scrollTop = 0;
            }, function () {
                if (my === seq) el('rq-list').innerHTML = '<li class="rq-note">Could not reach the request line. Try again in a moment.</li>';
            });
        }

        function form(i) {
            return '<form class="rq-form" data-form="' + i + '">' +
                '<input name="n" maxlength="30" placeholder="Your name (optional)" value="' + esc(myName) + '">' +
                '<input name="m" maxlength="80" placeholder="A message for the show (optional)">' +
                '<div class="row"><button class="act act-go">Send request</button><button type="button" class="act act-quiet" data-cancel>Cancel</button></div></form>';
        }

        function draw() {
            el('rq-count').textContent = q ? total + (total === 1 ? ' song' : ' songs') + ' found for “' + q + '”' : total + ' songs to choose from';
            el('rq-list').innerHTML = rows.length ? rows.map(function (r, i) {
                var art = r.image_medium || r.tag_image || '';
                var sub = [r.author, r.album].filter(Boolean).join(' · ') + (r.year && +r.year > 0 ? ' (' + r.year + ')' : '');
                var asked = done[r.id];
                return '<li class="rq-item' + (open === i ? ' open' : '') + '">' +
                    '<span class="rq-art">' + (art ? '<img loading="lazy" alt="" src="' + esc(art) + '">' : '') + '</span>' +
                    '<span class="rq-text"><b>' + esc(r.title || r.meta || r.filename) + '</b>' + (sub ? '<span>' + esc(sub) + '</span>' : '') + '</span>' +
                    (r.length ? '<span class="rq-len">' + mmss(r.length / 1000) + '</span>' : '') +
                    '<button type="button" class="act ' + (asked ? 'act-quiet' : 'act-go') + ' rq-go" data-req="' + i + '"' + (asked ? ' disabled' : '') + '>' +
                    (asked ? 'Requested ✓' : 'Request') + '</button>' +
                    (open === i ? form(i) : '') + '</li>';
            }).join('') : '<li class="rq-note">Nothing by that name. Try fewer words.</li>';
            el('rq-page').textContent = 'Page ' + (page + 1) + ' of ' + pages;
            box.querySelector('[data-go="-1"]').disabled = page <= 0;
            box.querySelector('[data-go="1"]').disabled = page >= pages - 1;
        }

        el('rq-q').oninput = function () {
            var v = trim(this.value);
            clearTimeout(timer);
            timer = setTimeout(function () { q = v; page = 0; load(); }, 300);
        };
        // Songs without cover art keep an empty tile instead of a broken picture.
        box.addEventListener('error', function (e) { if (e.target && e.target.tagName === 'IMG') e.target.parentNode.removeChild(e.target); }, true);
        box.onclick = function (e) {
            var t = e.target.closest ? e.target.closest('button') : e.target;
            if (!t) return;
            var go = t.getAttribute('data-go'), rq = t.getAttribute('data-req');
            if (go) { page = Math.max(0, Math.min(pages - 1, page + Number(go))); load(); return; }
            if (rq != null) {
                open = open === +rq ? -1 : +rq;
                draw();
                var first = box.querySelector('.rq-form input');
                // (On a phone, no keyboard popping up over the form: the tap itself shows it.)
                if (first && window.matchMedia && matchMedia('(pointer: coarse)').matches) first.form.parentNode.scrollIntoView({ block: 'nearest' });
                else if (first) first.focus();
                return;
            }
            if (t.hasAttribute('data-cancel')) { open = -1; draw(); }
        };
        box.onsubmit = function (e) {
            e.preventDefault();
            var f = e.target, r = rows[+f.getAttribute('data-form')];
            if (!r) return;
            if (trim(f.n.value)) { myName = trim(f.n.value).slice(0, 32); setPref('name', myName); }
            var btn = f.querySelector('.act-go');
            btn.disabled = true; btn.textContent = 'Sending…';
            var again = function (msg) { btn.disabled = false; btn.textContent = 'Send request'; toast(msg); };
            var x = new XMLHttpRequest();
            x.open('POST', api + '/track_requests/');
            x.setRequestHeader('Content-Type', 'application/json');
            x.onload = function () {
                var d = {}; try { d = JSON.parse(x.responseText); } catch (er) {}
                if (x.status >= 200 && x.status < 300) {
                    done[r.id] = true; open = -1; draw();
                    toast('Requested “' + (r.title || 'that one') + '” — AutoDJ will play it soon.');
                } else if (d.track_blocked) again('That one was played or asked for recently. Pick another.');
                else if (d.ip_blocked) again('You have requested recently — try again a little later.');
                else again('The request did not go through. Try again.');
            };
            x.onerror = function () { again('Could not reach the request line.'); };
            // The same fields the panel's own request widget sends.
            x.send(JSON.stringify({ server_id: sid, person: myName, message: trim(f.m.value), music_id: r.id, ip_timeout: 0, track_timeout: 0 }));
        };
        load();
    }
    LT.requestBrowser = requestBrowser;

    /* ---- the video channel video requests (engine/tv-requests.js) ----
       Listeners ask for YouTube videos; they play on the video channel, the stage screen in
       the Hall, everyone at the same moment (the radio stream never carries them).
       The station says whether it's taking them (hall-tv-q, to everyone, whenever
       that or the queue changes); search and requests go over the same socket. */
    var tvq = null, tvRes = null, tvBusy = false, tvBusyT = null, tvLastQ = '', tvBoxes = [];
    function tvOn() { return !!(tvq && tvq.on); }
    function tvTime(sec) {
        sec = Math.max(0, Math.round(sec || 0));
        var h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, x = sec % 60;
        return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (x < 10 ? '0' : '') + x;
    }
    function tvLink(v) { return /(youtube\.com|youtu\.be)\//i.test(v) || /^[\w-]{11}$/.test(v); }
    function tvDone() { tvBusy = false; clearTimeout(tvBusyT); paintTvBoxes(); }
    function tvWait() { tvBusy = true; clearTimeout(tvBusyT); tvBusyT = setTimeout(tvDone, 9000); paintTvBoxes(); }
    function tvMsg(m) {
        if (m.t === 'hall-tv-q') {
            tvq = m;
            try { if (status) $('reqBtn').hidden = !(requestMode() || tvOn()); } catch (e) {}
            if (typeof paintHallBar === 'function') paintHallBar();
            paintTvBoxes();
        } else if (m.t === 'hall-tv-results') {
            tvRes = m;
            if (m.maxSec && tvq) tvq.maxSec = m.maxSec;
            tvDone();
        } else if (m.t === 'hall-tv-requested' && tvBusy) {          // (asked from here, not from the room)
            tvDone();
            toast('📺 Asked for “' + m.title + '”' + (m.wait ? ' — ' + m.wait + ' ahead' : '') + '. It plays on ' + tvName() + ' in ' + hallName() + '.');
        }
    }
    /** Song or video: a switch over the song picker while the video channel takes requests. Returns the song picker's box. */
    function requestKinds(box) {
        box.innerHTML = '<div class="rq-kinds" role="tablist" aria-label="Request a song or a video" hidden>' +
            '<button type="button" role="tab" data-kind="song" aria-selected="true" class="on">🎵 Song</button>' +
            '<button type="button" role="tab" data-kind="tv" aria-selected="false">📺 Video</button></div>' +
            '<div class="rq-kind-song"></div><div class="rq-kind-tv" hidden></div>';
        var bar = box.querySelector('.rq-kinds'), tv = box.querySelector('.rq-kind-tv');
        bar.onclick = function (e) {
            var b = e.target.closest ? e.target.closest('[data-kind]') : null;
            if (b) showKind(box, b.getAttribute('data-kind'));
        };
        tvBoxes.push(tv);
        if (!tvq) send({ t: 'hall-tv-get' });
        paintTvBoxes();
        return box.querySelector('.rq-kind-song');
    }
    function showKind(box, kind) {
        var tv = kind === 'tv';
        box.querySelectorAll('.rq-kinds [data-kind]').forEach(function (b) {
            var on = b.getAttribute('data-kind') === kind;
            b.classList.toggle('on', on); b.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        box.querySelector('.rq-kind-song').hidden = tv;
        box.querySelector('.rq-kind-tv').hidden = !tv;
        if (tv) {
            send({ t: 'hall-tv-get' });
            var i = box.querySelector('.rq-kind-tv input');
            if (i && !(window.matchMedia && matchMedia('(pointer: coarse)').matches)) i.focus();
        }
    }
    /** Only videos (no song requests right now). */
    function tvRequestSheet() {
        sheet('<div class="rq-sheet"><h2>📺 Request a video</h2><div id="tvHere"></div>' +
            '<div class="row"><button type="button" class="act act-quiet" data-close>Close</button></div></div>', function () {});
        var el = $('tvHere');
        tvBoxes.push(el);
        send({ t: 'hall-tv-get' });
        paintTvBoxes();
        var i = el.querySelector('input');
        if (i && !(window.matchMedia && matchMedia('(pointer: coarse)').matches)) i.focus();
    }
    function paintTvBoxes() {
        tvBoxes = tvBoxes.filter(function (el) { return document.body.contains(el); });
        tvBoxes.forEach(function (el) {
            var kinds = el.parentNode && el.parentNode.querySelector('.rq-kinds');
            if (kinds) {
                kinds.hidden = !tvOn();
                if (!tvOn() && !el.hidden) showKind(el.parentNode, 'song');
            }
            drawTv(el);
        });
    }
    function drawTv(el) {
        if (!el.querySelector('.tvr')) {
            el.innerHTML = '<div class="tvr"><p class="rq-count tvr-info"></p>' +
                '<form class="tvr-q"><input class="rq-q" type="search" maxlength="200" placeholder="Search YouTube, or paste a link…" autocomplete="off" aria-label="Search YouTube, or paste a link"></form>' +
                '<p class="rq-note tvr-why" hidden></p><div class="tvr-state"></div><ul class="rq-list tvr-list"></ul></div>';
            el.querySelector('.tvr-q').onsubmit = function (e) {
                e.preventDefault();
                var v = trim(this.querySelector('input').value);
                if (!v || tvBusy) return;
                tvLastQ = v; tvWait();
                if (tvLink(v)) send({ t: 'hall-tv-request', url: v });
                else send({ t: 'hall-tv-search', q: v });
            };
            el.querySelector('.tvr-list').onclick = function (e) {
                var b = e.target.closest ? e.target.closest('[data-vid]') : null;
                if (!b || b.disabled || tvBusy) return;
                tvWait();
                send({ t: 'hall-tv-request', vid: b.getAttribute('data-vid') });
            };
            el.addEventListener('error', function (e) { if (e.target && e.target.tagName === 'IMG') e.target.parentNode.removeChild(e.target); }, true);
        }
        var q = tvq, info = el.querySelector('.tvr-info'), form = el.querySelector('.tvr-q'), why = el.querySelector('.tvr-why'),
            state = el.querySelector('.tvr-state'), list = el.querySelector('.tvr-list');
        if (!q) { info.textContent = 'Asking ' + tvName() + '…'; form.hidden = true; state.innerHTML = list.innerHTML = ''; return; }
        var mine = (q.queue || []).filter(function (x) { return x.by === myName; }).length;
        info.textContent = 'Plays on ' + tvName() + ', the screen in ' + hallName() + ' (not on the radio). Up to ' + tvTime(q.maxSec) + ', ' +
            q.perPerson + ' waiting each' + (mine ? ' · yours waiting: ' + mine : '') + '.';
        form.hidden = !q.open;
        why.hidden = !!q.open || !q.why; why.textContent = q.why || '';
        var n = q.now, wait = q.queue || [];
        state.innerHTML = (n ? '<p class="tvr-now">▶ <b>' + esc(n.title) + '</b> <small>' + (n.live ? 'live' : tvTime(n.sec)) + ' · ' + esc(n.by) + '</small></p>' : '') +
            (wait.length ? '<ol class="tvr-wait">' + wait.slice(0, 5).map(function (x) {
                return '<li>' + esc(x.title) + ' <small>' + tvTime(x.sec) + ' · ' + esc(x.by) + '</small></li>';
            }).join('') + (wait.length > 5 ? '<li><small>…and ' + (wait.length - 5) + ' more</small></li>' : '') + '</ol>' : '') +
            (q.show && wait.length ? '<p class="hint">On air: the host plays these when they choose.</p>' : '');
        var res = tvRes && tvRes.q === tvLastQ ? tvRes.items : null;
        list.innerHTML = !q.open ? ''
            : tvBusy ? '<li class="rq-note">Looking…</li>'
            : res ? (res.length ? res.map(function (v) {
                var no = v.live ? 'live' : v.sec > q.maxSec ? 'too long' : '';
                return '<li class="rq-item tvr-item' + (no ? ' no' : '') + '"><span class="rq-art tvr-thumb">' + (v.thumb ? '<img loading="lazy" alt="" src="' + esc(v.thumb) + '">' : '') + '</span>' +
                    '<span class="rq-text"><b>' + esc(v.title) + '</b><span>' + esc(v.ch || '') + ' · ' + (v.live ? 'LIVE' : tvTime(v.sec)) + (no ? ' · ' + no : '') + '</span></span>' +
                    '<button type="button" class="act act-go rq-go" data-vid="' + esc(v.vid) + '"' + (no ? ' disabled' : '') + '>Request</button></li>';
            }).join('') : '<li class="rq-note">Nothing found. Try other words, or paste the video’s link.</li>')
            : '';
        var inp = form.querySelector('input');
        if (inp && !inp.value && tvLastQ && document.activeElement !== inp) inp.value = tvLastQ;
    }

    /* ---- live: the station's own library ---- */
    function stationRequest() {
        var mode = status && status.requests;
        var live = isLive();
        var html = '<form><h2>Request a song</h2>' +
            (live ? '' : '<p class="hint">Requests play during the next live show.</p>') +
            (mode === 'library'
                ? '<input name="q" type="search" maxlength="80" placeholder="Search the station’s music…" autocomplete="off">' +
                  '<ul class="picks" id="picks"><li class="hint">Type to search.</li></ul>' +
                  '<p class="hint" id="notFound" hidden>Can’t find it? Ask for it anyway:</p>'
                : '') +
            '<div id="freeBox"' + (mode === 'library' ? ' hidden' : '') + '>' +
            '<input name="s" maxlength="120" placeholder="Artist — title">' +
            '<input name="n" maxlength="120" placeholder="A note for the DJ (optional)">' +
            '</div>' +
            '<div class="row"><button class="act act-go" id="reqSend"' + (mode === 'library' ? ' hidden' : '') + '>Send request</button>' +
            (tvOn() ? '<button type="button" class="act act-quiet" data-tvreq>📺 A video instead</button>' : '') +
            '<button type="button" class="act act-quiet" data-close>Close</button></div></form>';
        sheet(html, function (f) {
            if (!f.s.value.replace(/\s/g, '')) { toast('Type the song you want.'); return; }
            withName(function () { send({ t: 'request', song: f.s.value, note: f.n.value }); closeSheet(); });
        });
        var tvb = $('sheetBody').querySelector('[data-tvreq]');
        if (tvb) tvb.onclick = tvRequestSheet;
        if (mode !== 'library') return;

        var form = $('sheetBody').querySelector('form');
        var timer = null, lastQ = '';
        form.q.oninput = function () {
            clearTimeout(timer);
            timer = setTimeout(function () { search(form.q.value); }, 220);
        };
        function search(q) {
            q = trim(q);
            lastQ = q;
            if (q.length < 2) { $('picks').innerHTML = '<li class="hint">Type to search.</li>'; return; }
            getJSON(ENGINE + '/api/requestable?q=' + encodeURIComponent(q), function (rows) {
                if (q !== lastQ) return;
                $('picks').innerHTML = rows.length ? rows.map(function (r) {
                    return '<li><button type="button" class="pick" data-id="' + esc(r.id) + '"><b>' + esc(r.title) + '</b>' +
                        (r.artist ? '<span>' + esc(r.artist) + '</span>' : '') + '</button></li>';
                }).join('') : '<li class="hint">Not in the library.</li>';
                // Anything not found can still be asked for, if the host allows it.
                $('notFound').hidden = false;
                $('freeBox').hidden = false;
                $('reqSend').hidden = false;
                if (!form.s.value) form.s.value = q;
            });
        }
        $('picks').onclick = function (e) {
            var b = e.target.closest ? e.target.closest('.pick') : null;
            if (!b) return;
            withName(function () { send({ t: 'request', id: b.getAttribute('data-id') }); closeSheet(); });
        };
    }

    /* =========================================================
       VOICEMAIL — record in the page or send a file
       The station rebuilds every message before anyone hears it;
       the checks here are only for quick, friendly feedback.
       ========================================================= */
    var VM_MAX = 300, VM_BYTES = 50 * 1024 * 1024;
    var canRecord = !!(window.MediaRecorder && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

    function recMime() {
        var types = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm'];
        for (var i = 0; i < types.length; i++) if (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(types[i])) return types[i];
        return '';
    }
    function mmss(sec) { sec = Math.floor(sec); return Math.floor(sec / 60) + ':' + (sec % 60 < 10 ? '0' : '') + (sec % 60); }

    $('vmBtn').onclick = function () {
        var rec = null, stream = null, chunks = [], blob = null, started = 0, tick = null, resumeStream = false, mode = canRecord ? 'rec' : 'file';
        sheet('<form><h2>Leave a voicemail</h2>' +
            (canRecord ? '<div class="seg"><button type="button" data-m="rec" class="on">Record here</button><button type="button" data-m="file">Send a file</button></div>' : '') +
            '<div id="vmRec"' + (canRecord ? '' : ' hidden') + '>' +
              '<div class="row"><button type="button" class="act act-go" id="vmRecBtn">● Record</button><span class="rec-time" id="vmTime">0:00 / ' + mmss(VM_MAX) + '</span></div>' +
              '<audio id="vmPlay" controls hidden></audio>' +
            '</div>' +
            '<div id="vmFile"' + (canRecord ? ' hidden' : '') + '><input type="file" name="f" accept="audio/*">' +
              '<p class="hint">Up to 5 minutes and 50 MB — MP3, M4A, WAV, OGG, FLAC or WebM.</p></div>' +
            '<input name="n" maxlength="40" placeholder="Your name (optional)" value="' + esc(myName) + '">' +
            '<input name="note" maxlength="200" placeholder="What is it about? (optional)">' +
            '<input name="website" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">' +
            '<label class="consent"><input type="checkbox" name="ok" required> It is OK to play this on air and keep it.</label>' +
            '<div class="upbar" id="vmUp" hidden><i></i></div>' +
            '<div class="row"><button class="act act-go" id="vmSend">Send voicemail</button><button type="button" class="act act-quiet" data-close>Cancel</button></div></form>',
            send);
        var form = $('sheetBody').querySelector('form');
        onSheetClose = stopAll;

        var seg = form.querySelector('.seg');
        if (seg) seg.onclick = function (e) {
            var b = e.target.getAttribute && e.target.getAttribute('data-m');
            if (!b) return;
            mode = b;
            [].forEach.call(seg.children, function (x) { x.className = x.getAttribute('data-m') === b ? 'on' : ''; });
            $('vmRec').hidden = b !== 'rec';
            $('vmFile').hidden = b !== 'file';
        };

        $('vmRecBtn').onclick = function () { rec && rec.state === 'recording' ? stopRec() : startRec(); };

        function startRec() {
            navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).then(function (s) {
                stream = s;
                // The stream would bleed into the message; pause it while recording.
                resumeStream = playing; if (playing) stop();
                var mime = recMime();
                rec = mime ? new MediaRecorder(s, { mimeType: mime, audioBitsPerSecond: 64000 }) : new MediaRecorder(s);
                chunks = []; blob = null;
                rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
                rec.onstop = function () {
                    blob = new Blob(chunks, { type: rec.mimeType || mime || 'audio/webm' });
                    var a = $('vmPlay');
                    if (a) { a.src = URL.createObjectURL(blob); a.hidden = false; }
                    releaseMic();
                };
                rec.start(1000);
                started = Date.now();
                $('vmRecBtn').textContent = '■ Stop';
                $('vmPlay').hidden = true;
                tick = setInterval(function () {
                    var t = (Date.now() - started) / 1000;
                    if ($('vmTime')) $('vmTime').textContent = mmss(t) + ' / ' + mmss(VM_MAX);
                    if (t >= VM_MAX) stopRec();
                }, 250);
            }, function (err) {
                toast('Microphone: ' + (err && err.name === 'NotAllowedError' ? 'permission was refused.' : (err.message || err)));
            });
        }
        function stopRec() {
            clearInterval(tick);
            if (rec && rec.state === 'recording') rec.stop();
            if ($('vmRecBtn')) $('vmRecBtn').textContent = '● Record again';
        }
        function releaseMic() {
            if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
            stream = null;
            if (resumeStream) { resumeStream = false; play(); }
        }
        function stopAll() {
            clearInterval(tick);
            if (rec && rec.state === 'recording') { rec.onstop = null; rec.stop(); }
            releaseMic();
        }

        function send(f) {
            var file = mode === 'file' ? f.f.files[0] : blob;
            if (!file) { toast(mode === 'file' ? 'Choose an audio file first.' : 'Record your message first.'); return; }
            if (mode === 'rec' && rec && rec.state === 'recording') { toast('Stop recording first.'); return; }
            if (file.size > VM_BYTES) { toast('That file is over 50 MB. Try an MP3 or M4A.'); return; }
            if (mode === 'file' && file.type && !/^audio\//.test(file.type) && !/\.(mp3|m4a|aac|wav|ogg|oga|opus|flac|webm)$/i.test(file.name)) {
                toast('That does not look like an audio file.'); return;
            }
            if (trim(f.n.value)) { myName = trim(f.n.value).slice(0, 32); setPref('name', myName); }
            var q = '?name=' + encodeURIComponent(trim(f.n.value)) + '&note=' + encodeURIComponent(trim(f.note.value)) +
                (f.website.value ? '&website=' + encodeURIComponent(f.website.value) : '') +
                (hallLook() ? '&look=' + encodeURIComponent(JSON.stringify(hallLook())) : '');
            var x = new XMLHttpRequest();
            x.open('POST', ENGINE + '/api/voicemail' + q);
            var bar = $('vmUp'), btn = $('vmSend');
            bar.hidden = false; btn.disabled = true; btn.textContent = 'Sending…';
            if (x.upload) x.upload.onprogress = function (e) { if (e.lengthComputable) bar.firstChild.style.width = Math.round(e.loaded / e.total * 100) + '%'; };
            x.onload = function () {
                var d = {}; try { d = JSON.parse(x.responseText); } catch (e) {}
                if (x.status >= 200 && x.status < 300) { closeSheet(); toast('Thanks — your voicemail is in.'); }
                else { btn.disabled = false; btn.textContent = 'Send voicemail'; bar.hidden = true; toast(d.error || 'It did not go through. Try again.'); }
            };
            x.onerror = function () { btn.disabled = false; btn.textContent = 'Send voicemail'; bar.hidden = true; toast('Could not reach the station.'); };
            x.send(file);
        }
    };

    /* =========================================================
       CALL-IN BOOTH
       ========================================================= */
    $('callBtn').onclick = function () {
        sheet('<form><h2>Call in</h2>' +
            '<input name="n" maxlength="32" placeholder="Your name" value="' + esc(myName) + '" required>' +
            '<input name="topic" maxlength="140" placeholder="What do you want to talk about? (optional)">' +
            '<label class="consent"><input type="checkbox" name="ok" required> I understand this is a live broadcast. Anything I say may go out on air and be recorded.</label>' +
            '<p class="hint">Headphones stop echo. The show will play through the call, so the stream pauses while you are on the line.</p>' +
            (LT.isIOS && LT.isIOS()
                ? '<p class="hint"><b>On iPhone, keep this page open while you are on the call.</b> Apple pauses a website’s microphone whenever you switch apps; it comes back when you return.</p>'
                : '<p class="hint">You can switch apps during the call. If your phone pauses the mic, it comes back when you return here.</p>') +
            '<div class="row"><button class="act act-go">Call</button><button type="button" class="act act-quiet" data-close>Cancel</button></div></form>',
            function (f) {
                myName = f.n.value.slice(0, 32); setPref('name', myName);
                send({ t: 'hello', name: myName });
                closeSheet();
                startCall(false, f.topic.value);
            });
    };

    $('codeBtn').onclick = function () { codeSheet(''); };
    function codeSheet(code) {
        sheet('<form><h2>Check in as a guest</h2><p class="hint">The host gave you a six-digit code.</p>' +
            '<input name="c" inputmode="numeric" maxlength="7" placeholder="123 456" value="' + esc(code) + '" required>' +
            '<input name="n" maxlength="32" placeholder="Your name" value="' + esc(myName) + '">' +
            '<div class="row"><button class="act act-go">Check in</button><button type="button" class="act act-quiet" data-close>Cancel</button></div></form>',
            function (f) {
                if (!LT.callSupported || !LT.callSupported()) { toast('This browser cannot send audio. Try another, over https.'); return; }
                if (f.n.value) { myName = f.n.value.slice(0, 32); setPref('name', myName); }
                pendingPassCall = true;
                if (!send({ t: 'hello', name: myName, pass: f.c.value })) { pendingPassCall = false; toast('The studio is not reachable right now.'); return; }
                closeSheet();
            });
    }

    function startCall(asGuest, topic) {
        if (call) return;
        wasPlayingBeforeCall = playing;
        if (playing) stop();
        call = new LT.Call({
            send: send,
            beaconUrl: (ENGINE || '') + '/api/call/away',
            onAway: function (away) { if (!away && call) toast('Welcome back — your mic is live again.'); }
        });
        showBooth(asGuest ? 'Checking in…' : 'Asking for your microphone…');
        call.getMic().then(function () {
            send({ t: 'call', name: myName, topic: topic || '', look: hallLook() });
            call.keepAwake();
            call.mediaControls(function () { endCall('You hung up.'); }, function () { $('muteBtn').onclick(); });
        }, function (err) {
            toast('Microphone: ' + (err && err.name === 'NotAllowedError' ? 'permission was refused.' : (err.message || err)));
            endCall();
        });
    }

    function onCall(m) {
        if (!call) return;
        if (m.state === 'ended' || m.state === 'closed') { endCall(m.reason); return; }
        if (m.token) call.token = m.token;
        if (m.ice) call.ice = m.ice;
        if (!call.pc) { call.connect(); call.setVolume(+vol.value); }
        var text = {
            queued: m.position ? 'You are number ' + m.position + ' in line. You can hear the show — hang tight.' : 'You are in line.',
            screen: 'The host is talking to you. You are not on air yet.',
            onair: 'You are ON AIR — everyone can hear you.',
            backstage: 'You are backstage as a co-host. You hear the show; the host will bring you up.'
        }[m.state] || '';
        showBooth(text + (m.muted ? ' (The host has muted you.)' : '') + (LT.isIOS && LT.isIOS() ? ' — Stay on this page: iPhone pauses your mic if you switch apps.' : ''));
        $('booth').className = 'booth is-' + m.state;
    }

    function showBooth(text) {
        $('booth').hidden = false;
        $('actions').hidden = true;
        $('boothState').textContent = text;
    }

    function endCall(reason) {
        if (call) { send({ t: 'hangup' }); call.end(); }
        call = null;
        $('booth').hidden = true;
        $('actions').hidden = false;
        $('muteBtn').textContent = 'Mute';
        if (reason) toast(reason);
        if (wasPlayingBeforeCall) play();
        render();
    }

    $('hangBtn').onclick = function () { endCall('You hung up.'); };
    $('muteBtn').onclick = function () {
        if (!call) return;
        call.setMuted(!call.muted);
        $('muteBtn').textContent = call.muted ? 'Unmute' : 'Mute';
    };

    // The ring pulses with your own voice so you know it is working.
    setInterval(function () {
        if (!call) return;
        var v = call.level();
        $('ring').style.transform = 'scale(' + (1 + Math.min(v * 1.5, 0.6)) + ')';
    }, 80);

    /* A small line under the booth: is the call's audio actually leaving this
       phone, and arriving from the studio? (For finding out where a guest's
       sound stops.) Reads the call's own counters once a second. */
    var lineLast = null;
    setInterval(function () {
        var pc = call && call.pc, out = $('boothLine');
        if (!pc) { if (out) out.textContent = ''; lineLast = null; return; }
        if (!out) {
            out = document.createElement('div');
            out.id = 'boothLine';
            out.style.cssText = 'font-size:.75em;opacity:.75;margin:-6px 0 10px;font-variant-numeric:tabular-nums';
            $('boothState').parentNode.insertBefore(out, $('boothState').nextSibling);
        }
        pc.getStats().then(function (stats) {
            var sent = 0, got = 0, now = Date.now();
            stats.forEach(function (r) {
                if (r.type === 'outbound-rtp' && (r.kind || r.mediaType) === 'audio') sent += r.bytesSent || 0;
                if (r.type === 'inbound-rtp' && (r.kind || r.mediaType) === 'audio') got += r.bytesReceived || 0;
            });
            var up = 0, down = 0;
            if (lineLast && now > lineLast.at) {
                up = Math.max(0, sent - lineLast.sent) * 8 / (now - lineLast.at);     // kbit/s
                down = Math.max(0, got - lineLast.got) * 8 / (now - lineLast.at);
            }
            lineLast = { at: now, sent: sent, got: got };
            var t = call && call.stream && call.stream.getAudioTracks()[0];
            var mic = !t ? 'no mic' : t.readyState === 'ended' ? 'mic ended' : t.muted ? 'mic paused by the phone' : !t.enabled ? 'muted' : 'mic on';
            out.textContent = 'Line: ' + pc.connectionState + ' · ' + mic + ' · sending ' + Math.round(up) + ' kbps · hearing ' + Math.round(down) + ' kbps';
        }, function () {});
    }, 1000);

    /* ---------- toast ---------- */
    var toastT;
    function toast(msg) {
        var t = $('toast');
        if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
        t.textContent = msg;
        t.className = 'toast show';
        clearTimeout(toastT);
        toastT = setTimeout(function () { t.className = 'toast'; }, 3800);
    }

    /* =========================================================
       THE HALL — the station's pixel room.
       Its code (hall-art.js, hall.js, hall.css) sits next to this
       file; it's loaded the first time someone opens it. It talks
       through this page's station connection, so the radio keeps
       playing and what you say is the station chat.
       LT.openHall() opens it; a #hallBtn on the page does too.
       ========================================================= */
    var HERE = (document.currentScript && document.currentScript.src || '').replace(/[?#].*$/, '').replace(/[^\/]*$/, '');
    var hallSubs = {}, hallView = null, hallLoading = null;
    function hallEmit(ev, d) {
        if (!hallSubs) return;              // before this part of the page has run
        var list = (hallSubs[ev] || []).slice();
        for (var i = 0; i < list.length; i++) { try { list[i](d); } catch (e) {} }
    }
    function nowSong() {
        var live = isLive(), a = live ? null : autodj();
        var np = live ? (status && status.nowPlaying) : (a && a.current);
        return np ? { title: np.title || '', artist: np.artist || '' } : null;
    }
    var hallCore = {
        get state() {
            var tv = station.tv || {};
            return { engineUp: engineUp, live: !!isLive(), name: station.name || '', hallName: hallName(), tvName: tvName(), track: nowSong(), banner: signNow,
                     tv: tv.live && tv.videoId ? { live: true, videoId: tv.videoId } : { live: false }, playing: playing };
        },
        /** The radio, as the play button runs it (the room's TV sound stops it and starts it again). */
        get playing() { return playing; },
        play: function () { if (!playing) play(); },
        stop: function () { if (playing) stop(); },
        get name() { return myName; },
        setName: setMyName,
        get color() { return myColor; },
        setColor: function (c) { myColor = String(c || ''); setPref('color', myColor); if (myName) send({ t: 'hello', name: myName, color: myColor }); },
        get chat() { return chatKept; },
        send: send,
        chatSend: function (text) { return openRequestCmd(text) || send({ t: 'chat', text: text }); },
        /** Seconds this page's player is behind the newest audio it has received; null when not playing.
            (The room adds it to the studio's room delay. Cheap: no network, doesn't touch playback.) */
        streamLag: function () {
            try {
                if (!playing || !audio || audio.paused || !audio.src) return null;
                var b = audio.buffered;
                if (!b || !b.length) return null;
                var lag = b.end(b.length - 1) - audio.currentTime;
                return isFinite(lag) && lag >= 0 ? lag : null;
            } catch (e) { return null; }
        },
        on: function (ev, fn) {
            (hallSubs[ev] = hallSubs[ev] || []).push(fn);
            return function () { hallSubs[ev] = (hallSubs[ev] || []).filter(function (f) { return f !== fn; }); };
        }
    };
    var hallUi = {
        $: function (s, r) { return (r || document).querySelector(s); },
        esc: esc,
        askName: function (core, then) { askName(then); },
        toast: toast
    };
    /* The room's code is loaded by its version (the station says which), so a new one shows up
       straight away; an open room that's fallen behind says so, once. */
    var hallV = '', hallGot = '', hallTold = false;
    function noteHall(v) {
        hallV = String(v);
        if (hallGot && hallGot !== hallV && !hallTold) { hallTold = true; toast(hallName() + ' has been updated — reload the page for the newest (games and all).'); }
    }
    function loadHall() {
        if (hallLoading) return hallLoading;
        var v = hallV || Math.floor(Date.now() / 3600000);
        hallGot = hallV;
        hallLoading = new Promise(function (resolve, reject) {
            var css = document.createElement('link');
            css.rel = 'stylesheet'; css.href = HERE + 'hall.css?v=' + v;
            document.head.appendChild(css);
            var left = ['hall-art.js', 'hall.js'];
            (function next() {
                if (!left.length) return resolve();
                var s = document.createElement('script');
                s.src = HERE + left.shift() + '?v=' + v;
                s.onload = next;
                s.onerror = function () { hallLoading = null; reject(new Error(hallName() + ' didn’t load.')); };
                document.head.appendChild(s);
            })();
        });
        return hallLoading;
    }
    /** /request in chat: the request window (the room's own when you're in it). True when it was that. */
    function openRequestCmd(text) {
        if (!/^\/(request|req|r)(\s|$)/i.test(text)) return false;
        if ($('reqBtn').hidden) { toast('Requests are closed right now.'); return true; }
        var hall = document.getElementById('hallPage'), hr = hall && !hall.hidden && hall.querySelector('[data-hreq]');
        if (hr && hr.onclick) hr.onclick(); else $('reqBtn').click();
        return true;
    }
    /** The request picker in a panel inside the room (🎵 again or ✕ closes it). */
    function hallRequest(box) {
        var old = box.querySelector('.hall-req');
        if (old) { old.parentNode.removeChild(old); return; }
        var p = document.createElement('div');
        p.className = 'hall-req req-panel';
        p.innerHTML = '<div class="hall-req-top"><b>🎵 Request a song</b><button type="button" data-x title="Close">✕</button></div><div class="hall-req-body"></div>';
        box.appendChild(p);
        p.querySelector('[data-x]').onclick = function () { p.parentNode.removeChild(p); };
        requestBrowser(p.querySelector('.hall-req-body'), { noTv: true });     // (the room has its own 📥 for videos)
    }
    /** The room's top bar: request, skip and call in, whenever the page itself offers them. */
    var boothHome = null;
    function paintHallBar() {
        var box = document.getElementById('hallPage');
        if (!box) return;
        var rq = box.querySelector('[data-hreq]'), sk = box.querySelector('[data-hskip]'), cl = box.querySelector('[data-hcall]');
        rq.hidden = $('reqBtn').hidden;
        // Off air, while the AutoDJ plays: vote this song off, and see how close the vote is.
        sk.hidden = !skipNow;
        if (skipNow) {
            var voted = hasSkipped(skipNow.id);
            sk.innerHTML = skipNow.skipped ? '⏭<span class="hn"> Skipped</span>' : '⏭ <span class="hn">' + (voted ? 'Voted' : 'Skip') + ' </span>' + skipNow.votes + '/' + skipNow.needed;
            sk.disabled = skipNow.skipped;
            sk.classList.toggle('on', voted && !skipNow.skipped);
            sk.title = skipNow.skipped ? 'Listeners voted this song off.' : voted ? 'You voted to skip this song — ' + skipNow.votes + ' of the ' + skipNow.needed + ' votes needed.'
                : 'Vote to skip this song: ' + skipNow.votes + ' of the ' + skipNow.needed + ' votes needed (more than half of the ' + skipNow.listeners + ' listening).';
        }
        cl.hidden = $('callBtn').hidden;
    }
    function closeHall() {
        var box = document.getElementById('hallPage');
        var booth = $('booth');
        if (booth && boothHome && booth.parentNode === box) boothHome[0].insertBefore(booth, boothHome[1]);
        boothHome = null;
        if (hallView) { hallView.close(); hallView = null; }
        if (box) box.parentNode.removeChild(box);
        document.removeEventListener('keydown', hallEsc);
    }
    function hallEsc(e) {
        // Esc leaves, unless it's closing the look picker or leaving the chat box.
        if (e.key !== 'Escape' || !$('sheet').hidden) return;
        var t = e.target;
        if (t && /input|textarea/i.test(t.tagName)) return;
        var look = document.querySelector('#hallPage .hall-look');
        if (look && !look.hidden) return;
        closeHall();
    }
    LT.openHall = function () {
        if (document.getElementById('hallPage')) return;
        loadHall().then(function () {
            if (document.getElementById('hallPage') || !window.HallView) return;
            var box = document.createElement('div');
            box.id = 'hallPage'; box.className = 'hall-page';
            box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', hallName());
            // Under this page's sheets (the name prompt), over everything else.
            var z = parseInt(getComputedStyle($('sheet')).zIndex, 10);
            if (z > 1) box.style.zIndex = String(z - 1);
            // On a phone the words drop out of the bar (.hn) and only the icons stay.
            box.innerHTML = '<div class="hall-page-top"><span class="hp-title">🕺 <span class="hn">' + esc(hallName()) + '</span></span>' +
                '<button type="button" data-hreq title="Request a song" hidden>🎵</button>' +
                '<button type="button" data-hskip title="Vote to skip this song" hidden>⏭</button>' +
                '<button type="button" data-hcall title="Call the show" hidden>📞</button>' +
                '<button type="button" data-play title="Play or pause the radio">' + (playing ? '❚❚' : '▶') + '</button>' +
                '<input type="range" class="hall-vol" min="0" max="1" step="0.02" aria-label="Volume" title="Volume">' +
                '<button type="button" data-close title="Back to the page (Esc)">✕<span class="hn"> Leave</span></button></div><div class="hall-page-body"></div>';
            document.body.appendChild(box);
            box.querySelector('[data-close]').onclick = closeHall;
            // The radio's own play button and volume, up here too (the page's are under the room).
            box.querySelector('[data-play]').onclick = function () { playing ? stop() : play(); };
            var hv = box.querySelector('.hall-vol');
            hv.value = vol.value;
            hv.oninput = function () { vol.value = hv.value; vol.oninput(); };
            if (NO_VOLUME) { hv.hidden = true; hv.parentNode.insertBefore(muteButton('hall-mute'), hv); }
            // Request, skip and call in without leaving: the page's own flows, over the room.
            box.querySelector('[data-hreq]').onclick = function () {
                // AutoDJ: the request picker in a panel right in the room. Live: the station's own request search.
                if (requestMode() === 'autodj') return hallRequest(box);
                $('reqBtn').click();
            };
            box.querySelector('[data-hskip]').onclick = function () { skipVote(); };
            box.querySelector('[data-hcall]').onclick = function () { $('callBtn').click(); };
            // The call booth comes along into the room while it's open (and goes back after).
            var booth = $('booth');
            if (booth) { boothHome = [booth.parentNode, booth.nextSibling]; box.appendChild(booth); }
            paintHallBar();
            document.addEventListener('keydown', hallEsc);
            hallView = window.HallView(box.querySelector('.hall-page-body'), { core: hallCore, ui: hallUi });
        }, function (e) { toast(e.message); });
    };
    if ($('hallBtn')) $('hallBtn').onclick = function () { LT.openHall(); };

    /* ---------- go ---------- */
    LT.listener = { toast: toast, isLive: isLive, play: play, stop: stop };
    render();
    if (POINTER) {
        loadPointer(function () { setTimeout(pollPanel, HAS_ENGINE ? 2500 : 0); });
        // Lost the studio (or never had it)? Look again often: the PC may have
        // come on, or the tunnel may have a new address. The file is tiny.
        setInterval(function () { if (!engineUp) loadPointer(); }, 15000);
    } else {
        connect();
        // Give the engine a moment to answer before asking the panel ourselves.
        setTimeout(pollPanel, HAS_ENGINE ? 2500 : 0);
    }
    // Back to the page (phones freeze background tabs), or back online: look now.
    document.addEventListener('visibilitychange', function () { if (!document.hidden) findStudioNow(); });
    window.addEventListener('online', findStudioNow);
    if (qs('pass')) codeSheet(qs('pass'));
    // ?listen=1: start the show (if the browser lets a page play by itself).
    if (qs('listen')) setTimeout(function () { if (!playing) play(); }, 600);
})();
