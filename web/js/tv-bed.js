/* =============================================================
   THE STUDIO: WAITING MUSIC WHILE A VIDEO REQUEST PLAYS ON AIR
   A request (engine/tv-requests.js) plays its video and sound in
   the Hall only: the radio and the 24/7 stream don't carry it.
   During a live show that would leave the radio with dead air (or
   just the host talking over a video nobody else hears), so while
   one plays on air — and the host's own music deck isn't — the
   studio puts a soft ambient bed on the air (made here, nothing to
   download). It fades out when the video ends, the deck starts, or the show
   does. It goes through the music bus, so it ducks under voices.
   On by default; the studio's the video channel requests panel switches it
   (kept on this computer).
   ============================================================= */
(function () {
    'use strict';
    const LT = window.LT;
    const LEVEL = 0.2, CHORD_SECS = 9;
    // A slow, soft progression (MIDI notes): Dmaj9, Bm9, Gmaj7(#11), A6/9.
    const CHORDS = [[38, 62, 66, 69, 73, 76], [35, 59, 62, 66, 69, 73], [31, 59, 62, 66, 71, 73], [33, 61, 64, 66, 69, 71]];
    const hz = (n) => 440 * Math.pow(2, (n - 69) / 12);

    const B = LT.tvBed = { on: LT.pref('tvBed', true) !== false, running: false };
    let bed = null, lastS = null;

    const mixer = () => LT.mixer && LT.mixer.ctx ? LT.mixer : null;
    /** One chord, swelling in and fading out over CHORD_SECS (the next overlaps it). */
    function chord(ctx, out, notes, at) {
        const g = ctx.createGain(), f = ctx.createBiquadFilter();
        f.type = 'lowpass'; f.frequency.value = 900; f.Q.value = 0.4;
        f.frequency.setValueAtTime(600, at); f.frequency.linearRampToValueAtTime(1400, at + CHORD_SECS * 0.5); f.frequency.linearRampToValueAtTime(700, at + CHORD_SECS + 3);
        g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(1, at + 3); g.gain.setValueAtTime(1, at + CHORD_SECS - 1); g.gain.linearRampToValueAtTime(0, at + CHORD_SECS + 3);
        g.connect(f); f.connect(out);
        const oscs = [];
        notes.forEach((n, i) => {
            for (const det of i ? [-6, 6] : [0]) {
                const o = ctx.createOscillator(), v = ctx.createGain();
                o.type = i ? 'triangle' : 'sine';
                o.frequency.value = hz(n); o.detune.value = det;
                v.gain.value = i ? 0.05 : 0.22;                       // the root carries it; the rest a shimmer
                o.connect(v); v.connect(g);
                o.start(at); o.stop(at + CHORD_SECS + 3.2);
                oscs.push(o);
            }
        });
        return oscs;
    }
    function start() {
        const M = mixer();
        if (!M || bed) return;
        const ctx = M.ctx, out = ctx.createGain(), t = ctx.currentTime;
        out.gain.setValueAtTime(0, t); out.gain.linearRampToValueAtTime(LEVEL, t + 3);
        out.connect(M.musicBus);
        bed = { out, i: 0, next: t + 0.1, timers: [] };
        const pump = () => {                                         // a chord ahead, always
            if (!bed) return;
            while (bed.next < ctx.currentTime + CHORD_SECS) { chord(ctx, out, CHORDS[bed.i++ % CHORDS.length], bed.next); bed.next += CHORD_SECS; }
        };
        pump();
        bed.timers.push(setInterval(pump, 2000));
        B.running = true;
    }
    function stop() {
        const M = mixer();
        if (!bed) return;
        const b = bed; bed = null; B.running = false;
        b.timers.forEach(x => { clearInterval(x); clearTimeout(x); });
        if (M) { const t = M.ctx.currentTime; b.out.gain.cancelScheduledValues(t); b.out.gain.setValueAtTime(b.out.gain.value, t); b.out.gain.linearRampToValueAtTime(0, t + 2.5); }
        setTimeout(() => b.out.disconnect(), 3500);
    }
    /** From each control update: on air, a request playing, the deck stopped (and switched on) → the bed. */
    B.sync = function (S) {
        lastS = S || lastS;
        const M = mixer(), s = lastS;
        const want = !!(B.on && M && s && s.live && s.live.on && s.tvReq && s.tvReq.now && !(M.deck && M.deck.playing));
        if (want && !bed) start();
        else if (!want && bed) stop();
    };
    B.set = function (on) { B.on = !!on; LT.setPref('tvBed', B.on); B.sync(); };
    // The deck starting or stopping changes it too (it doesn't come with a control update).
    setInterval(() => { if (lastS) B.sync(); }, 1000);
})();
