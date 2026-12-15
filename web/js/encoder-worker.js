/* =============================================================
   ENCODER — MP3 in a worker, straight to the engine.
   Receives PCM blocks from the worklet over a MessagePort,
   encodes with LAME (lamejs, LGPL, loaded as its own file), and
   writes each chunk to the engine's /audio socket. The page's
   main thread never sees the audio, so a busy UI cannot glitch
   the broadcast.
   ============================================================= */
/* global lamejs */
importScripts('/vendor/lame.min.js');

let enc = null, ws = null, url = '', rate = 44100, kbps = 128, mono = false, running = false, queued = [];

function toInt16(f) {
    const out = new Int16Array(f.length);
    for (let i = 0; i < f.length; i++) {
        const s = f[i] < -1 ? -1 : f[i] > 1 ? 1 : f[i];
        out[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
    }
    return out;
}

function connect() {
    ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => { queued.forEach(b => ws.send(b)); queued = []; postMessage({ type: 'socket', open: true }); };
    ws.onclose = () => { postMessage({ type: 'socket', open: false }); if (running) setTimeout(connect, 1000); };
    ws.onerror = () => {};
}

function ship(buf) {
    if (!buf || !buf.length) return;
    const copy = new Uint8Array(buf.length);
    copy.set(buf);
    if (ws && ws.readyState === 1) ws.send(copy.buffer);
    else if (queued.length < 50) queued.push(copy.buffer);    // a few seconds, then drop
}

onmessage = (e) => {
    const d = e.data;
    if (d.type === 'start') {
        url = d.url; rate = d.rate; kbps = d.kbps; mono = d.channels === 1;
        enc = new lamejs.Mp3Encoder(mono ? 1 : 2, rate, kbps);
        running = true;
        if (!ws || ws.readyState > 1) connect();
        d.port.onmessage = (m) => {
            if (!running || !enc) return;
            if (!mono) return ship(enc.encodeBuffer(toInt16(m.data.l), toInt16(m.data.r)));
            const l = m.data.l, r = m.data.r;
            for (let i = 0; i < l.length; i++) l[i] = (l[i] + r[i]) / 2;
            ship(enc.encodeBuffer(toInt16(l)));
        };
    } else if (d.type === 'stop') {
        running = false;
        if (enc) ship(enc.flush());
        enc = null;
        setTimeout(() => { if (!running && ws) ws.close(); }, 500);
    }
};
