/* =============================================================
   MIXER — the studio's sound. Runs only on the host PC.

   Signal flow:

     mic / line ─┐
     remote hosts├─ strip (trim → fx → fader → mute → on-air) ─┬─ voiceBus ──┐
     co-hosts    │                                             └─ each other peer's return
     callers    ─┘                                                          │
     deck ──── strip ── musicBus ── duck ──┐                                ├─ program ─ limiter ─ master ─┬─ encoder (MP3 → engine)
     soundboard ────── sfxBus ─────────────┼── returnBed ───────────────────┘                             └─ monitor (see below)
     line (DAW) ────── strip ──────────────┘

   The MONITOR is its own mix, not a copy of the programme: music, pads,
   callers and co-hosts, but none of this PC's own inputs unless the
   host asks to hear one (🎧). A mic or looper that already lets you
   hear yourself would otherwise hear you twice, and an interface that
   feeds the computer's sound back into its input (an RC-505, many
   mixers) would put that second copy on air as an echo.

   Every remote person hears "returnBed + every on-air voice except
   their own" — a mix-minus — so nobody hears themselves echo back
   a second late. Callers waiting in the queue hear the same thing:
   the show, live, with no delay, instead of hold music.
   ============================================================= */
(function () {
    'use strict';

    const LT = window.LT;
    const RATE = 44100;

    const M = LT.mixer = {
        ctx: null,
        strips: new Map(),     // id -> strip
        peers: new Map(),      // person id -> { pc, strip, dest, audioEl, person }
        roster: [],
        deck: {
            el: null, strip: null, track: null, queue: [], playing: false, fading: false, pauseAfter: false,
            history: [],            // what actually went out, newest first
            logged: false,
            // When the queue runs out: 'off' stops; 'playlist' or 'library' keeps going.
            autoFill: LT.pref('autoFill', { mode: 'off', playlist: '', shuffle: true }),
            refilling: false,
            // Shuffle: the queue plays in a random order and no song plays
            // twice until every one has had its turn.
            shuffle: { on: LT.pref('shuffle', false), played: new Set() }
        },
        resumeAfterCalls: LT.pref('resumeAfterCalls', true),
        sfx: { banks: [], bank: 0, buffers: new Map(), playing: new Set() },
        duck: { on: true, level: 0.25, active: false, quietSince: 0 },
        monitor: { on: true, gain: 0.9, sink: LT.pref('monitorSink', ''), sinks: [], canPickSink: false },
        autodjMon: { want: LT.pref('autodjMonitor', false), playing: false, el: null, url: '', live: false },
        // The finished show mix on a device of its own, for OBS (a virtual cable).
        progOut: { sink: LT.pref('programOutSink', ''), el: null, bus: null, error: '' },
        recordCalls: LT.pref('recordCalls', false),
        alerts: LT.pref('alerts', true),
        hearFx: LT.pref('hearFx', true),      // your own echo/reverb tail in the monitor
        live: false,
        // Dead air: nothing going out while live. Warn at 8 s; at 30 s start the music.
        deadAir: { since: 0, on: false, warnedAt: 0, failover: LT.pref('deadAirFailover', true) },
        callRecs: new Map(),     // peer id -> { rec, chunks, name, at }
        privateTalk: false,
        privateTo: null,         // talkback: the one person private talk goes to (else whoever is being screened)
        encoder: { on: false, worker: null, node: null, socket: false },
        devices: [],
        noDeviceInputs: false, // true: the page brings its own mic, so none from the browser's devices
        onState: null,         // set by the studio page
        onLevels: null
    };

    /* =========================================================
       BUILD
       ========================================================= */
    M.start = async function () {
        const ctx = M.ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: RATE, latencyHint: 'interactive' });
        if (ctx.state === 'suspended') await ctx.resume();

        M.voiceBus = ctx.createGain();
        M.musicBus = ctx.createGain();
        M.duckGain = ctx.createGain();
        M.sfxBus = ctx.createGain();
        M.lineBus = ctx.createGain();
        M.returnBed = ctx.createGain();     // everything except voices
        M.program = ctx.createGain();
        M.cueBus = ctx.createGain();        // screened callers: host hears, air does not

        M.musicBus.connect(M.duckGain);
        M.duckGain.connect(M.returnBed);
        // Pads land on sfxBus, then pass through their own EQ and limiter
        // (a channel like any other) before reaching the air and the monitor.
        M.sfxTone = makeTone(ctx);
        M.sfxOut = ctx.createGain();
        M.sfxBus.connect(M.sfxTone.input);
        M.sfxTone.eqOut.connect(M.sfxTone.post);
        M.sfxTone.out.connect(M.sfxOut);
        M.sfxOut.connect(M.returnBed);
        M.lineBus.connect(M.returnBed);
        M.returnBed.connect(M.program);
        M.voiceBus.connect(M.program);

        // A gentle leveller then a brick wall, so the stream never clips
        // however hot a caller or a record comes in.
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -18; comp.knee.value = 12; comp.ratio.value = 3;
        comp.attack.value = 0.01; comp.release.value = 0.25;
        const limit = ctx.createDynamicsCompressor();
        limit.threshold.value = -2; limit.knee.value = 0; limit.ratio.value = 20;
        limit.attack.value = 0.002; limit.release.value = 0.1;
        // The limiters add their own make-up gain and let the odd transient
        // through, and an MP3 decodes a little hotter than it went in. A
        // last soft ceiling keeps every peak under -1 dB: untouched below
        // -3 dB, rounded off above, never a hard clip.
        const ceilIn = ctx.createGain(); ceilIn.gain.value = 0.5;      // the curve spans ±2.0
        const ceiling = ctx.createWaveShaper();
        const N = 4096, curve = new Float32Array(N), knee = 0.7, top = 0.89;
        for (let i = 0; i < N; i++) {
            const x = (i / (N - 1) * 2 - 1) * 2, a = Math.abs(x);
            const y = a <= knee ? a : knee + (top - knee) * Math.tanh((a - knee) / (top - knee));
            curve[i] = Math.sign(x) * y;
        }
        ceiling.curve = curve; ceiling.oversample = '4x';
        M.master = ctx.createGain();
        M.program.connect(comp); comp.connect(limit); limit.connect(ceilIn); ceilIn.connect(ceiling); ceiling.connect(M.master);

        M.masterMeter = meter(M.master);
        M.voiceMeter = meter(M.voiceBus, 2048);      // ~43 ms a look: with the 50 ms tick it sees nearly all of what's said

        M.monitorMix = ctx.createGain();
        M.duckGain.connect(M.monitorMix);          // music, as it goes out (ducked)
        M.sfxOut.connect(M.monitorMix);            // pads
        M.cueBus.connect(M.monitorMix);            // a caller being screened
        M.monitorGain = ctx.createGain();
        M.monitorGain.gain.value = M.monitor.gain;
        M.monitorMix.connect(M.monitorGain);
        M.monitorGain.connect(ctx.destination);
        // Where the monitor plays. Pointing it at headphones that are not
        // the broadcast interface means nothing can loop back into a mic.
        M.monitor.canPickSink = typeof ctx.setSinkId === 'function';
        if (M.monitor.canPickSink && M.monitor.sink) {
            M.monitor.sink = await savedOutput('monitorSink', M.monitor.sink);
            try { await ctx.setSinkId(M.monitor.sink); } catch { M.monitor.sink = ''; }
        }

        // Program out: exactly what goes on air, on its own output.
        M.progOut.bus = ctx.createGain();
        M.master.connect(M.progOut.bus);
        M.progOut.dest = ctx.createMediaStreamDestination();
        M.progOut.bus.connect(M.progOut.dest);
        if (M.progOut.sink) M.progOut.sink = await savedOutput('programOutSink', M.progOut.sink);
        if (M.progOut.sink) programOut(M.progOut.sink, { quiet: true }).catch(() => {});

        // Encoder tap
        await ctx.audioWorklet.addModule('/js/pcm-worklet.js');
        M.encoder.node = new AudioWorkletNode(ctx, 'pcm-tap', { numberOfInputs: 1, numberOfOutputs: 0, channelCount: 2, channelCountMode: 'explicit' });
        M.master.connect(M.encoder.node);

        // Deck
        const el = M.deck.el = new Audio();
        el.crossOrigin = 'anonymous';
        el.preload = 'auto';
        const deckSrc = ctx.createMediaElementSource(el);
        M.deck.strip = makeStrip({ id: 'deck', name: 'Music', kind: 'deck', input: deckSrc, bus: M.musicBus });
        el.addEventListener('ended', () => { deckSong(false); onEnded(); });
        el.addEventListener('play', () => { M.deck.playing = true; report(); });
        el.addEventListener('playing', () => {
            deckSong(true);
            const t = M.deck.track;
            if (!t || M.deck.logged) return;
            M.deck.logged = true;
            if (M.deck.shuffle.on && !keepsOrder(t)) M.deck.shuffle.played.add(t.id);
            M.deck.history.unshift({ id: t.id, title: t.title, artist: t.artist, requestedBy: t.requestedBy || '', auto: !!t.auto, at: Date.now() });
            M.deck.history.length = Math.min(M.deck.history.length, 50);
            report();
        });
        el.addEventListener('pause', () => { deckSong(false); M.deck.playing = false; if (cm.active && !el.ended) cm.pausedDuring = true; report(); });
        el.addEventListener('error', () => { if (M.deck.track) { LT.toast(`Could not play ${M.deck.track.title}`, 'bad'); deckNext(); } });

        // SFX strip is just a fader on the bus
        M.strips.set('sfx', { id: 'sfx', name: 'Soundboard', kind: 'sfx', fader: M.sfxTone.post, mute: M.sfxOut, tone: M.sfxTone, gain: 1, muted: false, fx: null, meter: meter(M.sfxOut), outs: [] });

        await refreshDevices();
        navigator.mediaDevices.addEventListener && navigator.mediaDevices.addEventListener('devicechange', refreshDevices);
        // Outputs chosen before their names were kept: keep them now.
        for (const k of ['monitorSink', 'programOutSink']) if (LT.pref(k, '') && !LT.pref(k + 'Label', '')) keepOutputName(k, LT.pref(k, ''));

        const saved = LT.pref('inputs', null);
        if (M.noDeviceInputs) { /* the page adds its own mic */ }
        else if (saved && saved.length) {
            for (const i of saved) { try { await M.addInput(i); } catch (e) { LT.toast(`${i.label || 'Input'}: ${e.message}`, 'warn'); } }
        } else {
            try { await M.addInput({ kind: 'mic', label: 'Mic' }); } catch (e) { LT.toast('No microphone: ' + e.message, 'warn'); }
        }

        await M.loadBanks();
        setInterval(tick, 50);
        setInterval(() => report(), 5000);
        report();
    };

    /** 1 kHz level of a node, in dB — for listening for the echo-check tone. */
    function spectrum(node) {
        const a = M.ctx.createAnalyser();
        a.fftSize = 2048;
        a.smoothingTimeConstant = 0.3;
        node.connect(a);
        const buf = new Float32Array(a.frequencyBinCount);
        return (hz) => {
            a.getFloatFrequencyData(buf);
            const bin = Math.round(hz / (M.ctx.sampleRate / a.fftSize));
            return Math.max(buf[bin - 1], buf[bin], buf[bin + 1]);
        };
    }

    function meter(node, size = 512) {
        const a = M.ctx.createAnalyser();
        a.fftSize = size;
        a.smoothingTimeConstant = 0;
        node.connect(a);
        const buf = new Float32Array(a.fftSize);
        return () => {
            a.getFloatTimeDomainData(buf);
            let peak = 0;
            for (let i = 0; i < buf.length; i++) { const v = Math.abs(buf[i]); if (v > peak) peak = v; }
            return peak;
        };
    }

    /* =========================================================
       STRIPS
       ========================================================= */

    /** Build the vocal-effects chain. All paths exist; knobs just open them. */
    function makeFx(ctx) {
        const input = ctx.createGain(), out = ctx.createGain();
        /* Each effect is wired in only while it's on (and for its tail after): an idle
           reverb or echo still costs the sound card its full share of work, and with one
           of these on every channel and every Tracks track, a busy PC ran out of time and
           crackled. `link` connects or (a moment later, once it has faded) disconnects. */
        const links = new Map();
        function link(key, on, from, to, tailMs) {
            const l = links.get(key) || { on: false, t: 0 };
            links.set(key, l);
            clearTimeout(l.t); l.t = 0;
            if (on && !l.on) { from.connect(to); l.on = true; }
            else if (!on && l.on) l.t = setTimeout(() => { l.t = 0; if (l.on) { try { from.disconnect(to); } catch { /* gone */ } l.on = false; } }, tailMs);
        }

        // Telephone: band-limit and a little grit.
        const teleDry = ctx.createGain(), teleWet = ctx.createGain();
        const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 450;
        const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3200;
        const shaper = ctx.createWaveShaper();
        const curve = new Float32Array(1024);
        for (let i = 0; i < 1024; i++) { const x = i / 512 - 1; curve[i] = Math.tanh(x * 2.5); }
        shaper.curve = curve;
        const mid = ctx.createGain();
        input.connect(teleDry); teleDry.connect(mid);
        hp.connect(lp); lp.connect(shaper); shaper.connect(teleWet); teleWet.connect(mid);

        // Robot: ring modulation (the oscillator only once someone wants a robot).
        const robotDry = ctx.createGain(), robotWet = ctx.createGain(), ring = ctx.createGain();
        ring.gain.value = 0;
        let osc = null;
        const post = ctx.createGain();
        mid.connect(robotDry); robotDry.connect(post);
        ring.connect(robotWet); robotWet.connect(post);

        post.connect(out);

        // Echo: feedback delay.
        const delay = ctx.createDelay(2); delay.delayTime.value = 0.32;
        const fb = ctx.createGain(); fb.gain.value = 0.38;
        const echoWet = ctx.createGain(); echoWet.gain.value = 0;
        delay.connect(fb); delay.connect(echoWet); echoWet.connect(out);         // (fb → delay: while it's on)

        // Reverb: a generated room, no impulse files to ship (made the first time it's used).
        let conv = null;
        const revWet = ctx.createGain(); revWet.gain.value = 0;
        revWet.connect(out);
        function room() {
            if (conv) return conv;
            conv = ctx.createConvolver();
            const len = Math.floor(ctx.sampleRate * 2.2);
            const ir = ctx.createBuffer(2, len, ctx.sampleRate);
            for (let c = 0; c < 2; c++) {
                const d = ir.getChannelData(c);
                for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
            }
            conv.buffer = ir;
            conv.connect(revWet);
            return conv;
        }

        // Just the tails, for the host's monitor: they already hear their
        // dry voice through their own interface.
        const wet = ctx.createGain();
        echoWet.connect(wet); revWet.connect(wet);

        // `on` is the bypass: flipping it keeps every setting for later.
        const state = { on: true, echo: 0, reverb: 0, tele: false, robot: false, delayMs: 320 };
        function apply(s) {
            Object.assign(state, s || {});
            const t = ctx.currentTime;
            const on = state.on !== false;
            const tele = on && state.tele, robot = on && state.robot;
            const echo = on ? Math.max(0, Math.min(1, state.echo)) : 0, reverb = on ? Math.max(0, Math.min(1, state.reverb)) : 0;
            link('tele', tele, input, hp, 200);
            if (robot && !osc) { osc = ctx.createOscillator(); osc.frequency.value = 55; osc.connect(ring.gain); osc.start(); }
            link('robot', robot, mid, ring, 200);
            // The echo and the room keep going until their tails have died away.
            const echoTail = 200 + Math.max(60, Math.min(1500, state.delayMs)) * 30;
            link('echo', echo > 0, post, delay, echoTail);
            link('echoFb', echo > 0, fb, delay, echoTail);
            if (reverb > 0) room();
            if (conv) link('reverb', reverb > 0, post, conv, 3000);
            teleDry.gain.setTargetAtTime(tele ? 0 : 1, t, 0.02);
            teleWet.gain.setTargetAtTime(tele ? 1 : 0, t, 0.02);
            robotDry.gain.setTargetAtTime(robot ? 0 : 1, t, 0.02);
            robotWet.gain.setTargetAtTime(robot ? 1 : 0, t, 0.02);
            echoWet.gain.setTargetAtTime(echo * 0.7, t, 0.03);
            revWet.gain.setTargetAtTime(reverb * 0.8, t, 0.03);
            delay.delayTime.setTargetAtTime(Math.max(60, Math.min(1500, state.delayMs)) / 1000, t, 0.05);
        }
        apply();
        return { input, out, wet, apply, state };
    }

    /** Three-band EQ and a switchable limiter, on every channel. */
    function makeTone(ctx) {
        const low = ctx.createBiquadFilter(); low.type = 'lowshelf'; low.frequency.value = 120;
        const mid = ctx.createBiquadFilter(); mid.type = 'peaking'; mid.frequency.value = 1000; mid.Q.value = 0.8;
        const high = ctx.createBiquadFilter(); high.type = 'highshelf'; high.frequency.value = 8000;
        low.connect(mid); mid.connect(high);
        // Limiter as a parallel path so switching it never clicks.
        const out = ctx.createGain();
        const dry = ctx.createGain(), wet = ctx.createGain(); wet.gain.value = 0;
        const lim = ctx.createDynamicsCompressor();
        lim.threshold.value = -6; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.002; lim.release.value = 0.12;
        const post = ctx.createGain();        // where the fader sits
        post.connect(dry); dry.connect(out);
        post.connect(lim); lim.connect(wet); wet.connect(out);
        // The limiter starts ON: nothing a channel does can clip the show.
        const state = { low: 0, mid: 0, high: 0, limit: true };
        function apply(s) {
            Object.assign(state, s || {});
            const t = ctx.currentTime, c = (v) => Math.max(-12, Math.min(12, Number(v) || 0));
            low.gain.setTargetAtTime(c(state.low), t, 0.03);
            mid.gain.setTargetAtTime(c(state.mid), t, 0.03);
            high.gain.setTargetAtTime(c(state.high), t, 0.03);
            dry.gain.setTargetAtTime(state.limit ? 0 : 1, t, 0.02);
            wet.gain.setTargetAtTime(state.limit ? 1 : 0, t, 0.02);
        }
        apply();
        return { input: low, eqOut: high, post, out, apply, state };
    }

    /**
     * input -> EQ -> fx -> fader -> limiter? -> mute -> onair -> bus
     *                                                  \-> cue (for screening)
     */
    function makeStrip({ id, name, kind, input, bus, fx = kind !== 'deck' && kind !== 'line', color = '', owner = null }) {
        const ctx = M.ctx;
        const tone = makeTone(ctx);
        const fader = tone.post;
        const mute = ctx.createGain();
        const onair = ctx.createGain();
        const cue = ctx.createGain(); cue.gain.value = 0;
        input.connect(tone.input);
        let fxc = null;
        if (fx) {
            fxc = makeFx(ctx);
            tone.eqOut.connect(fxc.input); fxc.out.connect(fader);
        } else {
            tone.eqOut.connect(fader);
        }
        tone.out.connect(mute);
        mute.connect(onair);
        mute.connect(cue); cue.connect(M.cueBus);
        onair.connect(bus);
        // Into the monitor: remote voices always (you have to hear callers);
        // this PC's own inputs only when the host switches 🎧 on for them.
        const local = kind === 'mic' || kind === 'line';
        const hear = ctx.createGain();
        hear.gain.value = local ? 0 : 1;
        if (kind === 'peer' || local) { onair.connect(hear); hear.connect(M.monitorMix); }
        // The echo and reverb on this PC's own mic, for the monitor (see tick()).
        let fxHear = null;
        if (local && fxc) { fxHear = ctx.createGain(); fxHear.gain.value = 0; fxc.wet.connect(fxHear); fxHear.connect(M.monitorMix); }
        const s = {
            id, name, kind, color, owner, input, fader, mute, onair, cue, fxc, tone, bus, hear, fxHear, fxHearV: 0,
            gain: 1, muted: false, onAir: true, screen: false, hearing: !local,
            meter: meter(mute), inMeter: local ? spectrum(input) : null,
            // Before any fader or mute: what actually arrives from a caller.
            rawPeak: kind === 'peer' ? meter(input) : null,
            outs: []     // peer returns this strip currently feeds
        };
        M.strips.set(id, s);
        rewire();
        return s;
    }

    // For add-ons that bring their own channel (Tracks): same strip, same controls.
    M.makeStrip = (o) => makeStrip(o);
    M.makeTone = (ctx) => makeTone(ctx);      // also used offline, for exports
    M.makeFx = (ctx) => makeFx(ctx);
    M.report = () => report();

    function removeStrip(id) {
        const s = M.strips.get(id);
        if (!s) return;
        try { s.input.disconnect(); } catch {}
        try { s.onair.disconnect(); } catch {}
        try { s.cue.disconnect(); } catch {}
        try { s.hear.disconnect(); } catch {}
        try { if (s.fxHear) s.fxHear.disconnect(); } catch {}
        if (s.stream) s.stream.getTracks().forEach(t => t.stop());
        M.strips.delete(id);
        rewire();
    }

    /** Private talk: this PC's mics off air and straight into the return of whoever it's for. A talkback's
        guest comes off air too while it's held (you still hear them, on the cue), so their answer stays private. */
    function applyPrivate() {
        const t = M.ctx.currentTime;
        for (const x of M.strips.values()) if (x.kind === 'mic') x.onair.gain.setTargetAtTime(M.privateTalk ? 0 : 1, t, 0.015);
        for (const p of M.peers.values()) {
            const r = M.roster.find(z => z.id === p.id);
            const to = M.privateTalk && (M.privateTo ? p.id === M.privateTo : !!r && r.state === 'screen');
            for (const x of M.strips.values()) {
                if (x.kind !== 'mic') continue;
                try { x.mute.disconnect(p.dest); } catch {}
                if (to) x.mute.connect(p.dest);
            }
            if (to && M.privateTo && p.strip) setStripAir(p.strip, false, true);
        }
    }

    function setStripAir(s, onAir, screen) {
        const t = M.ctx.currentTime;
        s.onAir = onAir; s.screen = screen;
        s.onair.gain.setTargetAtTime(onAir ? 1 : 0, t, 0.015);
        s.cue.gain.setTargetAtTime(!onAir && screen ? 1 : 0, t, 0.015);
    }

    /** Which voices go into which person's return. Called on any roster change. */
    function rewire() {
        if (!M.ctx) return;
        const voices = [...M.strips.values()].filter(s => s.bus === M.voiceBus);
        for (const s of voices) {
            for (const d of s.outs) { try { s.onair.disconnect(d); } catch {} }
            s.outs = [];
            for (const p of M.peers.values()) {
                if (!p.dest || p.strip === s) continue;
                s.onair.connect(p.dest);
                s.outs.push(p.dest);
            }
        }
    }

    /* An output's id is different in every browser, so
       its name is kept too: a saved id that isn't here finds its device by name. */
    function keepOutputName(key, id) {
        const d = id && M.monitor.sinks.find(x => x.id === id);
        LT.setPref(key + 'Label', d ? d.label : '');
    }
    async function savedOutput(key, id) {
        try {
            const outs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audiooutput');
            if (outs.some(d => d.deviceId === id)) return id;
            const name = LT.pref(key + 'Label', '');
            const d = name && outs.find(d => d.deviceId !== 'default' && d.deviceId !== 'communications' && cleanLabel(d.label) === name);
            if (d) { LT.setPref(key, d.deviceId); return d.deviceId; }
        } catch {}
        return id;
    }

    /* ---------- local inputs ---------- */

    async function refreshDevices() {
        try {
            const all = await navigator.mediaDevices.enumerateDevices();
            M.devices = all.filter(d => d.kind === 'audioinput').map(d => ({ id: d.deviceId, label: cleanLabel(d.label) || 'Input' }));
            M.monitor.sinks = all.filter(d => d.kind === 'audiooutput' && d.deviceId !== 'communications')
                .map(d => ({ id: d.deviceId === 'default' ? '' : d.deviceId, label: d.deviceId === 'default' ? 'System default — ' + cleanLabel(d.label.replace(/^Default\s*-\s*/i, '')) : cleanLabel(d.label) || 'Output' }));
        } catch { M.devices = []; }
        report();
    }

    /** "Default - Microphone (Logitech G432 Gaming Headset) (046d:0a9c)" -> "Logitech G432 Gaming Headset" */
    function cleanLabel(l) {
        let s = String(l || '').replace(/^(Default|Communications)\s*-\s*/i, '').replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '').trim();
        const m = s.match(/^(?:Microphone|Line In|Mic|Headset Microphone|Microphone Array)\s*\((.+)\)$/i);
        if (m) s = m[1].replace(/\(R\)/g, '').trim();
        return s.slice(0, 40);
    }
    M.cleanLabel = cleanLabel;

    let inputSeq = 0;
    /**
     * kind 'mic'  — voice: echo cancel, noise suppression, auto gain on.
     *   clean: true — still your voice (ducks the music, cough button, the Hall's microphone lights up),
     *               but captured as it comes: none of those processes, stereo. For a looper,
     *               a mixer or an interface that already does its own processing (an RC-505).
     * kind 'line' — DAW, synth, mixer: every "helpful" process off,
     *               stereo, into the line bus (never ducked).
     */
    const captureOpts = (kind, clean) => {
        const proc = kind === 'mic' && !clean;
        return { echoCancellation: proc, noiseSuppression: proc, autoGainControl: proc, channelCount: proc ? 1 : 2, sampleRate: RATE };
    };
    M.addInput = async function ({ deviceId, kind = 'mic', label, clean = false }) {
        if (kind === 'mic-clean') { kind = 'mic'; clean = true; }
        const voice = kind === 'mic';
        clean = voice && !!clean;
        const stream = await navigator.mediaDevices.getUserMedia({
            audio: { deviceId: deviceId ? { exact: deviceId } : undefined, ...captureOpts(kind, clean) }
        });
        const id = kind + '-' + (++inputSeq);
        const track = stream.getAudioTracks()[0];
        const s = makeStrip({
            id, kind,
            name: cleanLabel(label || (track && track.label)) || (voice ? 'Mic' : 'Line in'),
            input: M.ctx.createMediaStreamSource(stream),
            bus: voice ? M.voiceBus : M.lineBus,
            fx: voice
        });
        s.stream = stream;
        s.clean = clean;
        s.deviceId = deviceId || (track && track.getSettings().deviceId) || '';
        s.label = track ? track.label : '';
        watchInput(s);
        await refreshDevices();
        saveInputs();
        report();
        return s;
    };

    /* A device switched off or unplugged mid-show: say so loudly, and
       plug it back in by itself the moment it returns. */
    function watchInput(s) {
        const track = s.stream && s.stream.getAudioTracks()[0];
        if (!track) return;
        track.onended = () => {
            if (!M.strips.has(s.id)) return;           // removed on purpose
            s.lost = true;
            LT.toast(`${s.name} disconnected — it is not reaching the show. It comes back by itself when the device returns.`, 'bad');
            M.log('device', `Input lost: ${s.name}`);
            report();
        };
    }

    async function reattach(s, quiet) {
        const devs = await navigator.mediaDevices.enumerateDevices();
        const dev = devs.find(d => d.kind === 'audioinput' && d.deviceId === s.deviceId) || devs.find(d => d.kind === 'audioinput' && s.label && d.label === s.label);
        if (!dev) return false;
        // Switching how it's captured: let go of the old capture first, or the browser hands back the same one.
        if (quiet && s.stream) { const old = s.stream; s.stream = null; old.getTracks().forEach(t => { t.onended = null; t.stop(); }); }
        const stream = await navigator.mediaDevices.getUserMedia({
            audio: { deviceId: { exact: dev.deviceId }, ...captureOpts(s.kind, s.clean) }
        });
        const src = M.ctx.createMediaStreamSource(stream);
        try { s.input.disconnect(); } catch {}
        src.connect(s.tone.input);
        s.input = src; s.stream = stream; s.deviceId = dev.deviceId; s.lost = false;
        if (s.inMeter) s.inMeter = spectrum(src);
        watchInput(s);
        if (!quiet) { LT.toast(`${s.name} is back.`, 'ok'); M.log('device', `Input back: ${s.name}`); }
        report();
        return true;
    }

    /* The monitor's output vanished (switched off, unplugged): play on the
       system default instead of into nothing, and go back when it returns. */
    async function checkMonitorSink() {
        if (!M.monitor.canPickSink) return;
        // Program out lost its device (VB-Audio closed, cable removed): say so,
        // and pick it back up by itself when it returns.
        const P = M.progOut, wantProg = LT.pref('programOutSink', '');
        const there = (id) => M.monitor.sinks.some(x => x.id === id);
        if (wantProg && P.el && !there(wantProg)) {
            P.el.pause(); P.el = null;
            P.error = 'The Program out device disappeared — OBS is getting no show audio.';
            LT.toast(P.error, 'bad');
            M.log('device', 'Program out device lost');
            report();
        } else if (wantProg && !P.el && there(wantProg)) {
            programOut(wantProg, { quiet: true }).then(() => { LT.toast('Program out is back.', 'ok'); M.log('device', 'Program out device back'); }).catch(() => {});
        }
        const want = LT.pref('monitorSink', '');
        const have = (id) => M.monitor.sinks.some(x => x.id === id);
        if (M.monitor.sink && !have(M.monitor.sink)) {
            try { await M.ctx.setSinkId(''); } catch {}
            M.monitor.sink = '';
            M.monitor.fellBack = true;
            LT.toast('Your monitor output disappeared — the monitor now plays on the system default output.', 'bad');
            M.log('device', 'Monitor output lost - fell back to the system default');
            if (M.autodjMon.el && M.autodjMon.el.setSinkId) M.autodjMon.el.setSinkId('').catch(() => {});
        } else if (M.monitor.fellBack && want && have(want)) {
            try { await M.ctx.setSinkId(want); M.monitor.sink = want; M.monitor.fellBack = false; } catch { return; }
            LT.toast('Your monitor output is back.', 'ok');
            M.log('device', 'Monitor output back');
            if (M.autodjMon.el && M.autodjMon.el.setSinkId) M.autodjMon.el.setSinkId(want).catch(() => {});
        }
    }

    let devChangeT = null;
    if (navigator.mediaDevices) navigator.mediaDevices.addEventListener('devicechange', () => {
        // Windows reports a device in several steps; let it settle.
        clearTimeout(devChangeT);
        devChangeT = setTimeout(async () => {
            if (!M.ctx) return;
            await refreshDevices();
            await checkMonitorSink();
            for (const s of M.strips.values()) if (s.lost) { try { await reattach(s); } catch {} }
            report();
        }, 700);
    });

    /** A line in the engine's show log (data/logs) — for reviewing a show afterwards. */
    M.log = (kind, text) => { try { M.signal && M.signal({ t: 'log', kind, text }); } catch {} };

    function saveInputs() {
        LT.setPref('inputs', [...M.strips.values()].filter(s => s.kind === 'mic' || s.kind === 'line')
            .map(s => ({ deviceId: s.deviceId, kind: s.kind, label: s.name, ...(s.clean ? { clean: true } : {}) })));
    }

    /* =========================================================
       PEERS — remote hosts, co-hosts, callers
       ========================================================= */

    function peerFor(id) {
        let p = M.peers.get(id);
        if (p) return p;
        const pc = new RTCPeerConnection({ iceServers: LT.ICE.concat(LT.iceRelay || []) });
        const dest = M.ctx.createMediaStreamDestination();
        M.returnBed.connect(dest);
        p = { id, pc, dest, strip: null, audioEl: null };
        M.peers.set(id, p);

        pc.onicecandidate = (e) => { if (e.candidate) M.signal({ t: 'rtc', to: id, data: { ice: e.candidate } }); };
        pc.ontrack = (e) => {
            if (p.strip) return;
            const stream = e.streams[0] || new MediaStream([e.track]);
            // Chrome delivers silence to Web Audio from a remote stream
            // unless an element is also consuming it. Muted element, real audio.
            const a = new Audio(); a.muted = true; a.srcObject = stream; a.play().catch(() => {});
            p.audioEl = a;
            const person = M.roster.find(r => r.id === id) || { name: 'Guest', lane: 'caller' };
            p.strip = makeStrip({
                id: 'peer-' + id, name: person.name, kind: 'peer', owner: id, color: person.color,
                input: M.ctx.createMediaStreamSource(stream), bus: M.voiceBus
            });
            applyRoster();
            startCallRec(p);
            report();
        };
        pc.onconnectionstatechange = () => {
            if (pc.connectionState === 'failed') M.dropPeer(id);
        };
        rewire();
        return p;
    }

    /*
     * Listen for a caller's audio stopping. A phone that pauses the mic
     * either stops sending or sends exact digital silence; a live mic,
     * even in a quiet room, never reads exactly zero. About a second of
     * either marks them away — no word needed from the phone.
     */
    const HEARD_GONE_MS = 1000;
    setInterval(async () => {
        const now = Date.now();
        for (const p of M.peers.values()) {
            if (!p.pc || p.pc.connectionState !== 'connected') continue;
            let packets = null;
            try {
                const stats = await p.pc.getStats();
                stats.forEach((r) => {
                    if (r.type === 'inbound-rtp' && (r.kind === 'audio' || r.mediaType === 'audio')) packets = r.packetsReceived;
                });
            } catch { continue; }
            if (packets == null) continue;
            if (packets !== p.lastPackets) { p.lastPackets = packets; p.packetsAt = now; }
            // Read the audio itself. (The call's own level statistic stays at
            // zero here, because the studio plays callers through the mixer,
            // not through the browser's audio player — it cannot be trusted.)
            const peak = p.strip && p.strip.rawPeak ? p.strip.rawPeak() : null;
            if (peak === 0) { if (!p.zeroSince) p.zeroSince = now; } else p.zeroSince = 0;
            const gone = (now - (p.packetsAt || now) > HEARD_GONE_MS) || (p.zeroSince && now - p.zeroSince > HEARD_GONE_MS);
            if (p.heardGone === undefined || !!gone !== !!p.heardGone) {   // first reading always reported
                p.heardGone = gone;
                M.signal({ t: 'peer-away', id: p.id, away: gone });
            }
        }
    }, 300);

    M.dropPeer = function (id) {
        const p = M.peers.get(id);
        if (!p) return;
        M.peers.delete(id);
        stopCallRec(id);
        try { p.pc.close(); } catch {}
        try { M.returnBed.disconnect(p.dest); } catch {}
        if (p.audioEl) p.audioEl.srcObject = null;
        if (p.strip) removeStrip(p.strip.id);
        rewire();
        report();
    };

    M.onRtc = async function (from, data) {
        if (!M.ctx) return;
        const p = peerFor(from);
        try {
            if (data.sdp) {
                await p.pc.setRemoteDescription(data.sdp);
                if (data.sdp.type === 'offer') {
                    // Send them their mix-minus on the transceiver their offer made.
                    const tr = p.pc.getTransceivers().find(t => t.receiver.track.kind === 'audio');
                    const track = p.dest.stream.getAudioTracks()[0];
                    if (tr) { await tr.sender.replaceTrack(track); tr.direction = 'sendrecv'; }
                    else p.pc.addTrack(track, p.dest.stream);
                    const ans = await p.pc.createAnswer();
                    const person = M.roster.find(r => r.id === from);
                    if (person && person.lane === 'host') ans.sdp = LT.opusHiFi(ans.sdp);
                    await p.pc.setLocalDescription(ans);
                    M.signal({ t: 'rtc', to: from, data: { sdp: p.pc.localDescription } });
                }
            } else if (data.ice) {
                await p.pc.addIceCandidate(data.ice);
            }
        } catch (e) { console.warn('rtc', e); }
    };

    M.setRoster = function (people) {
        M.roster = people || [];
        for (const id of [...M.peers.keys()]) if (!M.roster.find(r => r.id === id)) M.dropPeer(id);
        applyRoster();
        report();
    };

    function applyRoster() {
        for (const r of M.roster) {
            const p = M.peers.get(r.id);
            if (!p || !p.strip) continue;
            p.strip.name = r.name;
            p.strip.color = r.color;
            p.strip.lane = r.lane;
            p.strip.state = r.state;
            const silent = r.muted || r.selfMuted;
            p.strip.mute.gain.setTargetAtTime(silent || p.strip.muted ? 0 : 1, M.ctx.currentTime, 0.015);
            setStripAir(p.strip, r.state === 'onair', r.state === 'screen');
        }
        if (M.privateTo) applyPrivate();                 // a talkback held through a roster change keeps them off air
        rewire();
        callMusic();
    }

    /* Music comes back when the last caller leaves the air, if it was
       playing when the call started or someone paused it during the call. */
    const cm = { active: false, wasPlaying: false, pausedDuring: false };
    function callMusic() {
        const onAir = M.roster.filter(r => r.lane === 'caller' && r.state === 'onair').length;
        if (onAir && !cm.active) {
            cm.active = true; cm.wasPlaying = M.deck.playing; cm.pausedDuring = false;
        } else if (!onAir && cm.active) {
            cm.active = false;
            if (M.resumeAfterCalls && !M.deck.playing && (cm.wasPlaying || cm.pausedDuring) && (M.deck.track || M.deck.queue.length)) {
                fadeIn();
                if (M.deck.track) M.deck.el.play().catch(() => {}); else deckNext();
            }
        }
    }

    function fadeIn(sec = 1.5) {
        const g = M.deck.strip.fader.gain, t = M.ctx.currentTime;
        g.cancelScheduledValues(t);
        g.setValueAtTime(0, t);
        g.linearRampToValueAtTime(M.deck.strip.gain, t + sec);
    }

    /* =========================================================
       DECK
       ========================================================= */

    /* Tell the engine when a song really starts and stops, so a show
       recording knows what played when (see recorder.js). Paused and
       resumed comes back as "continued". */
    function deckSong(on) {
        const t = M.deck.track;
        if (on) {
            if (M.deck.announced || !t) return;
            M.deck.announced = true;
            const vm = !!t.vm;
            M.signal && M.signal({ t: 'song', src: 'deck', ev: 'start', meta: {
                kind: vm ? 'voicemail' : t.requestedBy ? 'request' : 'song', vmId: vm ? String(t.id || '').replace(/^vm-/, '') : undefined,
                title: vm ? String(t.title || '').replace(/^Voicemail — /, '') : t.title,
                artist: t.artist || '', album: t.album || '', requestedBy: t.requestedBy || '', continued: !!t.heardBefore
            } });
            t.heardBefore = true;
        } else if (M.deck.announced) {
            M.deck.announced = false;
            M.signal && M.signal({ t: 'song', src: 'deck', ev: 'end' });
        }
    }

    // The studio's socket came back: say again what's playing (the engine forgot it when the socket dropped).
    M.reannounce = () => { if (M.deck.announced) { M.deck.announced = false; deckSong(true); } };

    function loadTrack(t, autoplay = true) {
        deckSong(false);
        M.deck.track = t;
        M.deck.logged = false;
        M.deck.el.src = t.src || '/media/track/' + encodeURIComponent(t.id);
        M.deck.strip.fader.gain.value = M.deck.strip.gain;
        if (autoplay) M.deck.el.play().catch(() => {});
        report();
    }

    /**
     * Next playable item. A request slot nobody has filled yet goes to
     * the back of the queue, buying the host time to find the song.
     */
    function deckNext(autoplay = true) {
        const q = M.deck.queue;
        let next = null, moved = null;
        for (let tries = q.length; tries > 0; tries--) {
            const item = q.shift();
            if (item.slot) { q.push(item); moved = moved || item; continue; }
            next = item;
            break;
        }
        if (moved) LT.toast(`Request “${moved.text}” is not filled yet — moved to the end of the queue.`, 'warn');
        if (next) return loadTrack(next, autoplay);
        M.deck.track = null; M.deck.playing = false; M.deck.el.removeAttribute('src'); M.deck.el.load(); report();
        // Nothing left: keep the music going if the host asked for that.
        refill().then((added) => { if (added && !M.deck.track) deckNext(autoplay); });
    }

    /**
     * Top the queue up from the chosen playlist or the whole library.
     * These songs are marked `auto`: anything a person adds goes in
     * front of them, so a request never waits behind the filler.
     */
    async function refill() {
        const a = M.deck.autoFill;
        if (!a || a.mode === 'off' || M.deck.refilling) return 0;
        M.deck.refilling = true;
        try {
            let tracks = [];
            if (a.mode === 'playlist' && a.playlist) {
                const pl = await LT.api('/api/playlists/' + encodeURIComponent(a.playlist));
                tracks = pl.tracks.filter(t => !t.missing);
                if (a.shuffle) shuffle(tracks);
            } else if (a.mode === 'library') {
                const recent = M.deck.history.map(h => h.id).concat(M.deck.queue.map(q => q.id));
                tracks = await LT.api('/api/library/random', { body: { n: 10, exclude: recent } });
            }
            if (M.deck.shuffle.on) {
                let fresh = tracks.filter(t => !heard(t.id));
                if (!fresh.length && tracks.length) {
                    // Everything has had its turn: a new round.
                    M.deck.shuffle.played.clear();
                    fresh = tracks;
                    LT.toast('Every song has played once — starting a fresh shuffle.', 'ok');
                }
                tracks = shuffle(fresh);
            }
            tracks = tracks.map(t => ({ ...t, auto: true }));
            M.deck.queue.push(...tracks);
            report();
            return tracks.length;
        } catch (e) {
            LT.toast('Could not keep the music going: ' + e.message, 'bad');
            return 0;
        } finally { M.deck.refilling = false; }
    }

    function shuffle(arr) {
        for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; }
        return arr;
    }

    /** People's picks go ahead of the automatic filler. */
    function enqueue(items) {
        if (M.deck.shuffle.on) return enqueueShuffled(items);
        const q = M.deck.queue;
        const at = q.findIndex(x => x.auto);
        if (at < 0) q.push(...items); else q.splice(at, 0, ...items);
    }

    /* ---------- shuffle ---------- */
    // Requests, request slots and voicemails are a person waiting: they keep
    // their order at the front. Everything else plays in a random order, once.
    const keepsOrder = (x) => !!(x.slot || x.requestedBy || x.vm);

    function heard(id) {
        const sh = M.deck.shuffle;
        return sh.played.has(id) || (M.deck.track && M.deck.track.id === id);
    }

    function reshuffle() {
        const seen = new Set(), head = [], rest = [], auto = [];
        for (const x of M.deck.queue) {
            if (keepsOrder(x)) { head.push(x); continue; }
            if (heard(x.id) || seen.has(x.id)) continue;       // each song once
            seen.add(x.id);
            (x.auto ? auto : rest).push(x);
        }
        M.deck.queue = head.concat(shuffle(rest), shuffle(auto));
    }

    function enqueueShuffled(items) {
        const q = M.deck.queue;
        const inQueue = new Set(q.map(x => x.id));
        for (const x of items) {
            if (keepsOrder(x)) {
                let i = 0; while (i < q.length && keepsOrder(q[i])) i++;
                q.splice(i, 0, x);
                continue;
            }
            if (heard(x.id) || inQueue.has(x.id)) continue;
            inQueue.add(x.id);
            let lo = 0; while (lo < q.length && keepsOrder(q[lo])) lo++;
            let hi = q.findIndex(y => y.auto); if (hi < 0) hi = q.length;
            if (x.auto) { lo = hi; hi = q.length; }
            q.splice(lo + Math.floor(Math.random() * (hi - lo + 1)), 0, x);
        }
    }

    function onEnded() {
        if (M.deck.pauseAfter) {
            // One-shot: stop here, cue the next track, wait for the host.
            M.deck.pauseAfter = false;
            deckNext(false);
            LT.toast('Paused after the track, as asked. Press ▶ to carry on.', 'ok');
        } else deckNext();
    }

    async function resolveTracks(ids) {
        return LT.api('/api/tracks', { body: { ids } });
    }

    function fadeOut(sec = 3) {
        const g = M.deck.strip.fader.gain, t = M.ctx.currentTime;
        M.deck.fading = true;
        g.cancelScheduledValues(t);
        g.setValueAtTime(g.value, t);
        g.linearRampToValueAtTime(0, t + sec);
        setTimeout(() => {
            M.deck.el.pause();
            g.cancelScheduledValues(M.ctx.currentTime);
            g.value = M.deck.strip.gain;
            M.deck.fading = false;
            report();
        }, sec * 1000 + 50);
    }

    /* =========================================================
       SOUNDBOARD
       ========================================================= */

    M.loadBanks = async function () {
        try {
            const b = await LT.api('/api/sfx/banks');
            M.sfx.banks = b.banks && b.banks.length ? b.banks : [{ name: 'Bank 1', slots: [] }];
        } catch { M.sfx.banks = [{ name: 'Bank 1', slots: [] }]; }
        if (M.sfx.bank >= M.sfx.banks.length) M.sfx.bank = 0;
        report();
    };

    async function sfxBuffer(file) {
        if (M.sfx.buffers.has(file)) return M.sfx.buffers.get(file);
        const res = await fetch('/media/sfx/' + encodeURIComponent(file));
        const buf = await M.ctx.decodeAudioData(await res.arrayBuffer());
        M.sfx.buffers.set(file, buf);
        return buf;
    }

    async function playSlot(i) {
        const bank = M.sfx.banks[M.sfx.bank];
        const slot = bank && bank.slots[i];
        if (!slot || !slot.file) return;
        // Pressing a playing pad again stops it — hosts expect that.
        for (const n of M.sfx.playing) if (n.slot === i) { n.stop(); return; }
        try {
            const src = M.ctx.createBufferSource();
            src.buffer = await sfxBuffer(slot.file);
            src.loop = !!slot.loop;
            const g = M.ctx.createGain(); g.gain.value = slot.gain == null ? 1 : slot.gain;
            src.connect(g); g.connect(M.sfxBus);
            src.slot = i;
            M.sfx.playing.add(src);
            src.onended = () => { M.sfx.playing.delete(src); report(); };
            src.start();
            report();
        } catch (e) { LT.toast(`Pad ${i + 1}: ${e.message}`, 'bad'); }
    }

    /* =========================================================
       AUTODJ IN THE MONITOR
       The station's own stream, played straight to the monitor's
       output device. It is not in the mix at all — no path to the
       air, no path to callers. Off while live: the stream runs
       seconds behind, and it would be you, late.
       ========================================================= */
    /**
     * A heads-up in the host's ears: a ring for someone calling in, a soft
     * two-note chime for a new voicemail. Made on the spot and played into
     * the monitor only — it follows the monitor's switch, level and output,
     * and never touches the programme, the recording or a caller's return.
     */
    M.chime = function (kind) {
        if (!M.ctx || !M.monitorMix || (!M.alerts && kind !== 'deadair')) return;
        const ctx = M.ctx, t0 = ctx.currentTime + 0.02;
        const out = ctx.createGain();
        out.gain.value = 0.25;
        out.connect(M.monitorMix);
        const note = (f, at, len, type = 'sine', f2 = 0) => {
            const o = ctx.createOscillator(), g = ctx.createGain();
            o.type = type; o.frequency.value = f;
            g.gain.setValueAtTime(0, at);
            g.gain.linearRampToValueAtTime(1, at + 0.01);
            g.gain.setTargetAtTime(0, at + len * 0.6, len * 0.15);
            o.connect(g); g.connect(out);
            if (f2) {           // a second partial makes it read as a bell, not a test tone
                const o2 = ctx.createOscillator(); o2.frequency.value = f2; o2.connect(g);
                o2.start(at); o2.stop(at + len + 0.3);
            }
            o.start(at); o.stop(at + len + 0.3);
        };
        if (kind === 'deadair') {
            // Low, insistent, unmistakable: three falling pairs.
            for (let k = 0; k < 3; k++) { note(660, t0 + k * 0.32, 0.12, 'square'); note(440, t0 + k * 0.32 + 0.14, 0.14, 'square'); }
        } else if (kind === 'vm') {
            note(988, t0, 0.35, 'sine', 1976);
            note(1319, t0 + 0.22, 0.6, 'sine', 2637);
        } else {
            // Two short bursts of a warbling two-tone ring, like a desk phone.
            for (const start of [0, 0.5]) {
                for (let k = 0; k < 8; k++) note(k % 2 ? 480 : 440, t0 + start + k * 0.045, 0.05, 'triangle');
            }
        }
        setTimeout(() => out.disconnect(), 2000);
    };

    M.autodjSync = function ({ live, url } = {}) {
        const a = M.autodjMon;
        if (live !== undefined) a.live = !!live;
        if (url !== undefined) a.url = url || '';
        const should = a.want && !a.live && !!a.url && M.monitor.on;
        if (should && !a.playing) {
            if (!a.el) a.el = new Audio();
            const el = a.el;
            el.src = a.url + (a.url.includes('?') ? '&' : '?') + 't=' + Date.now();
            el.volume = Math.min(1, M.monitor.gain);
            if (el.setSinkId && M.monitor.canPickSink) el.setSinkId(M.monitor.sink || '').catch(() => {});
            el.play().then(() => { a.playing = true; report(); }, () => { a.playing = false; report(); });
            a.playing = true;
        } else if (!should && a.playing && a.el) {
            a.el.pause();
            a.el.removeAttribute('src');
            a.el.load();
            a.playing = false;
        }
        if (a.el) a.el.volume = Math.min(1, M.monitor.on ? M.monitor.gain : 0);
        report();
    };

    /* =========================================================
       CALL RECORDINGS — each call, start to finish, on its own.
       The caller's voice plus what they heard (you, co-hosts,
       music), from the moment their audio connects — screening
       included — until they hang up. Saved as an MP3 under
       recordings/calls/, apart from the show recording.
       ========================================================= */
    function startCallRec(p) {
        if (!M.recordCalls || M.callRecs.has(p.id) || !p.strip || !window.MediaRecorder) return;
        const ctx = M.ctx;
        const mix = ctx.createGain();
        p.strip.input.connect(mix);                               // their voice, before any fader or mute
        const heard = ctx.createMediaStreamSource(p.dest.stream); // exactly what they heard
        heard.connect(mix);
        const dest = ctx.createMediaStreamDestination();
        mix.connect(dest);
        const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : '';
        const rec = mime ? new MediaRecorder(dest.stream, { mimeType: mime, audioBitsPerSecond: 96000 }) : new MediaRecorder(dest.stream);
        const r = { rec, chunks: [], name: p.strip.name, at: Date.now(), nodes: [mix, heard] };
        rec.ondataavailable = (e) => { if (e.data && e.data.size) r.chunks.push(e.data); };
        rec.onstop = () => finishCallRec(r);
        rec.start(5000);
        M.callRecs.set(p.id, r);
        report();
    }

    function stopCallRec(id) {
        const r = M.callRecs.get(id);
        if (!r) return;
        M.callRecs.delete(id);
        try { r.rec.stop(); } catch {}
        report();
    }

    async function finishCallRec(r) {
        r.nodes.forEach(n => { try { n.disconnect(); } catch {} });
        const raw = new Blob(r.chunks, { type: r.rec.mimeType || 'audio/webm' });
        if (raw.size < 2000) return;                              // nothing worth keeping
        const seconds = (Date.now() - r.at) / 1000;
        let body = raw, ext = 'webm';
        try {
            // Our own recording: decode it and write an MP3 anyone's editor opens.
            const buf = await M.ctx.decodeAudioData(await raw.arrayBuffer());
            const mono = new Float32Array(buf.length);
            for (let c = 0; c < buf.numberOfChannels; c++) {
                const ch = buf.getChannelData(c);
                for (let i = 0; i < buf.length; i++) mono[i] += ch[i] / buf.numberOfChannels;
            }
            body = await new Promise((resolve, reject) => {
                const w = new Worker('/js/vm-encoder.js');
                w.onmessage = (e) => { w.terminate(); resolve(e.data.blob); };
                w.onerror = (e) => { w.terminate(); reject(e); };
                w.postMessage({ pcm: mono, rate: buf.sampleRate, kbps: 128 }, [mono.buffer]);
            });
            ext = 'mp3';
        } catch { /* keep the original recording rather than lose the call */ }
        try {
            await LT.api(`/api/recordings/call?name=${encodeURIComponent(r.name)}&at=${r.at}&seconds=${seconds.toFixed(0)}&ext=${ext}`, { method: 'POST', body });
            LT.toast(`Call with ${r.name} saved (${LT.fmtTime(seconds)})`, 'ok');
        } catch (e) { LT.toast('Could not save the call recording: ' + e.message, 'bad'); }
    }

    /* =========================================================
       ECHO CHECK
       Three short 1 kHz beeps go to the monitor only — never on air.
       Every local input is listened to while they play; one that
       hears them is looping the monitor back in, and that loop is
       the echo. Inputs with echo cancelling may hide a weak loop,
       which is fine: then they are not echoing either.
       ========================================================= */
    /**
     * Send the show mix to an output device — VB-Audio Matrix or another
     * virtual cable that OBS takes as its audio. Never the monitor's device,
     * and never anything that feeds back into an input: right after it is
     * picked, three quiet beeps go out on it alone, and if any input hears
     * them, it is switched off again. That is the RC-505 loop, caught.
     */
    async function programOut(id, { quiet = false } = {}) {
        const P = M.progOut;
        if (!id) {
            if (P.el) { P.el.pause(); P.el.srcObject = null; P.el = null; }
            P.sink = ''; P.error = '';
            LT.setPref('programOutSink', '');
            keepOutputName('programOutSink', '');
            return report();
        }
        if (!M.monitor.canPickSink) throw new Error('Program out needs Chrome or Edge.');
        if (id === M.monitor.sink) throw new Error('That is where your monitor plays. Pick a virtual cable (VB-Audio Matrix) for Program out.');
        const el = P.el || new Audio();
        el.srcObject = P.dest.stream;
        try { await el.setSinkId(id); await el.play(); }
        catch (e) { P.error = 'Could not use that output: ' + e.message; report(); throw new Error(P.error); }
        P.el = el; P.sink = id; P.error = '';
        LT.setPref('programOutSink', id);
        keepOutputName('programOutSink', id);
        report();
        if (quiet) return;
        const r = await echoCheckOn(P.bus).catch(() => null);
        if (r && r.looping.length) {
            await programOut('');
            P.error = `${r.looping.join(', ')} heard Program out — that output feeds back into an input, so it was switched off. Pick a virtual cable.`;
            report();
            throw new Error(P.error);
        }
    }

    /** Three quiet beeps into `node` alone; which local inputs hear them? */
    async function echoCheckOn(node) {
        const locals = [...M.strips.values()].filter(s => s.inMeter);
        if (!locals.length) return { looping: [], checked: [] };
        const ctx = M.ctx, HZ = 1000;
        const sample = () => Object.fromEntries(locals.map(s => [s.id, s.inMeter(HZ)]));
        const wait = (ms) => new Promise(r => setTimeout(r, ms));
        let base = sample();
        for (let i = 0; i < 4; i++) { await wait(60); const b = sample(); for (const k in b) base[k] = Math.max(base[k], b[k]); }
        const osc = ctx.createOscillator(), g = ctx.createGain();
        osc.frequency.value = HZ; g.gain.value = 0;
        osc.connect(g); g.connect(node);
        osc.start();
        const peak = Object.fromEntries(locals.map(s => [s.id, -Infinity]));
        for (let beep = 0; beep < 3; beep++) {
            g.gain.setTargetAtTime(0.25, ctx.currentTime, 0.005);
            for (let i = 0; i < 5; i++) {
                await wait(50);
                const v = sample();
                for (const k in v) peak[k] = Math.max(peak[k], v[k]);
            }
            g.gain.setTargetAtTime(0, ctx.currentTime, 0.005);
            await wait(180);
        }
        osc.stop(); g.disconnect();
        return {
            looping: locals.filter(s => peak[s.id] - base[s.id] > 18 && peak[s.id] > -75).map(s => s.name),
            checked: locals.map(s => s.name)
        };
    }

    M.echoCheck = async function () {
        if (![...M.strips.values()].some(s => s.inMeter)) throw new Error('No inputs to check — add your mic first.');
        if (!M.monitor.on) throw new Error('Turn the monitor on first — the check plays through it.');
        const r = await echoCheckOn(M.monitorGain);           // monitor only, after the mix
        M.lastEchoCheck = { at: Date.now(), looping: r.looping, checked: r.checked };
        report();
        return M.lastEchoCheck;
    };

    /* =========================================================
       ENCODER
       ========================================================= */

    M.setEncoder = function (on, kbps, channels) {
        const e = M.encoder;
        if (!M.ctx || on === e.on) return;
        e.on = on;
        if (on) {
            if (!e.worker) {
                e.worker = new Worker('/js/encoder-worker.js');
                e.worker.onmessage = (m) => { if (m.data.type === 'socket') { e.socket = m.data.open; report(); } };
            }
            const ch = new MessageChannel();
            e.node.port.postMessage({ port: ch.port1 }, [ch.port1]);
            e.worker.postMessage({ type: 'start', url: LT.wsUrl('/audio'), rate: M.ctx.sampleRate, kbps: kbps || 128, channels: channels === 1 ? 1 : 2, port: ch.port2 }, [ch.port2]);
            e.node.port.postMessage({ on: true });
        } else {
            e.node.port.postMessage({ on: false });
            e.worker && e.worker.postMessage({ type: 'stop' });
        }
        report();
    };

    /* =========================================================
       TICK — ducking and meters
       ========================================================= */

    let meterAt = 0;
    // The loudest voice since the last report (meters only look at a moment; talk is between the gaps).
    const held = { voice: 0, host: 0 };
    function tick() {
        const now = performance.now();
        const voice = M.voiceMeter();
        held.voice = Math.max(held.voice, voice);
        for (const s of M.strips.values()) if (s.kind === 'mic' && !s.muted && !s.lost) held.host = Math.max(held.host, s.meter());
        const d = M.duck;
        if (d.on) {
            if (voice > 0.06) { d.quietSince = now; if (!d.active) { d.active = true; M.duckGain.gain.setTargetAtTime(d.level, M.ctx.currentTime, 0.06); } }
            else if (d.active && now - d.quietSince > 700) { d.active = false; M.duckGain.gain.setTargetAtTime(1, M.ctx.currentTime, 0.35); }
        } else if (d.active) { d.active = false; M.duckGain.gain.setTargetAtTime(1, M.ctx.currentTime, 0.2); }

        // Your own echo/reverb tail in the monitor follows your fader and mute.
        for (const s of M.strips.values()) {
            if (!s.fxHear) continue;
            const v = M.hearFx && !s.hearing && !s.muted && !s.lost ? s.gain : 0;
            if (v !== s.fxHearV) { s.fxHearV = v; s.fxHear.gain.setTargetAtTime(v, M.ctx.currentTime, 0.03); }
        }

        deadAirWatch(now);

        if (now - meterAt > 100) {
            meterAt = now;
            const l = { master: +M.masterMeter().toFixed(3), voice: +held.voice.toFixed(3) };
            for (const s of M.strips.values()) l[s.id] = +s.meter().toFixed(3);
            // For the Hall's speaker boxes: the host's own voice mics, and a voicemail playing on the deck.
            l.host = M.privateTalk ? 0 : +held.host.toFixed(3);
            held.voice = 0; held.host = 0;
            if (M.deck.track && M.deck.track.vm && M.deck.el && !M.deck.el.paused) l.vm = l.deck || 0;
            if (M.deck.el && M.deck.track) l.pos = +M.deck.el.currentTime.toFixed(1);
            M.onLevels && M.onLevels(l);
        }
    }

    /* Dead air: while live, nothing at all going out. The host hears an
       alarm in the monitor; after 30 s the music starts by itself (unless
       switched off). Logged either way. */
    const DEAD_FLOOR = 0.003, DEAD_WARN_MS = 8000, DEAD_FAILOVER_MS = 30000;
    function deadAirWatch(now) {
        const d = M.deadAir;
        if (!M.live || M.masterMeter() > DEAD_FLOOR) {
            if (d.on) {
                M.log('deadair', `Dead air ended after ${Math.round((now - d.since) / 1000)} s`);
                d.on = false; report();
            }
            d.since = 0; d.failed = false;
            return;
        }
        if (!d.since) d.since = now;
        const quiet = now - d.since;
        if (quiet > DEAD_WARN_MS && !d.on) {
            d.on = true; d.warnedAt = 0;
            M.log('deadair', 'Dead air - nothing is going out');
            report();
        }
        if (d.on && now - d.warnedAt > 10000) { d.warnedAt = now; M.chime('deadair'); }
        if (d.on && d.failover && !d.failed && quiet > DEAD_FAILOVER_MS) {
            d.failed = true;
            const dk = M.deck;
            const can = (dk.track && !dk.el.ended) || dk.queue.length || (dk.autoFill && dk.autoFill.mode !== 'off');
            if (dk.track && !dk.playing && !dk.el.ended) { fadeIn(); dk.el.play().catch(() => {}); }
            else if (can) deckNext();
            M.log('deadair', can ? 'Dead air for 30 s - started the music' : 'Dead air for 30 s - nothing queued to start');
            LT.toast(can ? 'Dead air for 30 seconds — the music has been started.' : 'Dead air for 30 seconds — and nothing is queued to play.', 'warn');
        }
    }

    /* =========================================================
       STATE OUT
       ========================================================= */

    let reportTimer = null;
    function report() {
        clearTimeout(reportTimer);
        reportTimer = setTimeout(() => M.onState && M.onState(M.state()), 40);
    }

    M.state = function () {
        const t = M.deck.track;
        return {
            channels: [...M.strips.values()].map(s => ({
                id: s.id, name: s.name, kind: s.kind, color: s.color || '', owner: s.owner,
                gain: s.gain, muted: s.muted, fx: s.fxc ? s.fxc.state : null, hearing: !!s.hearing, clean: !!s.clean,
                eq: s.tone ? s.tone.state : null,
                onAir: s.kind === 'peer' ? s.onAir : s.kind === 'daw' ? !s.cueOnly : true
            })),
            resumeAfterCalls: M.resumeAfterCalls,
            deck: {
                track: t, playing: M.deck.playing, pauseAfter: M.deck.pauseAfter,
                pos: M.deck.el ? M.deck.el.currentTime : 0,
                dur: M.deck.el && isFinite(M.deck.el.duration) ? M.deck.el.duration : 0,
                queue: M.deck.queue.slice(0, 200),
                history: M.deck.history.slice(0, 50),
                autoFill: M.deck.autoFill,
                shuffle: { on: M.deck.shuffle.on, played: M.deck.shuffle.played.size }
            },
            nowPlaying: t && M.deck.playing ? { id: t.id, title: t.title, artist: t.artist, requestedBy: t.requestedBy || '' } : null,
            sfx: { banks: M.sfx.banks, bank: M.sfx.bank, playing: [...M.sfx.playing].map(n => n.slot) },
            duck: { on: M.duck.on, level: M.duck.level },
            monitor: M.monitor,
            echoCheck: M.lastEchoCheck || null,
            autodjMonitor: { on: M.autodjMon.want, playing: M.autodjMon.playing },
            programOut: { sink: M.progOut.sink, playing: !!(M.progOut.el && !M.progOut.el.paused), error: M.progOut.error },
            recordCalls: M.recordCalls,
            alerts: M.alerts,
            hearFx: M.hearFx,
            deadAir: { on: M.deadAir.on, since: M.deadAir.on ? Date.now() - (performance.now() - M.deadAir.since) : 0, failover: M.deadAir.failover },
            lostInputs: [...M.strips.values()].filter(x => x.lost).map(x => x.name),
            monitorFellBack: !!M.monitor.fellBack,
            callRecs: [...M.callRecs.keys()],
            privateTalk: M.privateTalk,
            privateTo: M.privateTo,
            encoder: { on: M.encoder.on, socket: M.encoder.socket },
            devices: M.devices
        };
    };

    /* =========================================================
       COMMANDS — from any console, via the engine
       ========================================================= */

    M.command = async function (c, a) {
        const s = a.ch ? M.strips.get(a.ch) : null;
        const t = M.ctx ? M.ctx.currentTime : 0;
        switch (c) {
            case 'mix.gain':
                if (!s) return;
                s.gain = Math.max(0, Math.min(1.5, Number(a.v)));
                if (!(s === M.deck.strip && M.deck.fading)) s.fader.gain.setTargetAtTime(s.gain, t, 0.02);
                break;
            case 'mix.mute':
                if (!s) return;
                s.muted = !!a.m;
                if (s.kind === 'peer') applyRoster();
                else s.mute.gain.setTargetAtTime(s.muted ? 0 : 1, t, 0.015);
                break;
            case 'mix.muteHost': {
                // Every local mic at once — the "cough" button.
                const mics = [...M.strips.values()].filter(x => x.kind === 'mic');
                const to = a.m == null ? !mics.every(x => x.muted) : !!a.m;
                mics.forEach(x => { x.muted = to; x.mute.gain.setTargetAtTime(to ? 0 : 1, t, 0.015); });
                break;
            }
            case 'mix.fx':
                if (s && s.fxc) s.fxc.apply(a.fx);
                break;
            case 'mix.eq':
                if (s && s.tone) s.tone.apply(a.eq);
                break;
            case 'mix.resumeAfterCalls':
                M.resumeAfterCalls = !!a.on;
                LT.setPref('resumeAfterCalls', M.resumeAfterCalls);
                break;
            case 'mix.duck':
                if ('on' in a) M.duck.on = !!a.on;
                if ('level' in a) M.duck.level = Math.max(0.05, Math.min(1, Number(a.level)));
                break;
            case 'mix.hear':
                // Hear one of this PC's inputs in the monitor — for testing a device.
                if (s && (s.kind === 'mic' || s.kind === 'line')) {
                    s.hearing = !!a.on;
                    s.hear.gain.setTargetAtTime(s.hearing ? 1 : 0, t, 0.02);
                }
                break;
            case 'mix.monitorSink':
                if (!M.monitor.canPickSink) throw new Error('This browser cannot choose an output. Use Chrome or Edge.');
                try { await M.ctx.setSinkId(a.id || ''); } catch (e) { throw new Error('Could not use that output: ' + e.message); }
                M.monitor.sink = a.id || '';
                M.monitor.fellBack = false;
                LT.setPref('monitorSink', M.monitor.sink);
                keepOutputName('monitorSink', M.monitor.sink);
                if (M.autodjMon.el && M.autodjMon.el.setSinkId) M.autodjMon.el.setSinkId(M.monitor.sink).catch(() => {});
                break;
            case 'mix.programOut':
                return programOut(String(a.id || ''));
            case 'mix.echoCheck':
                return M.echoCheck();
            case 'mix.monitor':
                if ('on' in a) M.monitor.on = !!a.on;
                if ('gain' in a) M.monitor.gain = Math.max(0, Math.min(1.5, Number(a.gain)));
                M.monitorGain.gain.setTargetAtTime(M.monitor.on ? M.monitor.gain : 0, t, 0.02);
                M.autodjSync();
                break;
            case 'mix.autodjMonitor':
                M.autodjMon.want = !!a.on;
                LT.setPref('autodjMonitor', M.autodjMon.want);
                M.autodjSync();
                break;
            case 'mix.hearFx':
                M.hearFx = !!a.on;
                LT.setPref('hearFx', M.hearFx);
                break;
            case 'mix.deadAirFailover':
                M.deadAir.failover = !!a.on;
                LT.setPref('deadAirFailover', M.deadAir.failover);
                break;
            case 'mix.alerts':
                M.alerts = !!a.on;
                LT.setPref('alerts', M.alerts);
                if (M.alerts) M.chime(a.test || 'call');
                break;
            case 'mix.recordCalls':
                M.recordCalls = !!a.on;
                LT.setPref('recordCalls', M.recordCalls);
                // Switching on mid-show catches everyone already connected.
                if (M.recordCalls) for (const p of M.peers.values()) startCallRec(p);
                break;
            case 'mix.private': {
                // Talk off air: to the screened caller, or (talkback, with an id) to one person on air or backstage.
                const was = M.privateTo;
                M.privateTalk = !!a.on;
                M.privateTo = M.privateTalk && a.id ? String(a.id) : null;
                if (was && was !== M.privateTo) {                  // back on air (or backstage) as they were
                    const p = M.peers.get(was), r = M.roster.find(z => z.id === was);
                    if (p && p.strip && r) setStripAir(p.strip, r.state === 'onair', r.state === 'screen');
                }
                applyPrivate();
                report();
                break;
            }
            case 'input.add':
                try { await M.addInput(a); } catch (e) { throw new Error('Could not open that input: ' + e.message); }
                break;
            case 'input.remove':
                if (s && (s.kind === 'mic' || s.kind === 'line')) { removeStrip(s.id); saveInputs(); }
                break;
            case 'input.clean':
                // A voice mic as it comes (no echo cancelling, noise suppression or auto gain), or processed again.
                if (s && s.kind === 'mic' && !!a.on !== !!s.clean) {
                    s.clean = !!a.on;
                    try { if (!await reattach(s, true)) throw new Error('the device is not there'); }
                    catch (e) { s.clean = !s.clean; try { await reattach(s, true); } catch { s.lost = true; report(); } throw new Error('Could not reopen ' + s.name + ': ' + e.message); }
                    saveInputs();
                    M.log('device', `${s.name}: ${s.clean ? 'clean voice (no processing)' : 'processed voice'}`);
                }
                break;
            case 'input.rename':
                if (s) { s.name = String(a.name || s.name).slice(0, 32); saveInputs(); }
                break;

            case 'deck.play':
                if (a.id) {
                    const [tr] = await resolveTracks([a.id]);
                    if (tr) loadTrack(tr);
                } else if (M.deck.track) {
                    M.deck.el.play().catch(() => {});
                } else deckNext();
                break;
            case 'deck.pause': M.deck.el.pause(); break;
            case 'deck.next': deckNext(); break;
            case 'deck.stop': M.deck.el.pause(); M.deck.el.currentTime = 0; break;
            case 'deck.restart':
                if (M.deck.track) { M.deck.el.currentTime = 0; M.deck.el.play().catch(() => {}); }
                break;
            case 'deck.pauseAfter': M.deck.pauseAfter = a.on == null ? !M.deck.pauseAfter : !!a.on; break;
            case 'deck.fade': fadeOut(Number(a.sec) || 3); break;
            case 'deck.seek': if (M.deck.track) M.deck.el.currentTime = Math.max(0, Number(a.t) || 0); break;

            case 'queue.add': {
                const tracks = await resolveTracks((a.ids || []).slice(0, 500));
                if (a.front) M.deck.queue.unshift(...tracks); else enqueue(tracks);
                if (a.play || (!M.deck.track && a.autostart)) deckNext();
                break;
            }
            case 'queue.playlist': {
                const pl = await LT.api('/api/playlists/' + encodeURIComponent(a.id));
                let tracks = pl.tracks.filter(x => !x.missing);
                if (a.shuffle) shuffle(tracks);
                // Playing a playlist replaces the queue, but never a listener's request.
                if (a.mode === 'play') {
                    M.deck.queue = tracks.concat(M.deck.queue.filter(x => x.slot || x.requestedBy));
                    if (M.deck.shuffle.on) { M.deck.shuffle.played.clear(); reshuffle(); }
                    deckNext();
                }
                else enqueue(tracks);
                break;
            }

            /* ---- listener requests (sent by the engine) ---- */
            case 'queue.request': {
                const [tr] = await resolveTracks([a.id]);
                if (tr) enqueue([{ ...tr, requestedBy: a.by, reqId: a.reqId }]);
                break;
            }
            case 'queue.bump': {
                // A request for a song already in the queue: it goes to the top.
                const j = M.deck.queue.findIndex(x => x.id === a.id);
                if (j < 0) {                       // it left the queue meanwhile: queue it as a request
                    const [tr] = await resolveTracks([a.id]);
                    if (tr) M.deck.queue.unshift({ ...tr, requestedBy: a.by, reqId: a.reqId });
                    break;
                }
                const item = M.deck.queue.splice(j, 1)[0];
                delete item.auto;                  // a person asked for it now
                if (!item.requestedBy) { item.requestedBy = a.by; item.reqId = a.reqId; }
                M.deck.queue.unshift(item);
                break;
            }
            case 'queue.requestSlot':
                enqueue([{ slot: true, reqId: a.reqId, text: String(a.text || '').slice(0, 140), requestedBy: a.by, id: 'slot-' + a.reqId, title: a.text, artist: '' }]);
                break;
            case 'queue.fill': {
                const i = M.deck.queue.findIndex(x => x.reqId === a.reqId);
                const [tr] = await resolveTracks([a.id]);
                if (!tr) break;
                if (i >= 0) M.deck.queue[i] = { ...tr, requestedBy: M.deck.queue[i].requestedBy, reqId: a.reqId };
                // The slot was already removed: the song still goes in, credited.
                else enqueue([{ ...tr, requestedBy: a.by || '', reqId: a.reqId }]);
                if (a.next) {
                    const j = M.deck.queue.findIndex(x => x.reqId === a.reqId);
                    if (j > 0) M.deck.queue.unshift(M.deck.queue.splice(j, 1)[0]);
                }
                break;
            }
            case 'queue.vm': {
                // A listener's voicemail, on air like any song.
                const item = { id: 'vm-' + a.id, src: '/api/voicemail/file/' + encodeURIComponent(a.id), title: 'Voicemail — ' + String(a.name || 'Anonymous').slice(0, 40), artist: String(a.note || '').slice(0, 80), vm: true };
                if (a.next) M.deck.queue.unshift(item); else enqueue([item]);
                break;
            }
            case 'queue.nextReq': {
                // "Play next" on a request from chat.
                const j = M.deck.queue.findIndex(x => x.reqId === a.reqId);
                if (j > 0) M.deck.queue.unshift(M.deck.queue.splice(j, 1)[0]);
                else if (j < 0) throw new Error('That request is no longer in the queue.');
                break;
            }
            case 'deck.autoFill': {
                const f = M.deck.autoFill = {
                    mode: ['off', 'playlist', 'library'].includes(a.mode) ? a.mode : 'off',
                    playlist: String(a.playlist || ''), shuffle: a.shuffle !== false
                };
                LT.setPref('autoFill', f);
                // Switching modes drops the old filler; people's picks stay.
                M.deck.queue = M.deck.queue.filter(x => !x.auto);
                if (f.mode !== 'off' && !M.deck.track) deckNext(false);
                break;
            }
            case 'queue.remove': M.deck.queue.splice(Number(a.i), 1); break;
            case 'queue.move': {
                const [x] = M.deck.queue.splice(Number(a.from), 1);
                if (x) M.deck.queue.splice(Number(a.to), 0, x);
                break;
            }
            case 'queue.clear': M.deck.queue = []; break;
            case 'queue.shuffle': {
                const sh = M.deck.shuffle;
                sh.on = a.on == null ? !sh.on : !!a.on;
                LT.setPref('shuffle', sh.on);
                if (sh.on) { sh.played.clear(); reshuffle(); }
                break;
            }

            case 'sfx.play': await playSlot(Number(a.i)); break;
            case 'sfx.stop': for (const n of [...M.sfx.playing]) n.stop(); break;
            case 'sfx.bank': M.sfx.bank = Math.max(0, Math.min(M.sfx.banks.length - 1, Number(a.i) || 0)); break;
            case 'sfx.reload': await M.loadBanks(); break;
        }
        report();
    };
})();
