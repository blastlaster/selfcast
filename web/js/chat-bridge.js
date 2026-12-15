/* =============================================================
   CHAT → CHATTABLE — the live chat finds its way into the
   community room while the show is on, a little at a time.

   The studio keeps the station's Chattable room open out of
   sight. Once a minute it posts one message, as "SelfCast Studio", that
   carries everything said in the station chat since the last
   one:  📻 Night Owl: hi! ┊ Sam: welcome in

   One post a minute keeps well clear of Chattable's spam guard,
   and the minute's wait doubles as a moderation window: a
   message hidden before its turn comes is never copied. When
   the show ends, whatever is left goes out on the same clock.

   Chattable has no server API; its own page script
   (chattable.sendMessage) is the only way to post, which is why
   this lives in the studio window and not in the engine.
   ============================================================= */
(function () {
    'use strict';

    const LT = window.LT;
    const B = LT.chatBridge = {};
    const SCRIPT = 'https://iframe.chat/scripts/main.min.js';
    const MAX = 900;                 // characters per post; the rest waits for the next one
    const SEP = ' ┊ ';

    let want = { on: false, room: '', every: 60, live: false };
    let buf = [];                    // { id, text } in the order they were said
    let collecting = false;          // copying is on and the show is live
    let timer = null, frame = null, ready = null, room = '';
    let state = { posting: false, lastAt: 0, error: '', sent: 0 };

    /* ---------- what gets copied ---------- */
    const flat = (s) => String(s || '').replace(/\s+/g, ' ').trim();

    /** One chat message as it reads in the room, or '' for things that are not chat. */
    B.line = function (m) {
        if (!m || m.role === 'system' || m.hidden) return '';
        const text = flat(m.text);
        if (!text) return '';
        return (m.role === 'request' ? `${flat(m.name)} ` : `${flat(m.name)}: `) + text;
    };

    /** The next post: as many waiting lines as fit, oldest first. Returns { text, count }. */
    B.compose = function (lines, max = MAX) {
        let text = '📻 ', count = 0;
        for (const l of lines) {
            const piece = (count ? SEP : '') + l;
            if (count && text.length + piece.length > max) break;
            text += count ? piece : piece.slice(0, max - text.length);     // one huge line is cut, never stuck
            count++;
        }
        return { text, count };
    };

    /* ---------- the room, kept open out of sight ---------- */
    function loadScript(src) {
        return new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = src;
            s.onload = resolve;
            s.onerror = () => reject(new Error('Chattable did not load.'));
            document.head.appendChild(s);
        });
    }

    function open(r) {
        if (ready && room === r) return ready;
        close();
        room = r;
        frame = document.createElement('iframe');
        frame.id = 'chattable';                         // Chattable's script looks for this id
        frame.title = 'Chattable (copying the live chat)';
        frame.setAttribute('aria-hidden', 'true');
        frame.tabIndex = -1;
        // Off screen rather than display:none: the room has to load and run.
        frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:360px;height:520px;border:0;';
        frame.src = 'https://iframe.chat/embed?chat=' + encodeURIComponent(r);
        document.body.appendChild(frame);
        const loaded = new Promise((res) => frame.addEventListener('load', res, { once: true }));
        // Careful: an element with id="chattable" makes window.chattable the iframe itself
        // until Chattable's script defines the real one. Look for the function, not the name.
        const haveLib = () => window.chattable && typeof window.chattable.sendMessage === 'function';
        ready = Promise.race([
            Promise.all([haveLib() ? null : loadScript(SCRIPT), loaded]).then(() => window.chattable.initialize({})).then(hush),
            new Promise((_, reject) => setTimeout(() => reject(new Error('Chattable took too long to open.')), 30000))
        ]);
        ready.catch(() => { ready = null; });
        return ready;
    }

    /* No ping. The room plays its new-message sound for every post, our own included, and
       this copy is out of sight: a ping a minute in the host's ears (and maybe on air). The
       room takes its sound from its stylesheet's --notification-sfx, and "none" is silence.
       Kept as the room's stylesheet too, so a redraw of the room keeps it quiet. */
    const QUIET_CSS = 'body { --notification-sfx: none; }';
    function hush() {
        try {
            window.chattableStylesheet = QUIET_CSS;
            window.chattable.sendMessageToFrame(QUIET_CSS);
        } catch { /* an older Chattable: it pings, but the copying still works */ }
    }

    function close() {
        if (frame) frame.remove();
        frame = null; ready = null; room = '';
    }

    /* ---------- the clock ---------- */
    async function tick() {
        if (!buf.length) {
            if (!collecting) stop();                   // show over and everything is out
            return;
        }
        if (state.posting) return;
        state.posting = true;
        try {
            await open(want.room);
            const { text, count } = B.compose(buf.map(x => x.text));
            window.chattable.sendMessage(text, 'SelfCast Studio', '📻', false);
            buf.splice(0, count);
            state.sent += count;
            state.lastAt = Date.now();
            state.error = '';
        } catch (e) {
            // Keep the lines; try again next minute. Say so once, not every minute.
            if (!state.error) LT.toast('Copying chat to Chattable: ' + (e.message || e) + ' Trying again each minute.', 'warn');
            state.error = e.message || String(e);
            ready = null;
        } finally {
            state.posting = false;
        }
    }

    function start() {
        if (timer) return;
        timer = setInterval(tick, Math.max(30, want.every) * 1000);
        open(want.room).catch(() => {});               // warm it up before the first post
    }

    function stop() {
        clearInterval(timer);
        timer = null;
        close();
    }

    /* ---------- what the studio tells it ---------- */
    /** Called with every control state: copying on/off, the room, and whether the show is live. */
    B.sync = function ({ on, room: r, every, live }) {
        const roomChanged = r !== want.room;
        want = { on: !!on, room: String(r || ''), every: Number(every) || 60, live: !!live };
        const go = want.on && want.room && want.live;
        if (go && roomChanged && timer) { stop(); }
        if (go) { collecting = true; start(); }
        else {
            collecting = false;
            if (!want.on || !want.room) { buf = []; stop(); }      // switched off: drop what is waiting
            // Show over: the timer keeps going until the last lines are out.
        }
    };

    B.onChat = function (m) {
        // Off air too: the Hall talks in the station chat whenever the station is on.
        const offAir = want.on && !!want.room;
        if (!collecting && !offAir) return;
        const text = B.line(m);
        if (!text) return;
        buf.push({ id: m.id, text });
        if (!collecting) start();
    };

    /** Hidden by a moderator before its turn: it never leaves the station. */
    B.onHide = function (id) { buf = buf.filter(x => x.id !== id); };

    B.status = function () {
        return { on: want.on, room: want.room, active: !!timer, waiting: buf.length, ...state };
    };
})();
