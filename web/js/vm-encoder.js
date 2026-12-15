/* =============================================================
   VOICEMAIL ENCODER — plain samples in, a new MP3 out.
   Runs in a worker so a five-minute message never stalls the
   studio. The bytes it writes are the only copy that is kept.
   ============================================================= */
/* global lamejs */
importScripts('/vendor/lame.min.js');

onmessage = (e) => {
    const { pcm, rate, kbps } = e.data;
    const enc = new lamejs.Mp3Encoder(1, rate, kbps || 96);
    const parts = [];
    const BLOCK = 1152 * 10;
    const i16 = new Int16Array(BLOCK);
    for (let o = 0; o < pcm.length; o += BLOCK) {
        const n = Math.min(BLOCK, pcm.length - o);
        for (let i = 0; i < n; i++) {
            const s = Math.max(-1, Math.min(1, pcm[o + i]));
            i16[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
        }
        const out = enc.encodeBuffer(n === BLOCK ? i16 : i16.subarray(0, n));
        if (out.length) parts.push(new Uint8Array(out));
    }
    const tail = enc.flush();
    if (tail.length) parts.push(new Uint8Array(tail));
    postMessage({ blob: new Blob(parts, { type: 'audio/mpeg' }) });
};
