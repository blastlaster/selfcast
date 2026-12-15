/* =============================================================
   MP3 EXPORT — a finished stereo mix in, an MP3 out. A worker,
   so encoding a long mix never stalls the studio.
   ============================================================= */
/* global lamejs */
importScripts('/vendor/lame.min.js');

onmessage = (e) => {
    const { l, r, rate, kbps } = e.data;
    const enc = new lamejs.Mp3Encoder(2, rate, kbps || 192);
    const parts = [];
    const BLOCK = 1152 * 20;
    const L = new Int16Array(BLOCK), R = new Int16Array(BLOCK);
    const i16 = (v) => { v = v < -1 ? -1 : v > 1 ? 1 : v; return v < 0 ? v * 0x8000 : v * 0x7FFF; };
    for (let o = 0; o < l.length; o += BLOCK) {
        const n = Math.min(BLOCK, l.length - o);
        for (let i = 0; i < n; i++) { L[i] = i16(l[o + i]); R[i] = i16(r[o + i]); }
        const out = enc.encodeBuffer(L.subarray(0, n), R.subarray(0, n));
        if (out.length) parts.push(new Uint8Array(out));
        if ((o / BLOCK) % 20 === 0) postMessage({ progress: o / l.length });
    }
    const end = enc.flush();
    if (end.length) parts.push(new Uint8Array(end));
    postMessage({ blob: new Blob(parts, { type: 'audio/mpeg' }) });
};
