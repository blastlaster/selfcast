/* =============================================================
   VOICEMAIL — the studio's half. Cleans what listeners send.

   For each message waiting in quarantine:
     raw bytes  → isolated decoder frame (other site, sandboxed)
     samples    → trimmed, levelled, capped at the limit
                → a new MP3 from our own encoder → engine keeps it
   The engine deletes the original once the new file is in. A file
   the decoder cannot read as audio is rejected and deleted.

   Also: preview a voicemail in the host's monitor (never on air).
   ============================================================= */
(function () {
    'use strict';

    const LT = window.LT;
    const VM = LT.vm = {};
    let frame = null, frameReady = null, busy = false, again = false;
    const waiting = new Map();          // id -> { resolve, reject, timer }

    /**
     * The decoder lives at localhost:<public port>; the studio at 127.0.0.1 —
     * two sites, so the browser keeps them in separate processes. If that
     * address is blocked (an extension, a browser policy), fall back to
     * 127.0.0.1:<public port>: still a sandboxed frame with no access to the
     * studio, just possibly sharing its process.
     */
    function decoder() {
        if (frameReady) return frameReady;
        const ports = (LT.Console.state() && LT.Console.state().ports) || { public: 7701 };
        // A studio opened on the web (a server's https://…:8443) uses the station's own public
        // address instead: another origin than the studio's, so the frame still can't reach it.
        const local = /^(127\.0\.0\.1|localhost)$/.test(location.hostname);
        const hosts = local ? [`http://localhost:${ports.public}`, `http://127.0.0.1:${ports.public}`]
            : [LT.Console.publicBase()].filter((h) => /^https:/.test(h || ''));
        frameReady = (async () => {
            for (const host of hosts) {
                try { await tryFrame(host + '/vm-decoder.html'); return; } catch {}
            }
            throw Object.assign(new Error('The voicemail decoder could not start.'), { unavailable: true });
        })();
        frameReady.catch(() => { frameReady = null; });
        return frameReady;
    }

    function tryFrame(src) {
        if (frame) { frame.remove(); frame = null; }
        const f = document.createElement('iframe');
        f.hidden = true;
        f.setAttribute('sandbox', 'allow-scripts');
        f.src = src;
        return new Promise((resolve, reject) => {
            const t = setTimeout(() => { f.remove(); reject(new Error('timeout')); }, 6000);
            const onMsg = (e) => {
                if (e.source !== f.contentWindow) return;
                const d = e.data || {};
                if (d.ready) { clearTimeout(t); frame = f; resolve(); return; }
                const w = waiting.get(d.id);
                if (!w) return;
                waiting.delete(d.id);
                clearTimeout(w.timer);
                d.ok ? w.resolve(d) : w.reject(new Error(d.error || 'undecodable'));
            };
            window.addEventListener('message', onMsg);
            document.body.appendChild(f);
        });
    }

    function decode(id, buf, maxSeconds) {
        return decoder().then(() => new Promise((resolve, reject) => {
            const timer = setTimeout(() => { waiting.delete(id); reject(new Error('took too long')); }, 60000);
            waiting.set(id, { resolve, reject, timer });
            frame.contentWindow.postMessage({ id, buf, maxSeconds }, '*', [buf]);
        }));
    }

    /** Trim dead air, cap the length, bring the level up to broadcast, soften the edges. */
    function tidy(pcm, rate, maxSeconds) {
        const quiet = 0.004, pad = Math.round(rate * 0.15);
        let a = 0, b = pcm.length - 1;
        while (a < b && Math.abs(pcm[a]) < quiet) a++;
        while (b > a && Math.abs(pcm[b]) < quiet) b--;
        a = Math.max(0, a - pad);
        b = Math.min(pcm.length, b + pad, a + Math.round(maxSeconds * rate));
        const out = pcm.slice(a, b);
        let peak = 0;
        for (let i = 0; i < out.length; i++) { const v = Math.abs(out[i]); if (v > peak) peak = v; }
        const gain = peak > 0 ? Math.min(0.89 / peak, 10) : 1;        // to about -1 dB, at most +20 dB
        const fade = Math.min(Math.round(rate * 0.015), out.length >> 1);
        for (let i = 0; i < out.length; i++) {
            let g = gain;
            if (i < fade) g *= i / fade;
            else if (i > out.length - fade) g *= (out.length - i) / fade;
            out[i] *= g;
        }
        return out;
    }

    function encode(pcm, rate) {
        return new Promise((resolve, reject) => {
            const w = new Worker('/js/vm-encoder.js');
            w.onmessage = (e) => { w.terminate(); resolve(e.data.blob); };
            w.onerror = (e) => { w.terminate(); reject(new Error(e.message || 'encoder failed')); };
            w.postMessage({ pcm, rate, kbps: 96 }, [pcm.buffer]);
        });
    }

    async function cleanOne(id, maxSeconds) {
        const raw = await fetch('/api/voicemail/raw/' + id);
        if (!raw.ok) return;                          // already handled elsewhere
        const buf = await raw.arrayBuffer();
        let d;
        try { d = await decode(id, buf, maxSeconds); }
        catch (e) {
            // No decoder is not the listener's fault: keep the message safe in quarantine.
            if (e.unavailable) throw e;
            await LT.api(`/api/voicemail/${id}/reject`, { method: 'POST' });
            LT.toast('A voicemail was not real audio and has been deleted.', 'warn');
            return;
        }
        const pcm = tidy(d.pcm, d.rate, maxSeconds);
        if (pcm.length < d.rate * 0.5) {              // under half a second of anything
            await LT.api(`/api/voicemail/${id}/reject`, { method: 'POST' });
            LT.toast('A silent voicemail was discarded.', 'warn');
            return;
        }
        const seconds = pcm.length / d.rate;
        const mp3 = await encode(pcm, d.rate);
        await LT.api(`/api/voicemail/${id}/clean?seconds=${seconds.toFixed(1)}`, { method: 'POST', body: mp3 });
    }

    /** Work through everything waiting, one at a time. Safe to call often. */
    VM.process = async function () {
        if (busy) { again = true; return; }
        busy = true;
        try {
            do {
                again = false;
                const { ids, settings } = await LT.api('/api/voicemail/pending');
                for (const id of ids) {
                    try { await cleanOne(id, settings.maxSeconds); }
                    catch (e) {
                        if (e.unavailable) {
                            LT.toast('Voicemail is waiting safely, but the decoder could not start — a browser extension may be blocking localhost. Messages stay in quarantine until it can.', 'warn');
                            return;
                        }
                        console.warn('voicemail', id, e);
                    }
                }
            } while (again);
        } finally { busy = false; }
    };

    /* ---------- preview in the monitor, never on air ---------- */
    let preview = null;
    VM.preview = async function (id) {
        const M = LT.mixer;
        if (preview) { const was = preview.id; try { preview.src.stop(); } catch {} preview = null; if (was === id) return false; }
        const res = await fetch('/api/voicemail/file/' + id);
        const buf = await M.ctx.decodeAudioData(await res.arrayBuffer());
        const src = M.ctx.createBufferSource();
        src.buffer = buf;
        src.connect(M.monitorMix);
        src.onended = () => { if (preview && preview.src === src) { preview = null; LT.Console.previewEnded && LT.Console.previewEnded(); } };
        src.start();
        preview = { id, src };
        return true;
    };
})();
