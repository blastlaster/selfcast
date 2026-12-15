/* =============================================================
   TRACKS — a small multitrack recorder inside the studio.

   Record a take, play it back, record another on top while you
   hear the first, and so on. Takes are recorded dry, straight
   from the input, and kept on this PC (data/daw). Editing never
   touches the audio: a clip is just "this file, from here, for
   this long, starting at that point on the timeline".

   Sound path:
     clip → track (EQ → effects → volume, pan, mute/solo)
          → mastering (EQ → compressor → limiter, a soft ceiling)
          → Tracks channel on the mixer (fader, EQ, mute; on air or
            cue only) → the show
                      └→ the monitor, always
   Exports render the same chain offline, so what you hear is what
   you get — and can be brought to a loudness target.

   Lining takes up: what you hear left the computer a little after
   the mixer played it, and your voice reaches the computer a little
   after you sang. Both delays are measured (or set by hand) and
   every new take is moved earlier by their sum.

   Host PC only. Nothing here is sent to remote consoles.
   ============================================================= */
(function () {
    'use strict';

    const LT = window.LT;
    const M = LT.mixer;
    const D = LT.daw = {};
    const $ = (s, r = document) => r.querySelector(s);
    const $$ = (s, r = document) => [...r.querySelectorAll(s)];
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    const RATE = 44100;
    const HEAD_W = 210;           // track header width, px
    const PEAKS_PER_SEC = 200;
    const COLORS = ['#f7d154', '#4ecdff', '#ff7ad9', '#5ee8a0', '#ffb347', '#b18cff', '#ff6b6b', '#7dfff2'];

    let P = null;                 // the open project
    const buffers = new Map();    // file -> AudioBuffer
    const peaks = new Map();      // file -> Float32Array (max level per 1/200 s)
    let A = null;                 // audio: { input, strip, mon, tracks: Map(id -> {gain, pan}) }
    let play = null;              // { ctxStart, from, srcs: [] }
    let rec = null;               // { from, ctxStart, takes: [] }
    let pos = 0;                  // playhead, seconds
    let pps = LT.pref('dawZoom', 40);          // pixels per second
    let selId = null;             // selected clip
    let undoStack = [];
    let saveT = null, workletReady = null, root = null, focusIn = false;
    let dragging = () => false;

    /* =========================================================
       HELPERS
       ========================================================= */
    const uid = () => Math.random().toString(36).slice(2, 10);
    const fmt = (t) => { t = Math.max(0, t); const m = Math.floor(t / 60), s = t - m * 60; return `${m}:${s.toFixed(1).padStart(4, '0')}`; };
    const trackOf = (id) => P && P.tracks.find(t => t.id === id);
    const clipOf = (id) => P && P.clips.find(c => c.id === id);
    const colorOf = (t) => COLORS[Math.max(0, P.tracks.indexOf(t)) % COLORS.length];
    const projectEnd = () => (P ? P.clips.reduce((e, c) => Math.max(e, c.start + c.dur), 0) : 0);
    const inputs = () => [...M.strips.values()].filter(s => s.kind === 'mic' || s.kind === 'line');
    const now = () => (play ? Math.max(play.from, play.from + (M.ctx.currentTime - play.ctxStart)) : pos);

    const EQ0 = { low: 0, mid: 0, high: 0, limit: false };
    const FX0 = { on: true, echo: 0, reverb: 0, tele: false, robot: false, delayMs: 320 };
    const PRESETS = {
        off: { on: false },
        gentle: { on: true, low: 0, mid: 0, high: 1, threshold: -18, ratio: 2, attack: 0.02, release: 0.25, makeup: 2, ceiling: -1 },
        voice: { on: true, low: -2, mid: 2, high: 3, threshold: -22, ratio: 3, attack: 0.01, release: 0.2, makeup: 4, ceiling: -1 },
        loud: { on: true, low: 2, mid: 0, high: 2, threshold: -26, ratio: 4, attack: 0.005, release: 0.15, makeup: 6, ceiling: -1 }
    };
    const MASTER0 = { ...PRESETS.gentle, on: false, preset: 'off', target: null };
    function normTrack(t) {
        t.eq = { ...EQ0, ...(t.eq || {}) };
        t.fx = { ...FX0, ...(t.fx || {}) };
        return t;
    }
    const shaped = (t) => t.eq.low || t.eq.mid || t.eq.high || t.eq.limit || (t.fx.on !== false && (t.fx.echo > 0 || t.fx.reverb > 0 || t.fx.tele || t.fx.robot));
    const db = (v) => Math.pow(10, v / 20);

    function inputFor(t) {
        const list = inputs();
        return list.find(s => s.id === t.input) || list.find(s => t.inputName && s.name === t.inputName) || list[0] || null;
    }

    /** How late a take arrives: monitor output delay + input delay. */
    function lagAuto(strip) {
        const ctx = M.ctx;
        let inLat = 0.01;
        try { const tr = strip && strip.stream && strip.stream.getAudioTracks()[0]; const l = tr && tr.getSettings().latency; if (l > 0) inLat = l; } catch {}
        return (ctx.outputLatency || 0) + (ctx.baseLatency || 0) + inLat;
    }
    function lag(strip) {
        const manual = LT.pref('dawLagMs', null);
        return manual == null ? lagAuto(strip) : manual / 1000;
    }

    /* =========================================================
       AUDIO
       ========================================================= */
    function ensureAudio() {
        if (A) return;
        const ctx = M.ctx;
        const input = ctx.createGain();
        const strip = M.makeStrip({ id: 'daw', name: 'Tracks', kind: 'daw', input, bus: M.lineBus, fx: false });
        // Always in your ears, whether or not it is on air.
        const mon = ctx.createGain();
        strip.mute.connect(mon); mon.connect(M.monitorMix);
        // Tracks sum into the mastering chain, which feeds the channel.
        const sum = ctx.createGain();
        const master = makeMaster(ctx);
        sum.connect(master.input); master.out.connect(input);
        A = { input, sum, master, strip, mon, tracks: new Map(), meter: loudMeter(ctx, master.out) };
        setOnAir(LT.pref('dawOnAir', true));
        M.report();
    }

    /* While Tracks is playing on air, the show recording notes it (recorder.js). */
    let announced = false;
    function announce(on) {
        on = !!(on && P && play && A && !A.strip.cueOnly);
        if (on === announced) return;
        announced = on;
        M.signal && M.signal(on ? { t: 'song', src: 'tracks', ev: 'start', meta: { kind: 'tracks', title: P.name } } : { t: 'song', src: 'tracks', ev: 'end' });
    }

    function setOnAir(on) {
        LT.setPref('dawOnAir', !!on);
        if (!A) return;
        A.strip.cueOnly = !on;
        announce(!!play);
        A.strip.onair.gain.setTargetAtTime(on ? 1 : 0, M.ctx.currentTime, 0.02);
        M.report();
    }

    /** One track's channel: EQ → effects → volume → pan. Same in the studio and in exports. */
    function trackChain(ctx, t) {
        const inp = ctx.createGain();
        const tone = M.makeTone(ctx), fx = M.makeFx(ctx);
        inp.connect(tone.input);
        tone.eqOut.connect(fx.input); fx.out.connect(tone.post);
        const vol = ctx.createGain(), pan = ctx.createStereoPanner();
        tone.out.connect(vol); vol.connect(pan);
        tone.apply(t.eq); fx.apply(t.fx);
        return { gain: inp, tone, fx, vol, pan };
    }

    function trackNodes(t) {
        let n = A.tracks.get(t.id);
        if (!n) {
            normTrack(t);
            n = trackChain(M.ctx, t);
            n.pan.connect(A.sum);
            A.tracks.set(t.id, n);
        }
        return n;
    }

    /* ---------- mastering ---------- */
    function setParam(ctx, param, v) {
        if (ctx instanceof OfflineAudioContext) param.value = v;
        else param.setTargetAtTime(v, ctx.currentTime, 0.03);
    }

    /** EQ → compressor → make-up → limiter → soft ceiling. Off: straight through. */
    function makeMaster(ctx) {
        const input = ctx.createGain(), out = ctx.createGain();
        const dry = ctx.createGain(), wet = ctx.createGain(), trim = ctx.createGain();
        const low = ctx.createBiquadFilter(); low.type = 'lowshelf'; low.frequency.value = 120;
        const mid = ctx.createBiquadFilter(); mid.type = 'peaking'; mid.frequency.value = 1000; mid.Q.value = 0.8;
        const high = ctx.createBiquadFilter(); high.type = 'highshelf'; high.frequency.value = 8000;
        const comp = ctx.createDynamicsCompressor(); comp.knee.value = 6;
        const makeup = ctx.createGain();
        const lim = ctx.createDynamicsCompressor(); lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.001; lim.release.value = 0.08;
        const pre = ctx.createGain(); pre.gain.value = 0.5;
        const shaper = ctx.createWaveShaper(); shaper.oversample = '4x';
        const post = ctx.createGain(); post.gain.value = 1;
        input.connect(dry); dry.connect(out);
        trim.connect(low);                // (input → trim: only while mastering is on; idle, it still cost the sound card its work) low.connect(mid); mid.connect(high); high.connect(comp);
        comp.connect(makeup); makeup.connect(lim); lim.connect(pre); pre.connect(shaper); shaper.connect(wet); wet.connect(out);
        let ceilingWas = null, wired = false, unwire = 0;
        function set(m, trimDb = 0) {
            const on = !!m.on;
            clearTimeout(unwire);
            if (on && !wired) { input.connect(trim); wired = true; }
            else if (!on && wired) unwire = setTimeout(() => { if (wired) { try { input.disconnect(trim); } catch { /* gone */ } wired = false; } }, 300);
            setParam(ctx, dry.gain, on ? 0 : 1);
            setParam(ctx, wet.gain, on ? 1 : 0);
            setParam(ctx, trim.gain, db(trimDb));
            setParam(ctx, low.gain, m.low); setParam(ctx, mid.gain, m.mid); setParam(ctx, high.gain, m.high);
            setParam(ctx, comp.threshold, m.threshold); setParam(ctx, comp.ratio, m.ratio);
            setParam(ctx, comp.attack, m.attack); setParam(ctx, comp.release, m.release);
            setParam(ctx, makeup.gain, db(m.makeup));
            setParam(ctx, lim.threshold, m.ceiling - 0.5);
            if (ceilingWas !== m.ceiling) {
                // Untouched below 85% of the ceiling, rounded off above it, never past it.
                ceilingWas = m.ceiling;
                const c = db(m.ceiling), knee = 0.85 * c, N = 4096, curve = new Float32Array(N);
                for (let i = 0; i < N; i++) {
                    const x = (i / (N - 1) * 2 - 1) * 2, a = Math.abs(x);
                    curve[i] = Math.sign(x) * (a <= knee ? a : knee + (c - knee) * Math.tanh((a - knee) / (c - knee)));
                }
                shaper.curve = curve;
            }
        }
        return { input, out, set };
    }

    /* ---------- loudness ----------
       LUFS: what streaming services and broadcasters measure. Live: a
       3-second "short-term" reading while you play. Exports: the proper
       integrated figure (ITU-R BS.1770, gated). */
    function loudMeter(ctx, node) {
        const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 38; hp.Q.value = 0.5;
        const sh = ctx.createBiquadFilter(); sh.type = 'highshelf'; sh.frequency.value = 1500; sh.gain.value = 4;
        const split = ctx.createChannelSplitter(2);
        const aL = ctx.createAnalyser(), aR = ctx.createAnalyser(), aP = ctx.createAnalyser();
        aL.fftSize = aR.fftSize = 4096; aP.fftSize = 2048;
        node.connect(hp); hp.connect(sh); sh.connect(split); split.connect(aL, 0); split.connect(aR, 1);
        node.connect(aP);
        const bL = new Float32Array(4096), bR = new Float32Array(4096), bP = new Float32Array(2048);
        const hist = [];
        let peak = 0, peakAt = 0;
        return {
            read() {
                aL.getFloatTimeDomainData(bL); aR.getFloatTimeDomainData(bR); aP.getFloatTimeDomainData(bP);
                let sl = 0, sr = 0, p = 0;
                for (let i = 0; i < 4096; i++) { sl += bL[i] * bL[i]; sr += bR[i] * bR[i]; }
                for (let i = 0; i < 2048; i++) { const v = Math.abs(bP[i]); if (v > p) p = v; }
                hist.push(sl / 4096 + sr / 4096);
                if (hist.length > 30) hist.shift();
                const now = performance.now();
                if (p >= peak || now - peakAt > 1500) { peak = p; peakAt = now; }
                const z = hist.reduce((a, b) => a + b, 0) / hist.length;
                return { lufs: z > 0 ? -0.691 + 10 * Math.log10(z) : -Infinity, peak: peak > 0 ? 20 * Math.log10(peak) : -Infinity };
            },
            reset() { hist.length = 0; peak = 0; }
        };
    }

    /** Integrated loudness of a rendered buffer (BS.1770-4: K-weighting, 400 ms blocks, gates). */
    function measureLufs(buf) {
        const fs = buf.sampleRate;
        // K-weighting, as libebur128 derives it for any sample rate.
        let f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196;
        let K = Math.tan(Math.PI * f0 / fs);
        const Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, 0.4996667741545416);
        let a0 = 1 + K / Q + K * K;
        const s1 = { b0: (Vh + Vb * K / Q + K * K) / a0, b1: 2 * (K * K - Vh) / a0, b2: (Vh - Vb * K / Q + K * K) / a0, a1: 2 * (K * K - 1) / a0, a2: (1 - K / Q + K * K) / a0 };
        f0 = 38.13547087602444; Q = 0.5003270373238773; K = Math.tan(Math.PI * f0 / fs);
        a0 = 1 + K / Q + K * K;
        const s2 = { b0: 1, b1: -2, b2: 1, a1: 2 * (K * K - 1) / a0, a2: (1 - K / Q + K * K) / a0 };
        const step = Math.round(fs * 0.1), block = step * 4;
        const nSteps = Math.floor(buf.length / step);
        const sums = new Float64Array(nSteps);            // energy per 100 ms, summed over channels
        for (let c = 0; c < Math.min(2, buf.numberOfChannels); c++) {
            const d = buf.getChannelData(c);
            let x1 = 0, x2 = 0, y1 = 0, y2 = 0, u1 = 0, u2 = 0, v1 = 0, v2 = 0;
            for (let i = 0; i < nSteps * step; i++) {
                const x = d[i];
                const y = s1.b0 * x + s1.b1 * x1 + s1.b2 * x2 - s1.a1 * y1 - s1.a2 * y2;
                x2 = x1; x1 = x; y2 = y1; y1 = y;
                const v = s2.b0 * y + s2.b1 * u1 + s2.b2 * u2 - s2.a1 * v1 - s2.a2 * v2;
                u2 = u1; u1 = y; v2 = v1; v1 = v;
                sums[(i / step) | 0] += v * v;
            }
        }
        const blocks = [];
        for (let i = 0; i + 4 <= nSteps; i++) blocks.push((sums[i] + sums[i + 1] + sums[i + 2] + sums[i + 3]) / block);
        const L = (z) => -0.691 + 10 * Math.log10(z);
        const abs = blocks.filter(z => z > 0 && L(z) > -70);
        if (!abs.length) return -Infinity;
        const rel = L(abs.reduce((a, b) => a + b, 0) / abs.length) - 10;
        const gated = abs.filter(z => L(z) > rel);
        return L(gated.reduce((a, b) => a + b, 0) / gated.length);
    }

    function peakDb(buf) {
        let p = 0;
        for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) { const v = d[i] < 0 ? -d[i] : d[i]; if (v > p) p = v; } }
        return p > 0 ? 20 * Math.log10(p) : -Infinity;
    }

    function applyMix() {
        if (!A || !P) return;
        const solo = P.tracks.some(t => t.solo);
        for (const t of P.tracks) {
            const n = trackNodes(t);
            const g = t.mute || (solo && !t.solo) ? 0 : t.vol;
            n.vol.gain.setTargetAtTime(g, M.ctx.currentTime, 0.02);
            n.pan.pan.setTargetAtTime(t.pan, M.ctx.currentTime, 0.02);
            n.tone.apply(t.eq); n.fx.apply(t.fx);
        }
        for (const [id, n] of A.tracks) if (!trackOf(id)) { n.pan.disconnect(); A.tracks.delete(id); }
        A.master.set(P.master);
    }

    /** One clip into a destination, with tiny fades so edits never click. */
    function scheduleClip(ctx, c, buf, dest, t0, from) {
        const end = c.start + c.dur;
        if (end <= from) return null;
        const into = Math.max(0, from - c.start);
        const when = t0 + Math.max(0, c.start - from);
        const len = c.dur - into;
        if (len <= 0.001) return null;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        const g = ctx.createGain();
        const f = Math.min(0.005, len / 4);
        g.gain.setValueAtTime(0, when);
        g.gain.linearRampToValueAtTime(1, when + f);
        g.gain.setValueAtTime(1, when + len - f);
        g.gain.linearRampToValueAtTime(0, when + len);
        src.connect(g); g.connect(dest);
        src.start(when, c.offset + into, len);
        return src;
    }

    function startPlayback(from) {
        stopSources();
        if (A) A.meter.reset();
        const ctx = M.ctx, t0 = ctx.currentTime + 0.08;
        play = { ctxStart: t0, from, srcs: [] };
        for (const c of P.clips) {
            const buf = buffers.get(c.file), t = trackOf(c.track);
            if (!buf || !t) continue;
            const s = scheduleClip(ctx, c, buf, trackNodes(t).gain, t0, from);
            if (s) play.srcs.push(s);
        }
        loop();
        paintTransport();
        announce(true);
    }

    function stopSources() {
        if (!play) return;
        for (const s of play.srcs) { try { s.stop(); } catch {} }
        play = null;
    }

    async function doPlay() {
        if (!P) return;
        if (rec) return doStop();
        if (play) { pos = now(); stopSources(); announce(false); paintTransport(); return; }   // pause
        if (pos >= projectEnd() && projectEnd() > 0) pos = 0;
        startPlayback(pos);
    }

    async function doStop() {
        if (rec) await finishRecording();
        if (play) { pos = now(); stopSources(); }
        announce(false);
        paintTransport(); paintPlayhead();
    }

    /* ---------- recording ---------- */
    function ensureWorklet() {
        if (!workletReady) workletReady = M.ctx.audioWorklet.addModule('/js/daw-worklet.js');
        return workletReady;
    }

    async function doRecord() {
        if (rec) return doStop();
        if (!P) await newProject();
        const armed = P.tracks.filter(t => t.armed);
        if (!armed.length) { LT.toast('Arm a track first — press ● on it (or add one with + Track).', 'warn'); return; }
        const plan = [];
        for (const t of armed) {
            const s = inputFor(t);
            if (!s) { LT.toast('No input to record from. Add a mic or line in on the Mixer.', 'warn'); return; }
            if (s.lost) { LT.toast(`${s.name} is disconnected.`, 'bad'); return; }
            plan.push({ t, s });
        }
        await ensureWorklet();
        if (play) { pos = now(); stopSources(); }
        startPlayback(pos);
        rec = { from: pos, ctxStart: play.ctxStart, takes: [] };
        for (const { t, s } of plan) {
            const node = new AudioWorkletNode(M.ctx, 'daw-rec', { numberOfInputs: 1, numberOfOutputs: 0 });
            const take = { track: t.id, strip: s, node, chunks: [], ch: 1, t0: null, pk: [], pkStep: Math.round(M.ctx.sampleRate / PEAKS_PER_SEC), pkN: 0, pkMax: 0 };
            take.done = new Promise(r => { take.finish = r; });
            node.port.onmessage = (e) => {
                const d = e.data;
                if (d.t0 != null) { take.t0 = d.t0; take.ch = d.ch; }
                if (d.data) { take.chunks.push(d.data); livePeaks(take, d.data); }
                if (d.done) take.finish();
            };
            s.input.connect(node);
            node.port.postMessage({ start: true });
            rec.takes.push(take);
        }
        M.log && M.log('daw', `Recording a take on ${plan.map(x => x.t.name).join(', ')}`);
        render();          // the recording box and the REC badge on each armed track
    }

    /** Peaks as the take arrives, so it draws while you record. */
    function livePeaks(k, data) {
        const n = data[0].length;
        for (let i = 0; i < n; i++) {
            let v = data[0][i] < 0 ? -data[0][i] : data[0][i];
            if (data[1]) { const w = data[1][i] < 0 ? -data[1][i] : data[1][i]; if (w > v) v = w; }
            if (v > k.pkMax) k.pkMax = v;
            if (++k.pkN === k.pkStep) { k.pk.push(k.pkMax); k.pkN = 0; k.pkMax = 0; }
        }
    }

    function drawLive(k, el, widthPx) {
        let cv = el.firstElementChild;
        if (!cv) { el.innerHTML = '<canvas></canvas><span class="daw-cname">● REC</span>'; cv = el.firstElementChild; }
        const w = Math.max(1, Math.min(4000, Math.round(widthPx))), h = 56;
        if (cv.width !== w) cv.width = w;
        cv.height = h;
        const g = cv.getContext('2d');
        g.clearRect(0, 0, w, h);
        g.fillStyle = '#ff5a6e';
        const per = k.pk.length / w;
        if (!k.pk.length) return;
        for (let x = 0; x < w; x++) {
            const a = Math.floor(x * per), b = Math.max(a + 1, Math.floor((x + 1) * per));
            let m = 0;
            for (let i = a; i < b && i < k.pk.length; i++) if (k.pk[i] > m) m = k.pk[i];
            const y = Math.max(1, Math.min(1, m) * (h / 2 - 2));
            g.fillRect(x, h / 2 - y, 1, y * 2);
        }
    }

    async function finishRecording() {
        const r = rec;
        rec = null;
        for (const k of r.takes) k.node.port.postMessage({ stop: true });
        await Promise.all(r.takes.map(k => Promise.race([k.done, new Promise(ok => setTimeout(ok, 1500))])));
        snapshot();
        const made = [];
        for (const k of r.takes) {
            try { k.strip.input.disconnect(k.node); } catch {}
            const len = k.chunks.reduce((n, c) => n + c[0].length, 0);
            if (len < RATE * 0.1 || k.t0 == null) continue;
            const buf = M.ctx.createBuffer(k.ch, len, M.ctx.sampleRate);
            for (let c = 0; c < k.ch; c++) {
                const out = buf.getChannelData(c);
                let o = 0;
                for (const chunk of k.chunks) { out.set(chunk[c] || chunk[0], o); o += chunk[0].length; }
            }
            // Where it belongs on the timeline: when the first sample arrived,
            // relative to the playback clock, moved earlier by the lag.
            let start = r.from + (k.t0 - r.ctxStart) - lag(k.strip), offset = 0;
            if (start < 0) { offset = -start; start = 0; }
            const t = trackOf(k.track);
            const temp = 'pending-' + uid();
            buffers.set(temp, buf);
            peaks.set(temp, makePeaks(buf));
            const n = P.clips.filter(c => c.track === k.track).length + 1;
            const clip = { id: uid(), track: k.track, file: temp, name: `Take ${n}`, start, offset, dur: buf.duration - offset };
            P.clips.push(clip);
            made.push({ clip, buf });
        }
        render();
        if (!made.length) { LT.toast('Nothing was recorded.', 'warn'); return; }
        LT.toast(made.length > 1 ? `${made.length} takes recorded — saving…` : 'Take recorded — saving…', 'ok');
        for (const { clip, buf } of made) {
            try {
                const file = await upload(encodeWav(buf));
                renameFile(clip.file, file, { name: clip.name, ch: buf.numberOfChannels, dur: buf.duration });
            } catch (e) { LT.toast('A take could not be saved to disk: ' + e.message, 'bad'); }
        }
        scheduleSave(true);
    }

    function renameFile(from, to, meta) {
        buffers.set(to, buffers.get(from)); buffers.delete(from);
        peaks.set(to, peaks.get(from)); peaks.delete(from);
        P.files[to] = meta;
        for (const c of P.clips) if (c.file === from) c.file = to;
        undoStack = undoStack.map(s => s.split(from).join(to));
        render();
    }

    async function upload(blob) {
        const res = await fetch(`/api/daw/projects/${P.id}/audio`, { method: 'POST', body: blob });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(d.error || `HTTP ${res.status}`);
        return d.file;
    }

    /* ---------- WAV ---------- */
    function encodeWav(buf, channels = buf.numberOfChannels) {
        const ch = Math.min(2, channels), len = buf.length, rate = buf.sampleRate;
        const data = new DataView(new ArrayBuffer(44 + len * ch * 2));
        const str = (o, s) => { for (let i = 0; i < s.length; i++) data.setUint8(o + i, s.charCodeAt(i)); };
        str(0, 'RIFF'); data.setUint32(4, 36 + len * ch * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
        data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, ch, true);
        data.setUint32(24, rate, true); data.setUint32(28, rate * ch * 2, true); data.setUint16(32, ch * 2, true); data.setUint16(34, 16, true);
        str(36, 'data'); data.setUint32(40, len * ch * 2, true);
        const chans = [];
        for (let c = 0; c < ch; c++) chans.push(buf.getChannelData(Math.min(c, buf.numberOfChannels - 1)));
        let o = 44;
        for (let i = 0; i < len; i++) {
            for (let c = 0; c < ch; c++) {
                const v = Math.max(-1, Math.min(1, chans[c][i]));
                data.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7FFF, true); o += 2;
            }
        }
        return new Blob([data.buffer], { type: 'audio/wav' });
    }

    function makePeaks(buf) {
        const step = Math.max(1, Math.round(buf.sampleRate / PEAKS_PER_SEC));
        const n = Math.ceil(buf.length / step), out = new Float32Array(n);
        for (let c = 0; c < buf.numberOfChannels; c++) {
            const d = buf.getChannelData(c);
            for (let i = 0; i < n; i++) {
                let m = out[i];
                for (let j = i * step, e = Math.min(d.length, j + step); j < e; j++) { const v = d[j] < 0 ? -d[j] : d[j]; if (v > m) m = v; }
                out[i] = m;
            }
        }
        return out;
    }

    /* =========================================================
       PROJECTS
       ========================================================= */
    async function listProjects(selectId) {
        const list = await LT.api('/api/daw/projects');
        const sel = $('#dawProj', root);
        sel.innerHTML = '<option value="">— Open a project —</option>' + list.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
        sel.value = selectId || (P && P.id) || '';
        return list;
    }

    async function newProject(name) {
        if (rec || play) await doStop();
        const d = new Date(), p2 = (n) => String(n).padStart(2, '0');
        name = name || `Session ${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}.${p2(d.getMinutes())}`;
        const p = await LT.api('/api/daw/projects', { body: { name } });
        await open(p.id);
        addTrack();
        return P;
    }

    async function open(id) {
        if (rec || play) await doStop();
        if (!id) return;
        const p = await LT.api('/api/daw/projects/' + id);
        ensureAudio();
        for (const n of A.tracks.values()) n.pan.disconnect();
        A.tracks.clear();
        buffers.clear(); peaks.clear(); undoStack = []; selId = null; pos = 0;
        P = p; P.files = P.files || {};
        P.master = { ...MASTER0, ...(P.master || {}) };
        for (const t of P.tracks) { t.armed = false; normTrack(t); }
        LT.setPref('dawProject', id);
        render();
        await listProjects(id);
        const files = Object.keys(P.files), status = $('#dawStatus', root);
        let n = 0;
        await Promise.all(files.map(async (f) => {
            try {
                const ab = await (await fetch(`/api/daw/projects/${id}/audio/${f}`)).arrayBuffer();
                const buf = await M.ctx.decodeAudioData(ab);
                if (!P || P.id !== id) return;
                buffers.set(f, buf); peaks.set(f, makePeaks(buf));
            } catch { LT.toast(`One of the recordings in “${P.name}” could not be loaded.`, 'warn'); }
            status.textContent = `Loading audio ${++n} of ${files.length}…`;
        }));
        if (P && P.id === id) { applyMix(); render(); }
    }

    function scheduleSave(now) {
        clearTimeout(saveT);
        const run = async () => {
            if (!P) return;
            const body = { name: P.name, tracks: P.tracks, files: P.files, master: P.master, clips: P.clips.filter(c => !c.file.startsWith('pending-')) };
            try { await LT.api('/api/daw/projects/' + P.id, { body }); setStatus(); }
            catch (e) { LT.toast('Tracks: not saved — ' + e.message, 'bad'); }
        };
        if (now) run(); else saveT = setTimeout(run, 600);
    }

    /* ---------- undo ---------- */
    function snapshot() {
        if (!P) return;
        undoStack.push(JSON.stringify({ tracks: P.tracks.map(t => ({ ...t, armed: false })), clips: P.clips }));
        if (undoStack.length > 50) undoStack.shift();
    }
    function undo() {
        if (!undoStack.length) { LT.toast('Nothing to undo.', 'warn'); return; }
        const s = JSON.parse(undoStack.pop());
        const armed = new Set(P.tracks.filter(t => t.armed).map(t => t.id));
        P.tracks = s.tracks.map(t => normTrack({ ...t, armed: armed.has(t.id) }));
        // Takes saved after the snapshot was taken were renamed from pending-…;
        // a clip that still points at a pending name is dropped.
        P.clips = s.clips.filter(c => buffers.has(c.file));
        applyMix(); render(); scheduleSave();
        if (play) startPlayback(now());
    }
    /** Every edit: snapshot first, then change, then this. */
    function changed({ replay = true } = {}) {
        applyMix(); render(); scheduleSave();
        if (replay && play && !rec) startPlayback(now());
    }

    /* ---------- tracks & clips ---------- */
    function addTrack(name) {
        if (!P) return;
        snapshot();
        const ins = inputs(), first = ins[0];
        const t = {
            id: uid(), name: name || `Track ${P.tracks.length + 1}`, vol: 1, pan: 0, mute: false, solo: false,
            input: first ? first.id : '', inputName: first ? first.name : '', armed: !P.tracks.some(x => x.armed),
            eq: { ...EQ0 }, fx: { ...FX0 }
        };
        P.tracks.push(t);
        if (A) trackNodes(t);
        changed({ replay: false });
        return t;
    }

    function deleteClip(id) {
        const c = clipOf(id); if (!c) return;
        snapshot();
        P.clips = P.clips.filter(x => x !== c);
        if (selId === id) selId = null;
        changed();
    }

    function splitAt(id, t) {
        const c = clipOf(id);
        if (!c || t <= c.start + 0.02 || t >= c.start + c.dur - 0.02) { LT.toast('Put the playhead inside the selected take to split it.', 'warn'); return; }
        snapshot();
        const cut = t - c.start;
        const b = { ...c, id: uid(), start: t, offset: c.offset + cut, dur: c.dur - cut };
        c.dur = cut;
        P.clips.push(b);
        selId = b.id;
        changed();
    }

    /* ---------- import ---------- */
    async function importAudio(ab, name, trackId) {
        if (!P) await newProject();
        let buf;
        try { buf = await M.ctx.decodeAudioData(ab.slice(0)); }
        catch { LT.toast(`“${name}” could not be read as audio.`, 'bad'); return; }
        setStatus(`Saving “${name}”…`);
        let file;
        try { file = await upload(new Blob([ab])); }
        catch (e) { LT.toast(`“${name}” was not imported: ${e.message}`, 'bad'); setStatus(); return; }
        snapshot();
        buffers.set(file, buf); peaks.set(file, makePeaks(buf));
        P.files[file] = { name, ch: buf.numberOfChannels, dur: buf.duration };
        let t = trackOf(trackId);
        if (!t) {
            t = { id: uid(), name: name.replace(/\.[^.]+$/, '').slice(0, 40), vol: 1, pan: 0, mute: false, solo: false, input: '', inputName: '', armed: false, eq: { ...EQ0 }, fx: { ...FX0 } };
            P.tracks.push(t);
        }
        P.clips.push({ id: uid(), track: t.id, file, name: name.replace(/\.[^.]+$/, '').slice(0, 60), start: pos, offset: 0, dur: buf.duration });
        changed();
        LT.toast(`Imported “${name}”.`, 'ok');
    }

    async function libraryDialog() {
        const dlg = document.createElement('dialog');
        dlg.className = 'daw-dlg';
        dlg.innerHTML = `<form method="dialog"><h3>Import from your library</h3>
<input type="search" placeholder="Search songs" autofocus aria-label="Search the library">
<ul class="list daw-lib"></ul><div class="row"><button class="btn">Close</button></div></form>`;
        document.body.appendChild(dlg);
        const q = $('input', dlg), ul = $('ul', dlg);
        const search = async () => {
            const r = await LT.api('/api/library?q=' + encodeURIComponent(q.value)).catch(() => ({ tracks: [] }));
            ul.innerHTML = r.tracks.slice(0, 60).map(t => `<li><div class="li-main"><div class="li-title">${esc(t.title)}</div><div class="li-sub">${esc(t.artist || '')}</div></div><button type="button" class="btn btn-sm" data-id="${esc(t.id)}" data-name="${esc((t.artist ? t.artist + ' - ' : '') + t.title)}">Import</button></li>`).join('') || '<li class="empty">Nothing found.</li>';
        };
        let qt; q.addEventListener('input', () => { clearTimeout(qt); qt = setTimeout(search, 200); });
        ul.addEventListener('click', async (e) => {
            const b = e.target.closest('button[data-id]'); if (!b) return;
            b.disabled = true; b.textContent = 'Importing…';
            const ab = await (await fetch('/media/track/' + b.dataset.id)).arrayBuffer();
            await importAudio(ab, b.dataset.name);
            dlg.close();
        });
        dlg.addEventListener('close', () => dlg.remove());
        dlg.showModal();
        search();
    }

    /* ---------- export ---------- */
    /** The whole chain, offline. trimDb nudges the level into mastering (for a loudness target). */
    async function renderOnce(onlyTrack, useMaster, trimDb) {
        const end = projectEnd();
        if (!end) throw new Error('There is nothing to export yet.');
        // Leave room for echo and reverb tails.
        const tail = P.tracks.some(t => t.fx.on !== false && (t.fx.echo > 0 || t.fx.reverb > 0)) ? 3 : 0.25;
        const ctx = new OfflineAudioContext(2, Math.ceil((end + tail) * RATE), RATE);
        const bus = ctx.createGain();
        if (useMaster && P.master.on) {
            const m = makeMaster(ctx);
            m.set(P.master, trimDb);
            bus.connect(m.input); m.out.connect(ctx.destination);
        } else {
            bus.gain.value = db(trimDb);
            bus.connect(ctx.destination);
        }
        const solo = P.tracks.some(t => t.solo);
        for (const t of P.tracks) {
            if (onlyTrack ? t.id !== onlyTrack : (t.mute || (solo && !t.solo))) continue;
            const ch = trackChain(ctx, normTrack(t));
            ch.vol.gain.value = t.vol; ch.pan.pan.value = t.pan;
            ch.pan.connect(bus);
            for (const c of P.clips) if (c.track === t.id && buffers.get(c.file)) scheduleClip(ctx, c, buffers.get(c.file), ch.gain, 0, 0);
        }
        return ctx.startRendering();
    }

    /**
     * Render, then (if asked) bring it to a loudness target.
     * Too quiet: push more level into the chain (mastering's limiter keeps
     * the peaks safe); the compressor bends the response, so each step
     * learns from the last. Too loud: turn the finished file down — exact,
     * and turning down can never clip.
     */
    async function renderFinal({ onlyTrack = null, master = true, target = null } = {}) {
        let trim = 0, buf = await renderOnce(onlyTrack, master, 0), L = measureLufs(buf);
        if (target != null && isFinite(L)) {
            let pT = null, pL = null;
            for (let i = 0; i < 5 && L < target - 0.2; i++) {
                setStatus(`Bringing it up to ${target} LUFS…`);
                let step = target - L;
                if (pL != null && L - pL > 0.05) step = (target - L) * (trim - pT) / (L - pL);
                step = Math.max(0.3, Math.min(24, step));
                pT = trim; pL = L; trim += step;
                buf = await renderOnce(onlyTrack, master, trim);
                L = measureLufs(buf);
            }
            if (L > target + 0.05) {
                const g = db(target - L);
                for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] *= g; }
                L = measureLufs(buf);
            }
        }
        return { buf, lufs: L, peak: peakDb(buf) };
    }

    function encodeMp3(buf, kbps) {
        return new Promise((resolve, reject) => {
            const w = new Worker('/js/mp3-worker.js');
            const l = buf.getChannelData(0).slice(), r = (buf.numberOfChannels > 1 ? buf.getChannelData(1) : buf.getChannelData(0)).slice();
            w.onmessage = (e) => {
                if (e.data.progress != null) { setStatus(`Making the MP3… ${Math.round(e.data.progress * 100)}%`); return; }
                w.terminate(); resolve(e.data.blob);
            };
            w.onerror = (e) => { w.terminate(); reject(new Error(e.message || 'MP3 encoder failed')); };
            w.postMessage({ l, r, rate: buf.sampleRate, kbps }, [l.buffer, r.buffer]);
        });
    }

    async function encodeAs(buf, fmt) {
        if (fmt === 'wav') return { blob: encodeWav(buf, 2), ext: 'wav' };
        return { blob: await encodeMp3(buf, fmt === 'mp3-320' ? 320 : 192), ext: 'mp3' };
    }

    async function saveExport(blob, name) {
        const res = await fetch(`/api/daw/projects/${P.id}/export?name=${encodeURIComponent(name)}`, { method: 'POST', body: blob });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(d.error || `HTTP ${res.status}`);
        return d;
    }

    function download(blob, name) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = name; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 20000);
    }

    async function toPad(blob, label) {
        if (blob.size > 15 * 1024 * 1024) throw new Error('Too long for a pad (over 15 MB). Trim it, or export a shorter section.');
        const r = await LT.api('/api/sfx?name=' + encodeURIComponent(label), { method: 'POST', body: blob });
        await LT.PadEditor.assign(r.file, label);
    }

    function exportDialog() {
        if (!P) { LT.toast('Open a project first.', 'warn'); return; }
        if (!projectEnd()) { LT.toast('There is nothing to export yet.', 'warn'); return; }
        const o = { fmt: 'wav', download: true, library: false, pad: false, master: true, ...LT.pref('dawExport', {}) };
        const target = P.master.target == null ? '' : String(P.master.target);
        const dlg = document.createElement('dialog');
        dlg.className = 'daw-dlg';
        dlg.innerHTML = `<form method="dialog" class="form"><h3>Export “${esc(P.name)}”</h3>
<label>Format <select name="fmt">
  <option value="wav">WAV — full quality</option><option value="mp3-320">MP3, 320 kbps</option><option value="mp3-192">MP3, 192 kbps — smaller</option></select></label>
<label class="chk"><input type="checkbox" name="master"${P.master.on ? '' : ' disabled'}> Through mastering${P.master.on ? '' : ' (mastering is off)'}</label>
<label>Loudness <select name="target">
  <option value="">Leave it as it is</option><option value="-16">−16 LUFS — talk, podcasts</option>
  <option value="-14">−14 LUFS — music for streaming</option><option value="-23">−23 LUFS — broadcast</option></select></label>
<fieldset class="daw-dest"><legend>Also</legend>
  <label class="chk"><input type="checkbox" name="download"> Download it</label>
  <label class="chk"><input type="checkbox" name="library"> Add it to your library (folder “made in tracks”)</label>
  <label class="chk"><input type="checkbox" name="pad"> Put it on a soundboard pad</label>
</fieldset>
<p class="hint">A copy is always kept in the project's exports folder.</p>
<div class="row"><button class="btn btn-primary" value="go">Export</button><button class="btn" value="cancel">Cancel</button></div></form>`;
        document.body.appendChild(dlg);
        const f = $('form', dlg);
        f.fmt.value = o.fmt; f.target.value = target;
        f.master.checked = P.master.on && o.master !== false;
        f.download.checked = !!o.download; f.library.checked = !!o.library; f.pad.checked = !!o.pad;
        dlg.addEventListener('close', async () => {
            const go = dlg.returnValue === 'go';
            const opt = { fmt: f.fmt.value, master: f.master.checked, download: f.download.checked, library: f.library.checked, pad: f.pad.checked };
            const tgt = f.target.value === '' ? null : Number(f.target.value);
            dlg.remove();
            if (!go) return;
            LT.setPref('dawExport', opt);
            if (P.master.target !== tgt) { P.master.target = tgt; scheduleSave(); paintMaster(); }
            await exportMix({ ...opt, target: tgt });
        });
        dlg.showModal();
    }

    async function exportMix(opt) {
        setStatus('Rendering the mix…');
        try {
            const { buf, lufs, peak } = await renderFinal({ master: opt.master, target: opt.target });
            const { blob, ext } = await encodeAs(buf, opt.fmt);
            const r = await saveExport(blob, `${P.name} - mix`);
            const done = [`Saved “${r.file}”`];
            if (opt.download) download(blob, r.file);
            if (opt.library) {
                const res = await fetch(`/api/daw/projects/${P.id}/library?name=${encodeURIComponent(P.name)}`, { method: 'POST', body: blob });
                const t = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(t.error || 'Could not add it to the library.');
                LT.toast(`“${t.title}” is in your library.`, 'ok', { label: 'Queue it', run: () => LT.Console.cmd('queue.add', { ids: [t.id] }) });
            }
            if (opt.pad) await toPad(ext === 'mp3' ? blob : await encodeMp3(buf, 192), P.name);
            const level = `${isFinite(lufs) ? lufs.toFixed(1) : '—'} LUFS, peak ${isFinite(peak) ? peak.toFixed(1) : '—'} dB`;
            const clips = peak > -0.05;
            LT.toast(`${done.join('')} — ${level}${clips ? '. It clips: turn mastering on (its limiter stops that) or turn tracks down.' : '.'}`, clips ? 'warn' : 'ok', { label: 'Show folder', run: reveal });
        } catch (e) { LT.toast('Export failed: ' + e.message, 'bad'); }
        setStatus();
    }

    async function exportStems() {
        if (!P) return;
        const used = P.tracks.filter(t => P.clips.some(c => c.track === t.id));
        if (!used.length) { LT.toast('There is nothing to export yet.', 'warn'); return; }
        const fmt = (LT.pref('dawExport', {}).fmt) || 'wav';
        try {
            for (let i = 0; i < used.length; i++) {
                setStatus(`Rendering stem ${i + 1} of ${used.length}…`);
                // A stem is the track as you hear it (its EQ and effects), without mastering.
                const { buf } = await renderFinal({ onlyTrack: used[i].id, master: false });
                const { blob } = await encodeAs(buf, fmt);
                await saveExport(blob, `${P.name} - ${String(i + 1).padStart(2, '0')} ${used[i].name}`);
            }
            LT.toast(`${used.length} stems saved (${fmt === 'wav' ? 'WAV' : 'MP3'}).`, 'ok', { label: 'Show folder', run: reveal });
        } catch (e) { LT.toast('Export failed: ' + e.message, 'bad'); }
        setStatus();
    }

    /* ---------- per-track EQ and effects ---------- */
    function trackFxDialog(t) {
        const dlg = document.createElement('dialog');
        dlg.className = 'daw-dlg';
        const rng = (k, label, min, max, step, grp) => `<label>${label} <input type="range" data-g="${grp}" data-k="${k}" min="${min}" max="${max}" step="${step}"><output></output></label>`;
        dlg.innerHTML = `<form method="dialog" class="form"><h3>${esc(t.name)} — EQ &amp; effects</h3>
<div class="daw-fx-grid">
<fieldset><legend>EQ</legend>
  ${rng('low', 'Low', -12, 12, 1, 'eq')}${rng('mid', 'Mid', -12, 12, 1, 'eq')}${rng('high', 'High', -12, 12, 1, 'eq')}
  <label class="chk"><input type="checkbox" data-g="eq" data-k="limit"> Limiter</label>
  <button type="button" class="btn btn-sm" data-flat>Flat</button>
</fieldset>
<fieldset><legend>Effects</legend>
  <label class="chk"><input type="checkbox" data-g="fx" data-k="on"> Effects on</label>
  ${rng('echo', 'Echo', 0, 1, 0.05, 'fx')}${rng('delayMs', 'Echo time (ms)', 60, 1200, 10, 'fx')}${rng('reverb', 'Reverb', 0, 1, 0.05, 'fx')}
  <label class="chk"><input type="checkbox" data-g="fx" data-k="tele"> Telephone</label>
  <label class="chk"><input type="checkbox" data-g="fx" data-k="robot"> Robot</label>
</fieldset>
</div>
<p class="hint">Changes play straight away and go into exports. Undo brings back the settings from before you opened this.</p>
<div class="row"><button class="btn btn-primary">Done</button></div></form>`;
        document.body.appendChild(dlg);
        let snapped = false;
        const fill = () => {
            for (const i of $$('[data-k]', dlg)) {
                const v = t[i.dataset.g][i.dataset.k];
                if (i.type === 'checkbox') i.checked = i.dataset.k === 'on' ? v !== false : !!v;
                else { i.value = v; i.nextElementSibling.textContent = i.dataset.g === 'eq' ? (v > 0 ? '+' : '') + v + ' dB' : i.dataset.k === 'delayMs' ? v : Math.round(v * 100) + '%'; }
            }
        };
        const change = (e) => {
            const i = e.target; if (!i.dataset.k) return;
            if (!snapped) { snapshot(); snapped = true; }
            t[i.dataset.g][i.dataset.k] = i.type === 'checkbox' ? i.checked : +i.value;
            fill(); applyMix(); scheduleSave(); paintFxButtons();
        };
        dlg.addEventListener('input', change);
        dlg.addEventListener('change', change);
        $('[data-flat]', dlg).addEventListener('click', () => { if (!snapped) { snapshot(); snapped = true; } t.eq = { ...EQ0 }; fill(); applyMix(); scheduleSave(); paintFxButtons(); });
        dlg.addEventListener('close', () => dlg.remove());
        fill();
        dlg.showModal();
    }

    function paintFxButtons() {
        if (!root || !P) return;
        for (const b of $$('[data-ta="fx"]', root)) { const t = trackOf(b.closest('[data-t]').dataset.t); if (t) b.classList.toggle('on', !!shaped(t)); }
    }

    /* ---------- mastering panel ---------- */
    function paintMaster() {
        const box = root && $('.daw-master', root);
        if (!box || !P) return;
        const m = P.master;
        for (const i of $$('[data-m]', box)) {
            const k = i.dataset.m;
            if (document.activeElement === i && i.type === 'range') continue;
            if (i.type === 'checkbox') i.checked = !!m[k];
            else if (k === 'target') i.value = m.target == null ? '' : String(m.target);
            else if (k === 'attack' || k === 'release') i.value = Math.round(m[k] * 1000);
            else i.value = m[k];
            const out = i.nextElementSibling;
            if (out && out.tagName === 'OUTPUT') {
                const v = +i.value;
                out.textContent = k === 'ratio' ? v + ':1' : k === 'attack' || k === 'release' ? v + ' ms' : (v > 0 && k !== 'threshold' && k !== 'ceiling' ? '+' : '') + v + ' dB';
            }
        }
        box.classList.toggle('off', !m.on);
        $('[data-d="master"]', root).classList.toggle('on', !!m.on);
    }

    function reveal() { if (P) LT.api(`/api/daw/projects/${P.id}/reveal`, { method: 'POST' }).catch(e => LT.toast(e.message, 'bad')); }

    /* =========================================================
       UI
       ========================================================= */
    D.mount = function () {
        root = document.querySelector('section[data-panel="daw"]');   // not body, which names the open tab the same way
        if (!root || root.dataset.mounted) return;
        root.dataset.mounted = '1';
        root.innerHTML = `
<div class="daw-head row wrap">
  <h2>Tracks</h2>
  <select id="dawProj" aria-label="Project"></select>
  <button class="btn btn-sm" data-d="new">+ New project</button>
  <button class="btn btn-sm" data-d="rename" title="Rename this project">Rename</button>
  <button class="btn btn-sm" data-d="delproj" title="Delete this project and its recordings">Delete</button>
  <span class="grow"></span>
  <button class="btn btn-sm" data-d="collapse" aria-expanded="true">Hide</button>
</div>
<div class="daw-body">
  <div class="row wrap daw-transport">
    <button class="btn" data-d="home" title="Back to the start">⏮</button>
    <button class="btn btn-big" data-d="play" title="Play / pause (Space)">▶</button>
    <button class="btn" data-d="stop" title="Stop">■</button>
    <button class="btn daw-recbtn" data-d="rec" title="Record on the armed tracks (R)">● Rec</button>
    <span class="daw-time" id="dawTime">0:00.0</span>
    <label class="chk" title="On: listeners hear the tracks. Off: only you hear them, in your monitor."><input type="checkbox" id="dawOnAir"> On air</label>
    <span class="grow"></span>
    <button class="btn btn-sm" data-d="undo" title="Undo (Ctrl+Z)">↶ Undo</button>
    <button class="btn btn-sm" data-d="split" title="Split the selected take at the playhead (S)">Split</button>
    <button class="btn btn-sm" data-d="delclip" title="Delete the selected take (Delete)">Delete take</button>
  </div>
  <div class="row wrap daw-tools">
    <button class="btn btn-sm" data-d="addtrack">+ Track</button>
    <button class="btn btn-sm" data-d="import" title="WAV, MP3, OGG, FLAC, M4A — or drop files on a track">Import file</button>
    <button class="btn btn-sm" data-d="lib">From library</button>
    <button class="btn btn-sm" data-d="master" title="EQ, compressor and limiter on the whole Tracks mix">Mastering</button>
    <button class="btn btn-sm" data-d="export" title="WAV or MP3; download it, add it to the library, or put it on a pad">Export mix…</button>
    <button class="btn btn-sm" data-d="stems" title="One file per track, into the exports folder">Export stems</button>
    <button class="btn btn-sm" data-d="folder">Exports folder</button>
    <span class="grow"></span>
    <label class="inline" title="Takes arrive a little late: what you hear leaves the computer late, and your voice reaches it late. New takes are moved earlier by this much.">Lag fix
      <input type="number" id="dawLag" min="0" max="500" step="1" style="width:4.5em"> ms</label>
    <label class="chk"><input type="checkbox" id="dawLagAuto"> auto</label>
    <button class="btn btn-sm" data-d="zoomout" title="Zoom out">−</button>
    <button class="btn btn-sm" data-d="zoomin" title="Zoom in">+</button>
  </div>
  <div class="daw-master" hidden>
    <div class="row wrap">
      <label class="chk"><input type="checkbox" data-m="on"> <b>Mastering on</b></label>
      <label>Preset <select data-m="preset"><option value="off">Off</option><option value="gentle">Gentle</option><option value="voice">Voice</option><option value="loud">Loud</option><option value="custom">Custom</option></select></label>
      <span class="hint daw-loud" id="dawLoud">Loudness — play to measure</span>
    </div>
    <div class="daw-master-grid">
      <fieldset><legend>EQ</legend>
        <label>Low <input type="range" data-m="low" min="-12" max="12" step="1"><output></output></label>
        <label>Mid <input type="range" data-m="mid" min="-12" max="12" step="1"><output></output></label>
        <label>High <input type="range" data-m="high" min="-12" max="12" step="1"><output></output></label>
      </fieldset>
      <fieldset><legend>Compressor</legend>
        <label>Threshold <input type="range" data-m="threshold" min="-60" max="0" step="1"><output></output></label>
        <label>Ratio <input type="range" data-m="ratio" min="1" max="20" step="0.5"><output></output></label>
        <label>Attack <input type="range" data-m="attack" min="1" max="200" step="1"><output></output></label>
        <label>Release <input type="range" data-m="release" min="20" max="1000" step="10"><output></output></label>
      </fieldset>
      <fieldset><legend>Output</legend>
        <label>Make-up gain <input type="range" data-m="makeup" min="0" max="18" step="0.5"><output></output></label>
        <label>Ceiling <input type="range" data-m="ceiling" min="-6" max="0" step="0.1"><output></output></label>
        <label>Export loudness <select data-m="target"><option value="">Leave as is</option><option value="-16">−16 LUFS (talk)</option><option value="-14">−14 LUFS (music)</option><option value="-23">−23 LUFS (broadcast)</option></select></label>
      </fieldset>
    </div>
  </div>
  <div class="daw-scroll" id="dawScroll"><div class="daw-grid" id="dawGrid"></div></div>
  <p class="hint" id="dawStatus"></p>
  <input type="file" id="dawFile" accept="audio/*,.wav,.mp3,.ogg,.flac,.m4a" multiple hidden>
</div>`;
        bindUI();
        const collapsed = LT.pref('dawCollapsed', false);
        root.classList.toggle('collapsed', collapsed);
        $('[data-d="collapse"]', root).textContent = collapsed ? 'Show' : 'Hide';
        $('#dawOnAir', root).checked = LT.pref('dawOnAir', true);
        paintLag();
        listProjects().then(list => {
            const last = LT.pref('dawProject', '');
            if (last && list.some(p => p.id === last)) open(last);
            else render();
        }).catch(() => render());
        setInterval(paintLag, 3000);
    };

    function setStatus(text) {
        const el = root && $('#dawStatus', root);
        if (!el) return;
        if (text) { el.textContent = text; return; }
        if (!P) { el.textContent = 'Start a project with + New project, or press + Track. Takes are recorded dry, straight from the input.'; return; }
        let bytes = 0;
        for (const b of buffers.values()) bytes += b.length * b.numberOfChannels * 4;
        const mb = Math.round(bytes / 1048576);
        el.textContent = `${P.tracks.length} track${P.tracks.length === 1 ? '' : 's'} · ${P.clips.length} take${P.clips.length === 1 ? '' : 's'} · ${fmt(projectEnd())} long · ${mb} MB of audio in memory${mb > 800 ? ' — that is a lot; consider exporting and starting a new project' : ''} · saved on this PC`;
    }

    function paintLag() {
        if (!root || !M.ctx) return;
        const manual = LT.pref('dawLagMs', null);
        const armed = P && P.tracks.find(t => t.armed);
        const auto = Math.round(lagAuto(armed ? inputFor(armed) : inputs()[0]) * 1000);
        const inp = $('#dawLag', root);
        $('#dawLagAuto', root).checked = manual == null;
        $('#dawLagAuto', root).parentNode.title = `Measured from your devices: ${auto} ms`;
        inp.disabled = manual == null;
        if (document.activeElement !== inp) inp.value = manual == null ? auto : manual;
    }

    function paintTransport() {
        if (!root) return;
        const pb = $('[data-d="play"]', root);
        pb.textContent = play && !rec ? '⏸' : '▶';
        const rb = $('[data-d="rec"]', root);
        rb.classList.toggle('on', !!rec);
        rb.textContent = rec ? '■ Stop rec' : '● Rec';
        root.classList.toggle('recording', !!rec);
        paintPlayhead();
    }

    function paintPlayhead() {
        if (!root) return;
        const t = now();
        $('#dawTime', root).textContent = `${fmt(t)}${projectEnd() ? ' / ' + fmt(projectEnd()) : ''}`;
        if (A && play && performance.now() - (paintPlayhead.lastMeter || 0) > 100) {
            paintPlayhead.lastMeter = performance.now();
            const r = A.meter.read();
            const el = $('#dawLoud', root);
            if (el) el.textContent = `Loudness ${isFinite(r.lufs) ? r.lufs.toFixed(1) : '—'} LUFS (last 3 s) · peak ${isFinite(r.peak) ? r.peak.toFixed(1) : '—'} dB`;
        }
        const ph = $('.daw-playhead', root);
        if (ph) ph.style.transform = `translateX(${HEAD_W + t * pps}px)`;
        // Recording: grow the take as it happens.
        if (rec) {
            for (const k of rec.takes) {
                const el = $(`.daw-lane[data-t="${k.track}"] .daw-live`, root);
                if (el) {
                    const st = Math.max(0, rec.from), wpx = Math.max(2, (t - st) * pps);
                    el.style.left = st * pps + 'px'; el.style.width = wpx + 'px';
                    drawLive(k, el, wpx);
                }
            }
        }
        // Keep the playhead in view while it moves.
        if (play && !dragging()) {
            const sc = $('#dawScroll', root), x = HEAD_W + t * pps;
            if (x > sc.scrollLeft + sc.clientWidth - 40 || x < sc.scrollLeft + HEAD_W) sc.scrollLeft = Math.max(0, x - HEAD_W - 60);
        }
    }

    let raf = 0;
    function loop() {
        cancelAnimationFrame(raf);
        const step = () => {
            if (!play) return;
            // Past the last take with nothing recording: stop by itself.
            if (!rec && now() > projectEnd() + 0.3) { pos = projectEnd(); stopSources(); announce(false); paintTransport(); return; }
            paintPlayhead();
            raf = requestAnimationFrame(step);
        };
        raf = requestAnimationFrame(step);
    }

    /** Rebuild the timeline. Only on real changes — never from the 10×/s state feed. */
    function render() {
        if (!root) return;
        const grid = $('#dawGrid', root);
        const tracks = P ? P.tracks : [];
        const end = Math.max(projectEnd(), now()) + 30;
        const laneW = Math.max(end * pps, ($('#dawScroll', root).clientWidth || 800) - HEAD_W);
        grid.style.width = HEAD_W + laneW + 'px';
        const ins = inputs();
        const opts = (t) => ins.map(s => `<option value="${esc(s.id)}"${inputFor(t) === s ? ' selected' : ''}>${esc(s.name)}</option>`).join('') || '<option value="">no input</option>';
        grid.innerHTML = `
<div class="daw-row daw-ruler-row"><div class="daw-th daw-corner"></div><canvas class="daw-ruler" width="${Math.min(32000, Math.ceil(laneW))}" height="22" style="width:${laneW}px"></canvas></div>
${tracks.map(t => `
<div class="daw-row" data-t="${esc(t.id)}">
  <div class="daw-th${rec && rec.takes.some(k => k.track === t.id) ? ' is-rec' : ''}" data-t="${esc(t.id)}" style="--tc:${colorOf(t)}">
    <div class="daw-trow"><input class="daw-tname" value="${esc(t.name)}" maxlength="40" aria-label="Track name"><span class="daw-recbadge">● REC</span></div>
    <div class="daw-trow">
      <button class="btn btn-sm daw-arm${t.armed ? ' on' : ''}" data-ta="arm" title="Arm: record on this track">●</button>
      <select data-ta="input" title="Records from">${opts(t)}</select>
      <button class="btn btn-sm${shaped(normTrack(t)) ? ' on' : ''}" data-ta="fx" title="EQ and effects for this track">FX</button>
    </div>
    <div class="daw-inmeter" title="Input level"${t.armed ? '' : ' hidden'}><i></i></div>
    <div class="daw-trow">
      <button class="btn btn-sm${t.mute ? ' on' : ''}" data-ta="mute" title="Mute">M</button>
      <button class="btn btn-sm${t.solo ? ' on' : ''}" data-ta="solo" title="Solo">S</button>
      <input type="range" data-ta="vol" min="0" max="1.5" step="0.01" value="${t.vol}" title="Volume" aria-label="${esc(t.name)} volume">
      <input type="range" data-ta="pan" min="-1" max="1" step="0.05" value="${t.pan}" title="Pan (double-click to centre)" aria-label="${esc(t.name)} pan" class="daw-pan">
      <button class="btn btn-sm" data-ta="del" title="Delete track">✕</button>
    </div>
  </div>
  <div class="daw-lane" data-t="${esc(t.id)}" style="width:${laneW}px;--tc:${colorOf(t)}">
    ${P.clips.filter(c => c.track === t.id).map(c => clipHtml(c)).join('')}
    ${rec && rec.takes.some(k => k.track === t.id) ? '<div class="daw-live"></div>' : ''}
  </div>
</div>`).join('')}
${P ? '' : '<p class="empty daw-empty">No project open.</p>'}
<div class="daw-playhead" aria-hidden="true"></div>`;
        drawRuler();
        $$('.daw-clip', grid).forEach(drawClip);
        paintTransport();
        paintMaster();
        setStatus();
    }

    function clipHtml(c) {
        return `<div class="daw-clip${c.id === selId ? ' sel' : ''}${c.file.startsWith('pending-') ? ' pending' : ''}" data-c="${esc(c.id)}" style="left:${c.start * pps}px;width:${Math.max(3, c.dur * pps)}px">
<canvas></canvas><span class="daw-cname">${esc(c.name || '')}</span><i class="daw-edge l" data-edge="l"></i><i class="daw-edge r" data-edge="r"></i></div>`;
    }

    function drawClip(el) {
        const c = clipOf(el.dataset.c), pk = c && peaks.get(c.file);
        const cv = $('canvas', el);
        const w = Math.max(1, Math.min(4000, Math.round(c ? c.dur * pps : 1))), h = 56;
        cv.width = w; cv.height = h;
        if (!pk) return;
        const g = cv.getContext('2d');
        g.fillStyle = getComputedStyle(el).getPropertyValue('--tc') || '#f7d154';
        const per = (c.dur * PEAKS_PER_SEC) / w;
        for (let x = 0; x < w; x++) {
            const a = Math.floor((c.offset * PEAKS_PER_SEC) + x * per), b = Math.max(a + 1, Math.floor((c.offset * PEAKS_PER_SEC) + (x + 1) * per));
            let m = 0;
            for (let i = a; i < b && i < pk.length; i++) if (pk[i] > m) m = pk[i];
            const y = Math.max(1, Math.min(1, m) * (h / 2 - 2));
            g.fillRect(x, h / 2 - y, 1, y * 2);
        }
    }

    function drawRuler() {
        const cv = $('.daw-ruler', root);
        if (!cv) return;
        const g = cv.getContext('2d'), w = cv.width;
        const scale = w / parseFloat(cv.style.width);
        g.clearRect(0, 0, w, 22);
        g.fillStyle = getComputedStyle(root).color;
        g.font = '10px system-ui, sans-serif';
        const every = pps >= 80 ? 1 : pps >= 30 ? 5 : pps >= 12 ? 10 : 30;
        for (let s = 0; s * pps * scale < w; s += every / (every === 1 ? 1 : 5)) {
            const x = s * pps * scale, major = Math.abs(s % every) < 1e-6;
            g.globalAlpha = major ? 0.9 : 0.35;
            g.fillRect(x, major ? 8 : 15, 1, major ? 14 : 7);
            if (major) g.fillText(fmt(s).replace(/\.0$/, ''), x + 3, 9);
        }
        g.globalAlpha = 1;
    }

    function laneAt(x, y) {
        const el = document.elementFromPoint(x, y);
        return el && el.closest && el.closest('.daw-lane');
    }

    function bindUI() {
        const grid = $('#dawGrid', root);
        root.addEventListener('pointerdown', () => { focusIn = true; }, true);
        document.addEventListener('pointerdown', (e) => { if (!root.contains(e.target)) focusIn = false; }, true);

        root.addEventListener('click', async (e) => {
            const b = e.target.closest('[data-d]'); if (!b) return;
            const d = b.dataset.d;
            try {
                if (d === 'collapse') {
                    const c = root.classList.toggle('collapsed');
                    LT.setPref('dawCollapsed', c); b.textContent = c ? 'Show' : 'Hide';
                    if (!c) render();
                }
                if (d === 'new') { const n = prompt('Name the new project', ''); if (n !== null) await newProject(n.trim()); }
                if (d === 'rename' && P) { const n = prompt('Rename the project', P.name); if (n && n.trim()) { P.name = n.trim().slice(0, 80); scheduleSave(true); await listProjects(P.id); } }
                if (d === 'delproj' && P) {
                    if (!confirm(`Delete “${P.name}” and every recording in it? This cannot be undone. (Exported mixes in its folder go too.)`)) return;
                    await doStop();
                    await LT.api('/api/daw/projects/' + P.id, { method: 'DELETE' });
                    P = null; buffers.clear(); peaks.clear(); LT.setPref('dawProject', '');
                    await listProjects(''); render();
                }
                if (d === 'home') { pos = 0; if (play && !rec) startPlayback(0); paintPlayhead(); }
                if (d === 'play') await doPlay();
                if (d === 'stop') await doStop();
                if (d === 'rec') await doRecord();
                if (d === 'undo') undo();
                if (d === 'split') { if (selId) splitAt(selId, now()); else LT.toast('Select a take first (click it).', 'warn'); }
                if (d === 'delclip') { if (selId) deleteClip(selId); else LT.toast('Select a take first (click it).', 'warn'); }
                if (d === 'addtrack') { if (!P) await newProject(); else addTrack(); }
                if (d === 'import') $('#dawFile', root).click();
                if (d === 'lib') libraryDialog();
                if (d === 'export') exportDialog();
                if (d === 'master') {
                    const box = $('.daw-master', root);
                    box.hidden = !box.hidden;
                    LT.setPref('dawMasterOpen', !box.hidden);
                    if (!P && !box.hidden) LT.toast('Open a project first — mastering is saved with each project.', 'warn');
                    paintMaster();
                }
                if (d === 'stems') await exportStems();
                if (d === 'folder') { if (P) reveal(); else LT.toast('Open a project first.', 'warn'); }
                if (d === 'zoomin' || d === 'zoomout') {
                    const c = now();
                    pps = Math.max(4, Math.min(400, pps * (d === 'zoomin' ? 1.5 : 1 / 1.5)));
                    LT.setPref('dawZoom', pps); render();
                    const sc = $('#dawScroll', root); sc.scrollLeft = Math.max(0, c * pps - sc.clientWidth / 2 + HEAD_W);
                }
            } catch (err) { LT.toast(err.message, 'bad'); }
        });

        const mbox = $('.daw-master', root);
        mbox.hidden = !LT.pref('dawMasterOpen', false);
        const onMaster = (e) => {
            const i = e.target, k = i.dataset.m;
            if (!k || !P) return;
            const m = P.master;
            if (k === 'preset') {
                if (i.value !== 'custom') Object.assign(m, PRESETS[i.value]);
                m.preset = i.value;
                if (i.value === 'off') m.on = false;
            } else if (k === 'on') { m.on = i.checked; if (m.on && m.preset === 'off') { Object.assign(m, PRESETS.gentle); m.preset = 'gentle'; } if (!m.on) m.preset = 'off'; }
            else if (k === 'target') m.target = i.value === '' ? null : Number(i.value);
            else { m[k] = k === 'attack' || k === 'release' ? +i.value / 1000 : +i.value; m.preset = 'custom'; if (!m.on) m.on = true; }
            applyMix(); paintMaster(); scheduleSave();
        };
        mbox.addEventListener('input', onMaster);
        mbox.addEventListener('change', onMaster);

        $('#dawProj', root).addEventListener('change', (e) => open(e.target.value).catch(err => LT.toast(err.message, 'bad')));
        $('#dawOnAir', root).addEventListener('change', (e) => { ensureAudio(); setOnAir(e.target.checked); LT.toast(e.target.checked ? 'Tracks are on air.' : 'Tracks are cue only — just you, in your monitor.', 'ok'); });
        $('#dawLagAuto', root).addEventListener('change', (e) => {
            LT.setPref('dawLagMs', e.target.checked ? null : Math.round(lagAuto(inputs()[0]) * 1000));
            paintLag();
        });
        $('#dawLag', root).addEventListener('change', (e) => { LT.setPref('dawLagMs', Math.max(0, Math.min(500, Math.round(+e.target.value || 0)))); paintLag(); });
        $('#dawFile', root).addEventListener('change', async (e) => {
            for (const f of [...e.target.files]) await importAudio(await f.arrayBuffer(), f.name);
            e.target.value = '';
        });

        // Track headers
        grid.addEventListener('change', (e) => {
            const th = e.target.closest('.daw-th[data-t]'); if (!th) return;
            const t = trackOf(th.dataset.t); if (!t) return;
            if (e.target.classList.contains('daw-tname')) { snapshot(); t.name = e.target.value.trim().slice(0, 40) || t.name; scheduleSave(); return; }
            if (e.target.dataset.ta === 'input') { const s = M.strips.get(e.target.value); t.input = e.target.value; t.inputName = s ? s.name : ''; scheduleSave(); paintLag(); }
        });
        grid.addEventListener('input', (e) => {
            const th = e.target.closest('.daw-th[data-t]'); if (!th) return;
            const t = trackOf(th.dataset.t); if (!t) return;
            const k = e.target.dataset.ta;
            if (k === 'vol' || k === 'pan') { t[k] = +e.target.value; applyMix(); scheduleSave(); }
        });
        grid.addEventListener('dblclick', (e) => {
            if (e.target.dataset.ta === 'pan') { const t = trackOf(e.target.closest('[data-t]').dataset.t); t.pan = 0; e.target.value = 0; applyMix(); scheduleSave(); }
        });
        grid.addEventListener('click', (e) => {
            const b = e.target.closest('button[data-ta]'); if (!b) return;
            const t = trackOf(b.closest('[data-t]').dataset.t); if (!t) return;
            const k = b.dataset.ta;
            if (k === 'arm') { if (rec) return; t.armed = !t.armed; b.classList.toggle('on', t.armed); const mt = $('.daw-inmeter', b.closest('.daw-th')); if (mt) mt.hidden = !t.armed; paintLag(); return; }
            if (k === 'fx') { trackFxDialog(t); return; }
            if (k === 'mute' || k === 'solo') { t[k] = !t[k]; b.classList.toggle('on', t[k]); applyMix(); scheduleSave(); return; }
            if (k === 'del') {
                if (rec) return;
                const n = P.clips.filter(c => c.track === t.id).length;
                if (n && !confirm(`Delete “${t.name}” and its ${n} take${n === 1 ? '' : 's'}? (Undo can bring it back.)`)) return;
                snapshot();
                P.tracks = P.tracks.filter(x => x !== t);
                P.clips = P.clips.filter(c => c.track !== t.id);
                changed();
            }
        });

        // Drop files onto a track
        grid.addEventListener('dragover', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); } });
        grid.addEventListener('drop', async (e) => {
            if (!e.dataTransfer || !e.dataTransfer.files.length) return;
            e.preventDefault();
            const lane = e.target.closest('.daw-lane');
            const rect = $('#dawGrid', root).getBoundingClientRect();
            const at = Math.max(0, (e.clientX - rect.left - HEAD_W) / pps);
            pos = at;
            for (const f of [...e.dataTransfer.files]) await importAudio(await f.arrayBuffer(), f.name, lane && lane.dataset.t);
        });

        // Timeline: seek, select, move, trim
        let drag = null;
        dragging = () => !!drag;
        grid.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            const clipEl = e.target.closest('.daw-clip');
            const onTimeline = e.target.closest('.daw-lane, .daw-ruler');
            if (!onTimeline) return;
            const rect = grid.getBoundingClientRect();
            const t = Math.max(0, (e.clientX - rect.left - HEAD_W) / pps);
            if (!clipEl) {
                // Empty space or the ruler: move the playhead there.
                selId = null; $$('.daw-clip.sel', grid).forEach(x => x.classList.remove('sel'));
                pos = t;
                if (play && !rec) startPlayback(pos);
                paintPlayhead();
                return;
            }
            const c = clipOf(clipEl.dataset.c); if (!c || rec) return;
            selId = c.id;
            $$('.daw-clip.sel', grid).forEach(x => x.classList.remove('sel'));
            clipEl.classList.add('sel');
            const buf = buffers.get(c.file);
            drag = { el: clipEl, c, x0: e.clientX, orig: { ...c }, mode: e.target.dataset.edge || 'move', moved: false, fileDur: buf ? buf.duration : c.offset + c.dur, lane: clipEl.parentNode };
            clipEl.setPointerCapture(e.pointerId);
            e.preventDefault();
        });
        document.addEventListener('pointermove', (e) => {
            if (!drag) return;
            const dt = (e.clientX - drag.x0) / pps;
            if (!drag.moved && Math.abs(e.clientX - drag.x0) < 3) return;
            if (!drag.moved) { drag.moved = true; snapshot(); }
            const { c, orig } = drag;
            if (drag.mode === 'move') {
                c.start = Math.max(0, orig.start + dt);
                const lane = laneAt(e.clientX, e.clientY);
                if (lane && lane !== drag.lane) { lane.appendChild(drag.el); drag.lane = lane; c.track = lane.dataset.t; }
            } else if (drag.mode === 'l') {
                const d = Math.max(-orig.offset, Math.min(orig.dur - 0.05, dt));
                const d2 = Math.max(d, -orig.start);
                c.start = orig.start + d2; c.offset = orig.offset + d2; c.dur = orig.dur - d2;
            } else {
                c.dur = Math.max(0.05, Math.min(drag.fileDur - orig.offset, orig.dur + dt));
            }
            drag.el.style.left = c.start * pps + 'px';
            drag.el.style.width = Math.max(3, c.dur * pps) + 'px';
        });
        const endDrag = () => {
            if (!drag) return;
            const d = drag; drag = null;
            if (d.moved) changed(); else { /* a click: just selected */ }
        };
        document.addEventListener('pointerup', endDrag);
        document.addEventListener('pointercancel', endDrag);

        // Keys, only while you are working in Tracks — never stealing pad keys otherwise.
        document.addEventListener('keydown', (e) => {
            if (!focusIn || root.classList.contains('collapsed')) return;
            const tag = (e.target.tagName || '').toLowerCase();
            if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable) return;
            if (document.querySelector('dialog[open]')) return;
            let used = true;
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') undo();
            else if (e.ctrlKey || e.metaKey || e.altKey) used = false;
            else if (e.key === ' ') doPlay();
            else if (e.key === 'r' || e.key === 'R') doRecord();
            else if ((e.key === 'Delete' || e.key === 'Backspace') && selId) deleteClip(selId);
            else if ((e.key === 's' || e.key === 'S') && selId) splitAt(selId, now());
            else if (e.key === 'Home') { pos = 0; if (play && !rec) startPlayback(0); paintPlayhead(); }
            else used = false;
            if (used) { e.preventDefault(); e.stopImmediatePropagation(); }
        }, true);

        // Armed tracks show their input level, so you can see the signal before you press Rec.
        const taps = new Map();          // strip id -> { node, read }
        setInterval(() => {
            if (!P || root.classList.contains('collapsed')) return;
            for (const t of P.tracks) {
                if (!t.armed) continue;
                const el = $(`.daw-th[data-t="${t.id}"] .daw-inmeter i`, root); if (!el) continue;
                const s = inputFor(t); if (!s) continue;
                let tap = taps.get(s.id);
                if (!tap || tap.node !== s.input) {
                    const an = M.ctx.createAnalyser(); an.fftSize = 1024; s.input.connect(an);
                    const buf = new Float32Array(1024);
                    tap = { node: s.input, read: () => { an.getFloatTimeDomainData(buf); let p = 0; for (const v of buf) { const a = v < 0 ? -v : v; if (a > p) p = a; } return p; } };
                    taps.set(s.id, tap);
                }
                const p = tap.read();
                el.style.width = Math.min(100, Math.sqrt(p) * 100) + '%';
                el.classList.toggle('hot', p > 0.97);
            }
        }, 90);

        // Inputs come and go (added, renamed): refresh the pickers now and then.
        let insSig = '';
        setInterval(() => {
            const sig = inputs().map(s => s.id + s.name).join('|');
            if (sig !== insSig) { insSig = sig; if (!drag && !rec) render(); }
        }, 2000);
        window.addEventListener('resize', () => { if (!drag) render(); });
    }

    // For tests and the console.
    D.state = () => ({ project: P, pos: now(), playing: !!play, recording: !!rec, lag: LT.pref('dawLagMs', null), files: [...buffers.keys()] });
    D.open = open;
    D.newProject = newProject;
    D.addTrack = addTrack;
    D.record = doRecord;
    D.stop = doStop;
    D.play = doPlay;
    D.importAudio = importAudio;
    D.render = render;
    D.measureLufs = measureLufs;
    D.exportMix = (o) => exportMix({ fmt: 'wav', master: true, download: false, library: false, pad: false, target: null, ...o });
    D.seek = (t) => { pos = Math.max(0, t); if (play && !rec) startPlayback(pos); paintPlayhead(); };
})();
