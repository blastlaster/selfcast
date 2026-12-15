/* =============================================================
   SILENCE WATCH — dead air on the AutoDJ skips to the next track.

   While the AutoDJ is on air and nobody is live, this listens to
   the station's own stream (station.listenUrl). When it hears more
   than config.skips.silence.seconds of total silence, it asks the
   skip module to press the panel's "Next Track", once, then waits
   a cooldown so a quiet intro or a stuck playlist can't loop.

   It never decodes audio. Every MP3 frame states how many bits of
   sound it carries (part2_3_length in the Layer III side info);
   true digital silence carries none, while even faint hiss carries
   a couple of thousand. So the cost is reading a 128 kb/s stream
   and a few header bits per frame.

   The reader is one listener on the broadcast server while it runs;
   connected() lets the listener count leave it out. If the stream
   drops or stalls, it reconnects quietly and starts counting again
   from zero: a failure of its own never causes a skip.
   ============================================================= */

const BR1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const BR2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const SR = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };
const QUIET_BITS = 16;               // per granule and channel; digital silence is 0, hiss ~2000
export const COOLDOWN_MS = 30000;
const STALL_MS = 20000;

/** Settings with their defaults: on unless switched off, 11 s, between 5 and 60. */
export function silenceSettings(config) {
    const s = (config.skips && config.skips.silence) || {};
    return { on: s.on !== false, seconds: Math.max(5, Math.min(60, Number(s.seconds) || 11)) };
}

/**
 * Reads MP3 frames from a byte stream and reports, per frame, its length in
 * seconds and whether it is silent. Only MPEG Layer III; anything else
 * (ID3 tags, garbage between frames) is skipped byte by byte.
 */
export function frameReader(onFrame) {
    let buf = Buffer.alloc(0);
    const bits = (b, o, pos, n) => {
        let v = 0;
        for (let k = 0; k < n; k++) { const p = pos + k; v = (v << 1) | ((b[o + (p >> 3)] >> (7 - (p & 7))) & 1); }
        return v;
    };
    return function push(chunk) {
        buf = buf.length ? Buffer.concat([buf, chunk]) : Buffer.from(chunk);
        let i = 0;
        while (i + 4 <= buf.length) {
            if (buf[i] !== 0xFF || (buf[i + 1] & 0xE0) !== 0xE0) { i++; continue; }
            const ver = (buf[i + 1] >> 3) & 3, layer = (buf[i + 1] >> 1) & 3, crc = !(buf[i + 1] & 1);
            const bri = buf[i + 2] >> 4, sri = (buf[i + 2] >> 2) & 3, pad = (buf[i + 2] >> 1) & 1, mode = buf[i + 3] >> 6;
            if (ver === 1 || layer !== 1 || bri === 0 || bri === 15 || sri === 3) { i++; continue; }
            const m1 = ver === 3, rate = SR[ver][sri];
            const len = Math.floor((m1 ? 144 : 72) * (m1 ? BR1 : BR2)[bri] * 1000 / rate) + pad;
            if (i + len > buf.length) break;                     // the rest of this frame hasn't arrived
            // Trust a frame only if the next one starts where it should (or the buffer ends there).
            if (i + len + 1 < buf.length && (buf[i + len] !== 0xFF || (buf[i + len + 1] & 0xE0) !== 0xE0)) { i++; continue; }
            const nch = mode === 3 ? 1 : 2, so = i + 4 + (crc ? 2 : 0);
            let pos = m1 ? 9 + (nch === 1 ? 5 : 3) + 4 * nch : 8 + (nch === 1 ? 1 : 2);
            let loud = 0;
            for (let g = 0; g < (m1 ? 2 : 1); g++) for (let c = 0; c < nch; c++) {
                loud = Math.max(loud, bits(buf, so, pos, 12));
                pos += m1 ? 59 : 63;
            }
            onFrame((m1 ? 1152 : 576) / rate, loud <= QUIET_BITS);
            i += len;
        }
        buf = buf.subarray(i);
        if (buf.length > 65536) buf = buf.subarray(buf.length - 4096);   // never hoard garbage
    };
}

export function createSilenceWatch({ config, want, onSilence, log = () => {}, fetch: fetchFn = fetch, now = Date.now }) {
    let ctl = null;              // the open stream's AbortController
    let connectedAt = 0, lastData = 0, quiet = 0, lastSkip = 0, failures = 0, retryAt = 0, skipping = false;

    function close() {
        if (ctl) { try { ctl.abort(); } catch { /* gone */ } }
        ctl = null; connectedAt = 0; quiet = 0;
    }

    async function open() {
        const url = config.station.listenUrl;
        const c = new AbortController();
        ctl = c;
        quiet = 0;
        try {
            const r = await fetchFn(url, { signal: c.signal, headers: { 'Icy-MetaData': '0', 'User-Agent': 'SelfCast-silence-watch' } });
            if (!r.ok || !r.body) throw new Error('the stream answered ' + r.status);
            connectedAt = lastData = now();
            const push = frameReader((secs, silent) => {
                quiet = silent ? quiet + secs : 0;
                const limit = silenceSettings(config).seconds;
                if (quiet > limit && !skipping && now() - lastSkip >= COOLDOWN_MS && want()) {
                    const heard = Math.round(quiet);
                    quiet = 0; lastSkip = now(); skipping = true;
                    Promise.resolve().then(() => onSilence(heard)).catch(() => {}).finally(() => { skipping = false; });
                }
            });
            const reader = r.body.getReader();
            for (;;) {
                const { value, done } = await reader.read();
                if (done) throw new Error('the stream ended');
                lastData = now();
                failures = 0;
                push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
            }
        } catch (e) {
            if (ctl !== c) return;                               // closed on purpose
            failures++;
            retryAt = now() + Math.min(60000, 5000 * failures);
            if (failures === 3) log('skip', 'Silence watch: can’t read the stream (' + (e.message || e) + '); still trying.');
            close();
        }
    }

    /** Every couple of seconds: listen while it's wanted, stop when it isn't, unstick a stalled stream. */
    function tick() {
        const on = silenceSettings(config).on && !!config.station.listenUrl && want();
        if (!on) { if (ctl) close(); failures = 0; return; }
        if (ctl && connectedAt && now() - lastData > STALL_MS) { close(); retryAt = now() + 5000; return; }
        if (!ctl && now() >= retryAt) open();
    }

    return {
        tick,
        stop: close,
        /** True while the reader is a listener on the broadcast server. */
        connected: () => !!connectedAt,
        status: () => ({ ...silenceSettings(config), listening: !!connectedAt, quietFor: Math.round(quiet), lastSkip })
    };
}
