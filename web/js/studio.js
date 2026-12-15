/* =============================================================
   STUDIO PAGE — glue between the engine, the mixer and the UI.
   Everything arrives on one socket; everything is dispatched
   from here and nowhere else.
   ============================================================= */
(function () {
    'use strict';

    const LT = window.LT;
    const { $ } = LT;
    const M = LT.mixer;
    const UI = LT.Console;
    let sock = null;
    let live = false;
    let claim = 0;            // when this window was opened as the studio
    let build = '';

    /* The studio's settings live in this browser, and a copy in the engine
       (/api/studio/prefs): a Studio opened in another browser on this machine
       starts with the same devices and switches. */
    const prefKeys = () => { const o = {}; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith('lt.') && k !== 'lt.session') o[k.slice(3)] = localStorage.getItem(k); } } catch {} return o; };
    let prefT = null;
    const pushPrefs = () => LT.api('/api/studio/prefs', { method: 'POST', body: prefKeys() }).catch(() => {});
    async function syncPrefs() {
        if (!Object.keys(prefKeys()).length) {
            try {
                const kept = await LT.api('/api/studio/prefs');
                // Parts of the page read their settings as it loads: once more, with them.
                if (Object.keys(kept || {}).length) {
                    for (const [k, v] of Object.entries(kept)) localStorage.setItem('lt.' + k, v);
                    location.reload();
                    return new Promise(() => {});
                }
            } catch {}
        }
        LT.onPref = () => { clearTimeout(prefT); prefT = setTimeout(pushPrefs, 1500); };
        pushPrefs();
    }

    async function start() {
        $('#startBtn').disabled = true;
        $('#startBtn').textContent = 'Starting…';
        try {
            await syncPrefs();
            await M.start();
        } catch (e) {
            $('#startErr').textContent = 'Could not start audio: ' + e.message;
            $('#startBtn').disabled = false;
            $('#startBtn').textContent = 'Try again';
            return;
        }
        $('#gate').remove();

        UI.init({ role: 'studio', send: (o) => sock && sock.send(o) });
        M.signal = (o) => sock && sock.send(o);
        LT.daw && LT.daw.mount();
        M.onState = (st) => sock && sock.send({ t: 'studio-state', state: st });
        M.onLevels = (l) => { UI.levels(l); UI.peerLevels(l); sock && sock.send({ t: 'levels', l }); };

        claim = Date.now();
        connect();

        // Closing the studio mid-show hands the station back to AutoDJ.
        window.addEventListener('beforeunload', (e) => { if (live) { e.preventDefault(); e.returnValue = ''; } });
    }

    function connect() {
        sock = LT.socket(LT.wsUrl('/ws?claim=' + claim), {
            onClose: () => UI.setLink(false),
            onOpen: () => {
                UI.setLink(true);
                M.onState(M.state());
                M.reannounce && M.reannounce();
                const held = [...M.peers.entries()].filter(([, p]) => p.pc.connectionState === 'connected').map(([id]) => id);
                sock.send({ t: 'studio-peers', ids: held });
            },
            onMessage: async (m) => {
                switch (m.t) {
                    case 'welcome':
                        UI.chatReset(m.chat);
                        if (m.pins) UI.chatPins(m.pins);
                        if (!build) build = m.build;
                        else if (m.build && m.build !== build) UI.staleBuild();
                        break;
                    case 'control':
                        live = m.state.live.on;
                        M.live = live;
                        heads(m.state);
                        {
                            const tc = (m.state.config.chat && m.state.config.chat.toChattable) || {};
                            LT.chatBridge.sync({ on: tc.on, every: tc.everySec, room: m.state.config.station.chattable, live });
                        }
                        UI.update(m.state);
                        M.autodjSync({ live, url: m.state.config.station.listenUrl });
                        break;
                    case 'cmd':
                        if (m.c === 'vm.preview') { try { await LT.vm.preview(m.a.id); } catch (e) { LT.toast(e.message, 'bad'); UI.previewEnded && UI.previewEnded(); } break; }
                        try { await M.command(m.c, m.a || {}); }
                        catch (e) { LT.toast(e.message, 'bad'); }
                        break;
                    case 'encoder': {
                        const s = UI.state();
                        M.setEncoder(m.on, s ? s.config.source.bitrate : 128);
                        break;
                    }
                    case 'roster': M.setRoster(m.people); break;
                    case 'rtc': M.onRtc(m.from, m.data); break;
                    case 'ice': LT.iceRelay = m.servers || []; break;      // the call relay (engine/turn.js)
                    case 'peer-gone': M.dropPeer(m.id); break;
                    case 'banks-changed': M.loadBanks(); break;
                    case 'vm-process': LT.vm.process(); break;
                    case 'notice': LT.toast(m.text, 'ok'); break;
                    case 'resumed': LT.toast(`Engine is back.${m.live ? ' You are on air again.' : ''}${m.rec ? ' Recording resumed in a new file.' : ''}`, 'ok'); break;
                    case 'chat': UI.chatAdd(m.msg); LT.chatBridge.onChat(m.msg); break;
                    case 'chat-hide': UI.chatHide(m.id); LT.chatBridge.onHide(m.id); break;
                    case 'chat-pins': UI.chatPins(m.pins); break;
                    case 'pass': UI.onPass(m.pass); break;
                    case 'error': LT.toast(m.message, 'bad'); break;
                    case 'bye':
                        sock.close();
                        if (m.reason === 'other-window') standDown();
                        else LT.toast(m.reason, 'warn');
                        break;
                }
            }
        });
    }

    /* Ring the monitor when someone new calls in or a voicemail arrives.
       The first state after (re)connecting only sets the baseline, so a
       reload never rings for people already there. A caller who drops and
       resumes keeps their id and does not ring twice. */
    let seenPeople = null, seenVm = null;
    function heads(st) {
        const ids = new Set((st.people || []).map(p => p.id));
        const vm = st.voicemail ? (st.voicemail.ready || 0) + (st.voicemail.pending || 0) : 0;
        if (seenPeople) {
            if ([...ids].some(id => !seenPeople.has(id))) M.chime('call');
            else if (vm > seenVm) M.chime('vm');
        }
        seenPeople = ids; seenVm = vm;
    }

    /* Another window has the studio. Go completely quiet — no second
       mixer playing over the first — and say so, with a way back. */
    function standDown() {
        live = false;
        M.setEncoder(false);
        try { M.deck.el.pause(); } catch {}
        for (const id of [...M.peers.keys()]) M.dropPeer(id);
        if (M.ctx) M.ctx.suspend();
        UI.standDown(() => {
            if (M.ctx) M.ctx.resume();
            claim = Date.now();
            connect();
        });
    }

    document.addEventListener('DOMContentLoaded', () => {
        $('#startBtn').addEventListener('click', start);
        // A new station: the welcome page first (web/js/first-run.js); ?setup opens it again.
        LT.firstRun.maybe(new URLSearchParams(location.search).has('setup'));
    });
})();
