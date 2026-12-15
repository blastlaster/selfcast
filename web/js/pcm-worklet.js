/* =============================================================
   PCM TAP — runs on the audio thread. Collects the programme
   into blocks and hands them straight to the encoder worker
   over a MessagePort, so encoding never waits on the page.
   ============================================================= */
class PcmTap extends AudioWorkletProcessor {
    constructor() {
        super();
        this.size = 4608;             // four MP3 frames at 1152 samples
        this.l = new Float32Array(this.size);
        this.r = new Float32Array(this.size);
        this.n = 0;
        this.out = null;
        this.on = false;
        this.port.onmessage = (e) => {
            if (e.data.port) this.out = e.data.port;
            if ('on' in e.data) { this.on = e.data.on; this.n = 0; }
        };
    }

    process(inputs) {
        const input = inputs[0];
        if (!this.on || !this.out || !input || !input.length) return true;
        const L = input[0], R = input[1] || input[0];
        for (let i = 0; i < L.length; i++) {
            this.l[this.n] = L[i];
            this.r[this.n] = R[i];
            if (++this.n === this.size) {
                this.out.postMessage({ l: this.l, r: this.r }, [this.l.buffer, this.r.buffer]);
                this.l = new Float32Array(this.size);
                this.r = new Float32Array(this.size);
                this.n = 0;
            }
        }
        return true;
    }
}
registerProcessor('pcm-tap', PcmTap);
