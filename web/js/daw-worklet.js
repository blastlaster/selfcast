/* =============================================================
   TRACKS RECORDER — runs on the audio thread. Captures one input,
   dry, exactly as it arrives, and notes the audio clock time of
   the very first sample so the take can be lined up to the beat.
   ============================================================= */
class DawRec extends AudioWorkletProcessor {
    constructor() {
        super();
        this.size = 8192;
        this.on = false;
        this.stopping = false;
        this.ch = 0;
        this.bufs = null;
        this.n = 0;
        this.port.onmessage = (e) => {
            if (e.data.start) { this.on = true; this.ch = 0; this.n = 0; }
            if (e.data.stop) this.stopping = true;
        };
    }

    flush() {
        if (!this.bufs || !this.n) return;
        const out = this.bufs.map(b => b.slice(0, this.n));
        this.port.postMessage({ data: out }, out.map(b => b.buffer));
        this.n = 0;
    }

    process(inputs) {
        if (this.stopping) {
            this.flush();
            this.port.postMessage({ done: true });
            this.on = false; this.stopping = false;
            return true;
        }
        if (!this.on) return true;
        const input = inputs[0];
        const frames = input && input[0] ? input[0].length : 128;
        if (!this.ch) {
            // First block: fix the channel count and say when it began.
            this.ch = Math.max(1, Math.min(2, input ? input.length : 1));
            this.bufs = Array.from({ length: this.ch }, () => new Float32Array(this.size));
            this.port.postMessage({ t0: currentTime, ch: this.ch, rate: sampleRate });
        }
        for (let c = 0; c < this.ch; c++) {
            const src = input && (input[c] || input[0]);
            const dst = this.bufs[c];
            if (src) dst.set(src, this.n); else dst.fill(0, this.n, this.n + frames);
        }
        this.n += frames;
        if (this.n + 128 > this.size) {
            const out = this.bufs.map(b => b.slice(0, this.n));
            this.port.postMessage({ data: out }, out.map(b => b.buffer));
            this.n = 0;
        }
        return true;
    }
}
registerProcessor('daw-rec', DawRec);
