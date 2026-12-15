/* =============================================================
   the Hall in 3D — the same room, built in blocks.

   A way of drawing, not a different room (as 2.5D, hall-25d.js): hall.js
   runs the room exactly as in 2D and hands this the people and what's on;
   the engine, the messages and the room's 240 × 150 coordinates don't
   change. Today's pixel art is built into blocks, one block a pixel, and
   lit for real (WebGL 2): the room's own light with shadows, the club
   lamps lighting whatever they sweep over, the mirror ball's specks,
   neon, screens and lit dance tiles glowing.

   People: each sprite frame built into blocks, rounded (deeper in the
   middle of a row than at its ends), the back of the head the hair's
   colour. What's on their back, on its own: wings stay flat pictures,
   joined down the middle of the back and opening and closing about it;
   a cape built a row at a time, flaring and blowing out behind; a tail
   wagging. A UFO is a saucer. Auras and whatever else hall.js draws
   round someone (a team ring, a CRT, a star, the afk flag) stay today's
   2D art on cards that turn to the camera, behind and in front of the
   body. Anyone see-through (abducted, out, a duel going on, charred) is
   a flat card, as in 2.5D; so is everything else standing in the room
   (explosions, the UFO).

   The camera is the station's, as in 2.5D: the room's shot, its moments
   (cue) and the seat for watching the video channel (watch). The same calls as
   HallView25, so hall.js uses either the same way.

   The world: x = room x (0–240), z = room y (the back wall at 58, the
   front edge at 150), y = up, in room pixels.
   ============================================================= */
(function () {
    'use strict';
    const A = window.HallArt;
    const Z0 = 58, Z1 = A.H, WALL = 58, FH = 20, SLAB = 12, BALL = [120, 66, 80], NL = 8;
    const PW = 48, PH = 56, FX = 24, FY = 50;          // one person's picture: their feet at (FX, FY)
    const AW = 2048, AH = 1024;                          // the cards' picture

    /* ---------- maths: 4 × 4 matrices, column by column (as WebGL wants them) ---------- */
    const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
    const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
    const hexRGB = (h) => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
    function mul(a, b) { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; }
    const T = (x, y, z) => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
    const S = (x, y, z) => new Float32Array([x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1]);
    const RY = (a) => { const c = Math.cos(a), s = Math.sin(a); return new Float32Array([c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, 0, 0, 0, 1]); };
    const chain = (...m) => m.reduce((a, b) => mul(a, b));
    const I4 = T(0, 0, 0);
    const xf = (M, p) => [M[0] * p[0] + M[4] * p[1] + M[8] * p[2] + M[12], M[1] * p[0] + M[5] * p[1] + M[9] * p[2] + M[13], M[2] * p[0] + M[6] * p[1] + M[10] * p[2] + M[14]];
    function basis(c) {
        const cp = Math.cos(c.pitch), eye = [c.at[0] + Math.sin(c.yaw) * cp * c.dist, c.at[1] + Math.sin(c.pitch) * c.dist, c.at[2] + Math.cos(c.yaw) * cp * c.dist];
        const fw = norm(sub(c.at, eye)), right = norm(cross(fw, [0, 1, 0])), up = cross(right, fw);
        return { eye, fw, right, up };
    }
    function viewOf(B) { const { eye, fw, right, up } = B; return new Float32Array([right[0], up[0], -fw[0], 0, right[1], up[1], -fw[1], 0, right[2], up[2], -fw[2], 0, -dot(right, eye), -dot(up, eye), dot(fw, eye), 1]); }
    function persp(fov, aspect, n, fa) { const f = 1 / Math.tan(fov * Math.PI / 360); return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (fa + n) / (n - fa), -1, 0, 0, 2 * fa * n / (n - fa), 0]); }
    function ortho(l, r, b, t, n, f) { return new Float32Array([2 / (r - l), 0, 0, 0, 0, 2 / (t - b), 0, 0, 0, 0, -2 / (f - n), 0, -(r + l) / (r - l), -(t + b) / (t - b), -(f + n) / (f - n), 1]); }
    const viewProj = (B, aspect, fov) => mul(persp(fov, aspect, 2, 6000), viewOf(B));
    const ndc = (M, p) => { const w = M[3] * p[0] + M[7] * p[1] + M[11] * p[2] + M[15]; return w <= 0 ? null : [(M[0] * p[0] + M[4] * p[1] + M[8] * p[2] + M[12]) / w, (M[1] * p[0] + M[5] * p[1] + M[9] * p[2] + M[13]) / w, w]; };
    const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d', { willReadFrequently: true })]; };

    /* ---------- the camera's shots (as 2.5D's) ---------- */
    const ROOM_PTS = [[-4, -SLAB, Z1], [244, -SLAB, Z1], [-4, WALL, Z0 - 4], [244, WALL, Z0 - 4], [0, FH, Z1], [240, FH, Z1], [BALL[0], BALL[1] + 6, BALL[2]]];
    const ROOM_BASE = { yaw: 0, pitch: 0.5, dist: 300, fov: 40, at: [120, 14, 104] };
    function fitShot(base, pts, aspect, margin) {
        const c = { ...base, at: [...base.at] };
        for (let it = 0; it < 4; it++) {
            let lo = 20, hi = 4000, M = null;
            const fits = (d) => { c.dist = d; M = viewProj(basis(c), aspect, c.fov); return pts.every(p => { const s = ndc(M, p); return s && Math.abs(s[0]) <= margin && Math.abs(s[1]) <= margin; }); };
            for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (fits(mid)) hi = mid; else lo = mid; }
            fits(hi);
            const P = pts.map(p => ndc(M, p)), B = basis(c), tf = Math.tan(c.fov * Math.PI / 360);
            const cx = (Math.min(...P.map(s => s[0])) + Math.max(...P.map(s => s[0]))) / 2, cy = (Math.min(...P.map(s => s[1])) + Math.max(...P.map(s => s[1]))) / 2;
            c.at = add(add(c.at, B.right, cx * hi * tf * aspect * 0.8), B.up, cy * hi * tf * 0.8);
        }
        return c;
    }
    /** The whole room's shot for a window this shape (width ÷ height). */
    const roomFit = (aspect) => fitShot(ROOM_BASE, ROOM_PTS, aspect, 0.96);
    /** Far out (the station ID, or easing to and from it): names and bubbles would be specks. */
    const isFar = (camDist, roomDist, cueKind) => cueKind === 'outside' || camDist > (roomDist || 300) * 1.3;
    const phases = (secs) => { const E = Math.min(A.ENTRANCE, Math.max(1, secs)), k = E / A.ENTRANCE; return { smoke: E, desk: E - 1.5 * k, clear: 1.5 * k, sit: 0.6 * k }; };

    /* ---------- pixel art → blocks ----------
       Every pixel of a picture becomes a column of blocks going back from it. How deep: a curve across each row (as
       deep as the row is wide, so heads and bodies come out round, not flat), rounded off at the top and bottom too,
       or one depth all over (flat). The back of a head shows the hair. Faces of one colour that touch are merged into
       one, so it stays fast. */
    /** Gathers faces: quad(a, b, c, d, facing, colour [r,g,b] — or, with uv, four picture spots — glow). */
    class Geo {
        constructor() { this.v = []; }
        pt(p, n, c, g) { this.v.push(p[0], p[1], p[2], n[0], n[1], n[2], c[0], c[1], c[2] || 0, g || 0); }
        quad(a, b, c, d, n, col, g, uv) {
            const C = uv || [col, col, col, col];
            this.pt(a, n, C[0], g); this.pt(b, n, C[1], g); this.pt(c, n, C[2], g);
            this.pt(a, n, C[0], g); this.pt(c, n, C[2], g); this.pt(d, n, C[3], g);
        }
        /** A box: x0..x1, y0..y1 (up), z0..z1 (front is z1); colours per face, or uv(face) → four picture spots. */
        box(x0, x1, y0, y1, z0, z1, col, o = {}) {
            const c = (k) => o[k] || col, uv = (k) => o.uv && o.uv(k);
            this.quad([x0, y1, z1], [x1, y1, z1], [x1, y0, z1], [x0, y0, z1], [0, 0, 1], c('front'), o.g, uv('front'));
            this.quad([x1, y1, z0], [x0, y1, z0], [x0, y0, z0], [x1, y0, z0], [0, 0, -1], c('back'), o.g, uv('back'));
            this.quad([x0, y1, z0], [x0, y1, z1], [x0, y0, z1], [x0, y0, z0], [-1, 0, 0], c('side'), o.g, uv('left'));
            this.quad([x1, y1, z1], [x1, y1, z0], [x1, y0, z0], [x1, y0, z1], [1, 0, 0], c('side'), o.g, uv('right'));
            this.quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [0, 1, 0], c('top'), o.g, uv('top'));
            if (!o.noBottom) this.quad([x0, y0, z1], [x1, y0, z1], [x1, y0, z0], [x0, y0, z0], [0, -1, 0], c('bottom') || c('side'), o.g, uv('bottom'));
        }
        data() { return new Float32Array(this.v); }
    }
    /** o = { ratio + maxHT (how deep, from how wide a row is) or flat (one depth), head (rows of head whose back is
        the hair), glow (bright colourful pixels glow), zs (depth stretch) } */
    function voxelize(img, ox, oy, ax, ay, o) {
        const w = img.width, h = img.height, D = img.data, P = new Uint32Array(w * h);
        for (let i = 0; i < w * h; i++) P[i] = D[i * 4 + 3] > 128 ? (0xff000000 | (D[i * 4 + 2] << 16) | (D[i * 4 + 1] << 8) | D[i * 4]) >>> 0 : 0;
        const solid = (x, y) => x >= 0 && y >= 0 && x < w && y < h && P[y * w + x] !== 0;
        const ht = new Uint8Array(w * h), rowH = new Float32Array(w * h);
        for (let y = 0; y < h; y++) for (let x = 0; x < w;) {
            if (!solid(x, y)) { x++; continue; }
            let b = x; while (b < w && solid(b, y)) b++;
            const len = b - x, Hm = o.flat ? Math.max(1, Math.round(o.flat)) : Math.max(1, Math.min(o.maxHT, len * o.ratio / 2));
            for (let i = x; i < b; i++) {
                const u = (i + 0.5 - (x + b) / 2) / (len / 2);
                ht[y * w + i] = o.flat ? Hm : Math.max(1, Math.round(Hm * Math.sqrt(Math.max(0, 1 - u * u * 0.92))));
                rowH[y * w + i] = Hm;
            }
            x = b;
        }
        if (!o.flat) for (let x = 0; x < w; x++) for (let y = 0; y < h;) {          // rounded at the top and bottom too
            if (!solid(x, y)) { y++; continue; }
            let b = y; while (b < h && solid(x, b)) b++;
            for (let j = y; j < b; j++) {
                const i = j * w + x, R = Math.max(1, rowH[i]), dv = Math.min(j - y, b - 1 - j) + 0.5;
                if (dv < R) { const q = (R - dv) / R; ht[i] = Math.max(1, Math.min(ht[i], Math.round(R * Math.sqrt(Math.max(0, 1 - q * q))))); }
            }
            y = b;
        }
        const pal = [null], ids = new Map();
        const idOf = (c, g) => { const key = c * 2 + (g ? 1 : 0); let n = ids.get(key); if (n == null) { n = pal.length; ids.set(key, n); pal.push([(c & 255) / 255, ((c >> 8) & 255) / 255, ((c >>> 16) & 255) / 255, g]); } return n; };
        const glowOfC = (c) => { if (!o.glow) return 0; const r = c & 255, g = (c >> 8) & 255, b = (c >>> 16) & 255, m = Math.max(r, g, b), s = m - Math.min(r, g, b); return m > 153 && s / m > 0.4 ? 0.8 : 0; };
        let top = h; for (let y = 0; y < h && top === h; y++) for (let x = 0; x < w; x++) if (solid(x, y)) { top = y; break; }
        const headTo = top + (o.head || 0), colTop = new Int16Array(w).fill(-1);
        for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) if (solid(x, y)) { colTop[x] = y; break; }
        const fid = new Uint16Array(w * h), bid = new Uint16Array(w * h);
        let Dm = 1;
        for (let i = 0; i < w * h; i++) if (P[i]) {
            const x = i % w, y = (i / w) | 0, c = P[i], g = glowOfC(c);
            fid[i] = idOf(c, g);
            bid[i] = o.head && y < headTo && colTop[x] >= 0 ? idOf(P[colTop[x] * w + x], g) : fid[i];
            if (ht[i] > Dm) Dm = ht[i];
        }
        const Zn = Dm * 2, V = new Uint16Array(w * h * Zn), dims = [w, h, Zn];
        for (let i = 0; i < w * h; i++) if (ht[i]) for (let z = Dm - ht[i]; z < Dm + ht[i]; z++) V[z * w * h + i] = z >= Dm ? fid[i] : bid[i];
        const vox = (x, y, z) => V[(z * h + y) * w + x];
        const G = new Geo(), zs = o.zs || 1;
        const W_ = (p) => [ox + p[0] - ax, ay - (oy + p[1]), (p[2] - Dm) * zs];
        for (let d = 0; d < 3; d++) {                                   // greedy meshing, slice by slice
            const u = (d + 1) % 3, v = (d + 2) % 3, x = [0, 0, 0], q = [0, 0, 0], nu = dims[u], nv = dims[v];
            q[d] = 1;
            const mask = new Int32Array(nu * nv);
            for (x[d] = -1; x[d] < dims[d];) {
                let n = 0;
                for (x[v] = 0; x[v] < nv; x[v]++) for (x[u] = 0; x[u] < nu; x[u]++) {
                    const a = x[d] >= 0 ? vox(x[0], x[1], x[2]) : 0, b = x[d] < dims[d] - 1 ? vox(x[0] + q[0], x[1] + q[1], x[2] + q[2]) : 0;
                    mask[n++] = (!a) === (!b) ? 0 : a ? a : -b;
                }
                x[d]++;
                n = 0;
                for (let j = 0; j < nv; j++) for (let i = 0; i < nu;) {
                    const c = mask[n];
                    if (!c) { i++; n++; continue; }
                    let wd = 1; while (i + wd < nu && mask[n + wd] === c) wd++;
                    let hg = 1;
                    outer: for (; j + hg < nv; hg++) for (let e = 0; e < wd; e++) if (mask[n + e + hg * nu] !== c) break outer;
                    const b0 = [x[0], x[1], x[2]]; b0[u] = i; b0[v] = j;
                    const du = [0, 0, 0], dv = [0, 0, 0]; du[u] = wd; dv[v] = hg;
                    const nrm = [0, 0, 0]; nrm[d] = c > 0 ? 1 : -1; if (d === 1) nrm[1] = -nrm[1];      // (the picture's y runs down)
                    const pc = pal[Math.abs(c)], sh = d === 0 ? 0.92 : 1;
                    G.quad(W_(b0), W_(add(b0, du)), W_(add(add(b0, du), dv)), W_(add(b0, dv)), nrm, [pc[0] * sh, pc[1] * sh, pc[2] * sh], pc[3]);
                    for (let l = 0; l < hg; l++) for (let e = 0; e < wd; e++) mask[n + e + l * nu] = 0;
                    i += wd; n += wd;
                }
            }
        }
        return G.data();
    }
    function hashImg(img) { const u = new Uint32Array(img.data.buffer); let h = 2166136261; for (let i = 0; i < u.length; i++) { h ^= u[i]; h = Math.imul(h, 16777619); } return (h >>> 0).toString(36) + ':' + img.width + 'x' + img.height; }
    const blank = (img) => { const D = img.data; for (let i = 3; i < D.length; i += 4) if (D[i] > 128) return false; return true; };

    /* ---------- people: their parts, how they move ---------- */
    const WINGS = { 1: { sc: 1.5, f: 4, sweep: 0.4 }, 2: { sc: 1.4, f: 9, sweep: 0.3 }, 3: { sc: 1.35, f: 3, sweep: 0.45 }, 5: { sc: 1.5, f: 5, sweep: 0.35 } };
    const SOLID_AURA = { shadow: 1, petals: 1, hearts: 1, butterflies: 1 };      // these cover what's behind; the rest are light
    const AURA_LIGHT = { fire: '#ff7a00', brimstone: '#ff5a1a', hellfire: '#ff2a00', storm: '#9cc8ff', heaven: '#fff3b0', twinkle: '#fff0a0', hearts: '#ff6aa8', petals: '#ffb7d5', butterflies: '#a8e0ff', ultra: '#bfe8ff' };
    function hsl2rgb(h) { const f = (n) => { const k = (n + h * 12) % 12; return 0.5 - 0.5 * Math.max(-1, Math.min(k - 3, 9 - k, 1)); }; return [f(0), f(8), f(4)]; }
    /** The colour an aura throws on the floor round you (none for the shadow). */
    function auraLight(kind, col, t) {
        if (kind === 'shadow') return null;
        if (kind === 'rainbow' || col === 'rainbow') return hsl2rgb((t * 120 % 360) / 360);
        const C = (A.AURA_COLORS || {})[col] || AURA_LIGHT[kind] || (A.AURA_COLORS || {}).yellow || '#ffd34a';
        return /^#[0-9a-f]{6}$/i.test(C) ? hexRGB(C) : [1, 0.85, 0.3];
    }

    /** A new 3D view, or null without WebGL 2 (hall.js then uses 2.5D). */
    function create() {
        const el = document.createElement('canvas');
        el.className = 'hall-3d';
        let gl = null;
        try { gl = el.getContext('webgl2', { antialias: true, alpha: false }); } catch { gl = null; }
        if (!gl) return null;
        try { return build(el, gl); } catch (err) { console.warn('3D:', err); return null; }
    }

    function build(el, gl) {
        /* ---------- the shaders ---------- */
        function program(vs, fs) {
            const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
            const p = gl.createProgram();
            gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
            gl.bindAttribLocation(p, 0, 'aP'); gl.bindAttribLocation(p, 1, 'aN'); gl.bindAttribLocation(p, 2, 'aC'); gl.bindAttribLocation(p, 3, 'aG');
            gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
            const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
            for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i), k = a.name.replace(/\[0\]$/, ''); u[k] = gl.getUniformLocation(p, a.name); }
            return { p, u };
        }
        // Everything solid: vertex colours (blocks, bodies) or a picture (walls, floor, hull); lit by the room's light
        // (with shadows), the club lamps, the mirror ball's specks; bright pixels of a picture glow (neon, the screen).
        const MAIN = program(`#version 300 es
in vec3 aP; in vec3 aN; in vec3 aC; in float aG;
uniform mat4 uVP, uM, uL;
out vec3 vW, vN, vC; out float vG; out vec4 vL;
void main(){ vec4 w = uM * vec4(aP, 1.); vW = w.xyz; vN = mat3(uM) * aN; vC = aC; vG = aG; vL = uL * w; gl_Position = uVP * w; }`,
        `#version 300 es
precision highp float; precision highp sampler2DShadow;
in vec3 vW, vN, vC; in float vG; in vec4 vL;
uniform sampler2D uTex; uniform sampler2DShadow uSh;
uniform int uMode; uniform vec4 uTint; uniform float uTexGlow, uShadowOn, uDisco, uTime, uSpec;
uniform vec3 uKeyDir, uKeyCol, uAmb, uBall, uEye;
uniform vec3 Lp[${NL}]; uniform vec4 Ld[${NL}]; uniform vec3 Lc[${NL}];
out vec4 o;
float shade(){
  vec3 p = vL.xyz / vL.w * .5 + .5;
  if (p.x < 0. || p.x > 1. || p.y < 0. || p.y > 1. || p.z > 1.) return 1.;
  vec2 tx = 1. / vec2(textureSize(uSh, 0)); float s = 0.;
  for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) s += texture(uSh, vec3(p.xy + vec2(i, j) * tx * 1.2, p.z - .0012));
  return s / 9.;
}
float glowOf(vec3 c){ float m = max(c.r, max(c.g, c.b)), s = m - min(c.r, min(c.g, c.b)); return smoothstep(.55, .85, m) * smoothstep(.3, .55, s / max(m, .001)); }
float h1(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main(){
  vec4 base = uMode == 1 ? texture(uTex, vC.xy) : vec4(vC, 1.);
  if (base.a < .5) discard;
  base *= uTint;
  vec3 n = normalize(vN);
  float g = vG; if (uMode == 1) g = max(g, glowOf(base.rgb) * uTexGlow);
  float sh = uShadowOn > .5 ? shade() : 1.;
  vec3 L = uAmb * (.75 + .25 * n.y) + uKeyCol * max(dot(n, -uKeyDir), 0.) * sh;
  float inside = step(-.5, vW.x) * step(vW.x, 240.5) * step(53.5, vW.z) * step(-.5, vW.y) * step(vW.z, 156.);
  if (inside > .5) {
    for (int i = 0; i < ${NL}; i++) {
      vec3 r = normalize(vW - Lp[i] + vec3(0., .0001, 0.)); float k = dot(r, Ld[i].xyz);
      float cone = smoothstep(Ld[i].w, mix(Ld[i].w, 1., .3), k);
      L += Lc[i] * cone * (max(dot(n, -r), 0.) * .85 + .15);
    }
    if (uDisco > 0.) {
      vec3 r = normalize(vW - uBall);
      vec2 q = vec2((atan(r.z, r.x) + uTime * .45) / 6.2831853 * 40., asin(clamp(r.y, -1., 1.)) / 6.2831853 * 40.);
      vec2 id = floor(q), f = fract(q) - .5; float h = h1(id);
      float s = step(max(abs(f.x), abs(f.y)), .14) * step(.5, h) * max(dot(n, -r), 0.);
      L += s * uDisco * mix(vec3(1.), vec3(.6 + .4 * sin(h * 20.), .6 + .4 * sin(h * 31.), 1.), .6);
    }
  }
  vec3 col = base.rgb * L + base.rgb * g * 1.25;
  if (uSpec > 0.) {
    vec3 v = normalize(uEye - vW), rf = reflect(-v, n); float h = h1(floor(n.xy * 9.) + floor(uTime * 3.));
    col += vec3(.9, .9, 1.) * pow(max(dot(rf, normalize(vec3(.3, 1., .6))), 0.), 6.) * .6 + step(.93, h) * uSpec;
  }
  o = vec4(col, 1.);
}`);
        const DEPTH = program(`#version 300 es
in vec3 aP; uniform mat4 uL, uM; void main(){ gl_Position = uL * uM * vec4(aP, 1.); }`,
        `#version 300 es
precision mediump float; out vec4 o; void main(){ o = vec4(1.); }`);
        // Light you can see through: the lamps' beams, the speakers' sound waves, an aura's pool on the floor.
        const GLOW = program(`#version 300 es
in vec3 aP; in vec3 aC; in float aG; uniform mat4 uVP; out vec3 vC; out float vA;
void main(){ vC = aC; vA = aG; gl_Position = uVP * vec4(aP, 1.); }`,
        `#version 300 es
precision mediump float; in vec3 vC; in float vA; out vec4 o; void main(){ o = vec4(vC * vA, 1.); }`);
        const SKY = program(`#version 300 es
in vec3 aP; out vec2 q; void main(){ q = aP.xy; gl_Position = vec4(aP.xy, .999, 1.); }`,
        `#version 300 es
precision highp float;
uniform vec3 R, Up, Fw; uniform vec2 tf; uniform sampler2D neb; uniform float px, time; in vec2 q; out vec4 o;
float h2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec3 layer(vec2 uv, float face, float n, float sz, float dens){
  vec2 g = uv * n, id = floor(g) + face * 97., f = fract(g); float r = h2(id); if (r > dens) return vec3(0.);
  vec2 off = vec2(h2(id + 3.1), h2(id + 7.7)) * .6 + .2, dd = abs(f - off) / n;
  float s = px * sz * (.7 + 1.6 * h2(id + 1.3)), m = step(max(dd.x, dd.y), s);
  float tw = .65 + .35 * sin(time * (1. + 3. * h2(id + 5.)) + r * 40.);
  return mix(vec3(.7, .8, 1.), vec3(1., .85, .7), h2(id + 9.)) * m * tw * (.45 + .55 * h2(id + 2.));
}
void main(){
  vec3 d = normalize(Fw + R * q.x * tf.x + Up * q.y * tf.y), a = abs(d); vec2 uv; float face;
  if (a.x >= a.y && a.x >= a.z) { uv = d.yz / a.x; face = d.x > 0. ? 0. : 1.; } else if (a.y >= a.z) { uv = d.xz / a.y; face = d.y > 0. ? 2. : 3.; } else { uv = d.xy / a.z; face = d.z > 0. ? 4. : 5.; }
  uv = uv * .5 + .5;
  vec3 c = texture(neb, vec2(atan(d.x, -d.z) / 6.2831853 + .5, acos(clamp(d.y, -1., 1.)) / 3.1415927)).rgb;
  c += layer(uv, face, 34., .75, .4) + layer(uv, face, 90., .5, .3) * .8;
  o = vec4(c, 1.);
}`);
        const GAL = program(`#version 300 es
in vec3 aP; in vec3 aC; uniform mat4 uVP; out vec2 v; void main(){ v = aC.xy; gl_Position = uVP * vec4(aP, 1.); }`,
        `#version 300 es
precision mediump float; uniform sampler2D uTex; in vec2 v; out vec4 o; void main(){ vec4 c = texture(uTex, v); o = vec4(c.rgb * c.a, 1.); }`);
        // Cards: today's 2D art turned to the camera (or flat in the room: wings, shadows). aC.z darkens a card a little.
        const SPRITE = program(`#version 300 es
in vec3 aP; in vec3 aC; uniform mat4 uVP; out vec3 v; void main(){ v = aC; gl_Position = uVP * vec4(aP, 1.); }`,
        `#version 300 es
precision mediump float; uniform sampler2D uTex; in vec3 v; out vec4 o; void main(){ vec4 c = texture(uTex, v.xy); if (c.a < .02) discard; o = vec4(c.rgb * c.a * (1. - v.z), c.a); }`);

        /* ---------- pictures: today's art drawn each frame, and what's made once ---------- */
        const [roomC, roomG] = canvas(256, 256), [midC, midG] = canvas(256, 64), [sideC, sideG] = canvas(128, 64), [scrC, scrG] = canvas(256, 64);
        const [personC, personG] = canvas(PW, PH), [atlasC, atlasG] = canvas(AW, AH);
        let seed = 7; const srnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };   // the same sky every time
        const [hullC, hullG] = canvas(128, 64);                       // the station's outside: panels, rivets, portholes
        hullG.fillStyle = '#1a1726'; hullG.fillRect(0, 0, 128, 64);
        for (let y = 0; y < 64; y += 16) for (let x = 0; x < 128; x += 32) {
            hullG.fillStyle = '#0e0c16'; hullG.fillRect(x, y, 32, 1); hullG.fillRect(x, y, 1, 16);
            hullG.fillStyle = '#272238'; hullG.fillRect(x + 1, y + 1, 31, 1);
            hullG.fillStyle = '#3a3452'; hullG.fillRect(x + 2, y + 3, 1, 1); hullG.fillRect(x + 29, y + 3, 1, 1); hullG.fillRect(x + 2, y + 13, 1, 1); hullG.fillRect(x + 29, y + 13, 1, 1);
            if (srnd() < 0.35) { hullG.fillStyle = '#0a0910'; hullG.fillRect(x + 12, y + 6, 8, 4); hullG.fillStyle = srnd() < 0.5 ? '#ffd78a' : '#7fe8ff'; hullG.fillRect(x + 13, y + 7, 6, 2); }
        }
        const [nebC, nebG] = canvas(1024, 512);                       // a soft nebula band all the way round
        (() => {
            nebG.fillStyle = '#030208'; nebG.fillRect(0, 0, 1024, 512);
            const band = (x) => 250 + Math.sin(x / 1024 * Math.PI * 2 + 0.6) * 110;
            const blob = (x, y, r, col, a) => { for (const ox of [-1024, 0, 1024]) { const g = nebG.createRadialGradient(x + ox, y, 0, x + ox, y, r); g.addColorStop(0, 'rgba(' + col + ',' + a + ')'); g.addColorStop(1, 'rgba(' + col + ',0)'); nebG.fillStyle = g; nebG.fillRect(x + ox - r, y - r, r * 2, r * 2); } };
            const gauss = () => (srnd() + srnd() + srnd() - 1.5);
            nebG.globalCompositeOperation = 'lighter';
            const COLS = ['120,40,170', '190,40,120', '30,110,170', '70,50,200', '40,140,150', '210,90,60'];
            for (let i = 0; i < 240; i++) { const x = srnd() * 1024; blob(x, band(x) + gauss() * 90, 25 + srnd() * 120, COLS[Math.floor(srnd() * (i % 9 ? 5 : 6))], (0.03 + srnd() * 0.07).toFixed(3)); }
            for (let i = 0; i < 5000; i++) { const x = srnd() * 1024, y = band(x) + gauss() * 70; nebG.fillStyle = 'rgba(220,210,255,' + (0.05 + srnd() * 0.12).toFixed(3) + ')'; nebG.fillRect(x, y, 1, 1); }
            nebG.globalCompositeOperation = 'source-over';
            for (let i = 0; i < 60; i++) { const x = srnd() * 1024; blob(x, band(x) + gauss() * 25, 10 + srnd() * 30, '2,1,6', 0.35); }
        })();
        const [galC, galG] = canvas(256, 256);                        // four galaxies, 128 × 128 each
        (() => {
            const spiral = (cx, cy, hue, arms, tilt, rot) => {
                galG.save(); galG.translate(cx, cy); galG.rotate(rot); galG.scale(1, tilt);
                const g = galG.createRadialGradient(0, 0, 0, 0, 0, 22); g.addColorStop(0, 'rgba(255,245,230,0.95)'); g.addColorStop(0.35, 'rgba(' + hue + ',0.5)'); g.addColorStop(1, 'rgba(' + hue + ',0)');
                galG.fillStyle = g; galG.fillRect(-22, -22, 44, 44);
                for (let a = 0; a < arms; a++) for (let k = 0; k < 900; k++) {
                    const th = k / 900 * Math.PI * 3.4, r = 4 + th * 5 + (srnd() - 0.5) * 6, an = th + a * Math.PI * 2 / arms + (srnd() - 0.5) * 0.35;
                    galG.fillStyle = 'rgba(' + (srnd() < 0.3 ? '255,255,255' : hue) + ',' + (0.55 * (1 - r / 60)).toFixed(3) + ')';
                    galG.fillRect(Math.cos(an) * r, Math.sin(an) * r, 1.3, 1.3);
                }
                galG.restore();
            };
            spiral(64, 64, '150,170,255', 2, 0.42, 0.5); spiral(192, 64, '255,140,200', 3, 0.75, -0.3); spiral(64, 192, '140,255,220', 2, 0.3, 1.1);
            galG.save(); galG.translate(192, 192); galG.scale(1, 0.6);
            const g = galG.createRadialGradient(0, 0, 0, 0, 0, 40); g.addColorStop(0, 'rgba(255,230,190,0.9)'); g.addColorStop(0.3, 'rgba(255,190,140,0.35)'); g.addColorStop(1, 'rgba(255,180,120,0)');
            galG.fillStyle = g; galG.fillRect(-40, -40, 80, 80); galG.restore();
        })();
        const GALAXIES = [{ d: [-0.55, 0.3, -1], s: 0.22, c: 0 }, { d: [0.8, 0.12, -1], s: 0.1, c: 3 }, { d: [1, 0.35, 0.25], s: 0.18, c: 1 }, { d: [-1, -0.15, 0.35], s: 0.16, c: 2 }, { d: [0.15, -0.6, -0.8], s: 0.12, c: 1 }];

        const textures = [];
        function texture(c, o = {}) {
            const tx = gl.createTexture(), mip = !!o.mip, L = o.linear;
            gl.bindTexture(gl.TEXTURE_2D, tx);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, L ? gl.LINEAR : gl.NEAREST);
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : L ? gl.LINEAR : gl.NEAREST);
            const wrap = o.repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
            const t = { tx, c, up() { gl.bindTexture(gl.TEXTURE_2D, tx); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c); if (mip) gl.generateMipmap(gl.TEXTURE_2D); } };
            t.up(); textures.push(tx); return t;
        }
        const TX = { room: texture(roomC), side: texture(sideC), hull: texture(hullC, { repeat: true, mip: true }), neb: texture(nebC, { linear: true, repeat: true }), gal: texture(galC, { linear: true }), atlas: texture(atlasC) };

        /* Meshes: 10 numbers a corner — where (3), facing (3), colour or picture spot (3), glow (1). */
        const STRIDE = 10, meshes = new Set();
        function mesh(data, dynamic) {
            const vao = gl.createVertexArray(), buf = gl.createBuffer();
            gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
            gl.bufferData(gl.ARRAY_BUFFER, data, dynamic ? gl.STREAM_DRAW : gl.STATIC_DRAW);
            [[0, 3, 0], [1, 3, 3], [2, 3, 6], [3, 1, 9]].forEach(([i, n, o]) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, STRIDE * 4, o * 4); });
            gl.bindVertexArray(null);
            const m = { vao, buf, n: data.length / STRIDE, set(d) { gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, d, gl.STREAM_DRAW); this.n = d.length / STRIDE; }, free() { meshes.delete(m); gl.deleteBuffer(buf); gl.deleteVertexArray(vao); } };
            meshes.add(m);
            return m;
        }
        /* The same picture is built once and kept: walking, dancing and every emote are a handful of frames each. */
        const built = new Map();
        function blocks(img, ox, oy, ax, ay, o) {
            const key = hashImg(img) + '|' + o.id;
            let m = built.get(key);
            if (m) { built.delete(key); built.set(key, m); return m; }
            m = mesh(voxelize(img, ox, oy, ax, ay, o));
            built.set(key, m);
            if (built.size > 900) { const [k0, m0] = built.entries().next().value; m0.free(); built.delete(k0); }
            return m;
        }

        /* ---------- the station: built once ---------- */
        const uvR = (pts) => pts.map(([u, v]) => [u / 256, v / 256, 0]);          // spots on the room's picture
        const uvS = (pts) => pts.map(([u, v]) => [u / 128, v / 64, 0]);
        const uvH = (pts) => pts.map(([u, v]) => [u / 64, v / 64, 0]);            // the hull's panels repeat, a 64-pixel tile
        const statics = (() => {
            const room = new Geo(), side = new Geo(), hull = new Geo(), plain = new Geo();
            room.quad([0, WALL, Z0], [A.W, WALL, Z0], [A.W, 0, Z0], [0, 0, Z0], [0, 0, 1], null, 0, uvR([[0, 0], [240, 0], [240, 58], [0, 58]]));
            room.quad([0, 0, Z0], [A.W, 0, Z0], [A.W, 0, Z1], [0, 0, Z1], [0, 1, 0], null, 0, uvR([[0, 58], [240, 58], [240, 150], [0, 150]]));
            room.box(30, 210, 0, 9, Z0, Z0 + 6, null, { uv: (k) => k === 'front' ? uvR([[30, 49], [210, 49], [210, 58], [30, 58]]) : uvR([[40, 50], [41, 50], [41, 51], [40, 51]]), noBottom: true });
            // The dance floor: real tiles, their tops today's floor (so what's drawn on it shows: the court, crop circles),
            // lit ones glowing.
            for (let ty = 0; ty < 6; ty++) for (let tx = 0; tx < 8; tx++) {
                const x = 56 + tx * 16, y = 70 + ty * 8, mid = uvR([[x + 7, y + 3], [x + 7.5, y + 3], [x + 7.5, y + 3.5], [x + 7, y + 3.5]]);
                room.box(x, x + 15, 0, 0.8, y, y + 7, null, { uv: (k) => k === 'top' ? uvR([[x, y], [x + 15, y], [x + 15, y + 7], [x, y + 7]]) : mid, noBottom: true });
            }
            side.quad([0, WALL, Z0], [0, FH, Z1], [0, 0, Z1], [0, 0, Z0], [1, 0, 0], null, 0, uvS([[0, 0], [92, WALL - FH], [92, 58], [0, 58]]));
            side.quad([A.W, FH, Z1], [A.W, WALL, Z0], [A.W, 0, Z0], [A.W, 0, Z1], [-1, 0, 0], null, 0, uvS([[92, WALL - FH], [0, 0], [0, 58], [92, 58]]));
            const X0 = -4, X1 = 244, ZB = Z0 - 4, Y0 = -SLAB, C = hexRGB;
            hull.quad([X0, WALL, ZB], [X0, FH, Z1], [X0, Y0, Z1], [X0, Y0, ZB], [-1, 0, 0], null, 0, uvH([[ZB, -WALL], [Z1, -FH], [Z1, -Y0], [ZB, -Y0]]));
            hull.quad([X1, FH, Z1], [X1, WALL, ZB], [X1, Y0, ZB], [X1, Y0, Z1], [1, 0, 0], null, 0, uvH([[Z1, -FH], [ZB, -WALL], [ZB, -Y0], [Z1, -Y0]]));
            hull.quad([X1, WALL, ZB], [X0, WALL, ZB], [X0, Y0, ZB], [X1, Y0, ZB], [0, 0, -1], null, 0, uvH([[X1, -WALL], [X0, -WALL], [X0, -Y0], [X1, -Y0]]));
            hull.quad([X0, 0, Z1], [X1, 0, Z1], [X1, Y0, Z1], [X0, Y0, Z1], [0, 0, 1], null, 0, uvH([[X0, 0], [X1, 0], [X1, -Y0], [X0, -Y0]]));
            hull.quad([X0, Y0, Z1], [X1, Y0, Z1], [X1, Y0, ZB], [X0, Y0, ZB], [0, -1, 0], null, 0, uvH([[X0, Z1], [X1, Z1], [X1, ZB], [X0, ZB]]));
            for (const [xa, xb] of [[X0, 0], [A.W, X1]]) {
                const n = norm([0, Z1 - ZB, WALL - FH]);
                plain.quad([xa, WALL, ZB], [xb, WALL, ZB], [xb, FH, Z1], [xa, FH, Z1], n, C('#2c2740'));
                plain.quad([xa, FH, Z1], [xb, FH, Z1], [xb, Y0, Z1], [xa, Y0, Z1], [0, 0, 1], C('#221e32'));
                plain.quad([xa, 0, Z0], [xb, 0, Z0], [xb, 0, Z1], [xa, 0, Z1], [0, 1, 0], C('#221e32'));
            }
            plain.quad([X0, WALL, ZB], [X1, WALL, ZB], [X1, WALL, Z0], [X0, WALL, Z0], [0, 1, 0], C('#2c2740'));
            plain.box(-3, -1.5, WALL, WALL + 42, ZB + 0.5, ZB + 2, C('#4a4560'), { top: C('#5a5470') });          // the aerial
            return { room: mesh(room.data()), side: mesh(side.data()), hull: mesh(hull.data()), plain: mesh(plain.data()) };
        })();
        const dyn = { solid: mesh(new Float32Array(0), true), glow: mesh(new Float32Array(0), true), gal: mesh(new Float32Array(0), true), cards: mesh(new Float32Array(0), true) };
        const FACETS = (() => {                                        // the mirror ball's facets
            const G = new Geo(), seg = 14, rings = 9, P = (i, j) => { const th = j / rings * Math.PI, ph = i / seg * Math.PI * 2; return [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)]; };
            for (let j = 0; j < rings; j++) for (let i = 0; i < seg; i++) { const a = P(i, j), b = P(i + 1, j), c = P(i + 1, j + 1), d = P(i, j + 1); G.quad(a, b, c, d, norm(add(add(a, b), add(c, d))), [1, 1, 1]); }
            return mesh(G.data());
        })();
        const skyVao = (() => { const vao = gl.createVertexArray(), b = gl.createBuffer(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0); gl.bindVertexArray(null); return { vao, b }; })();
        // The shadows: the room's light looking down on everything solid.
        const SHADOW = 2048, shTex = gl.createTexture(), shFb = gl.createFramebuffer();
        gl.bindTexture(gl.TEXTURE_2D, shTex);
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADOW, SHADOW);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindFramebuffer(gl.FRAMEBUFFER, shFb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shTex, 0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        const KEY = norm([0.25, -1, -0.55]);                          // from above and in front: shadows fall back toward the stage
        const LVP = (() => { const c = [120, 10, 104], eye = add(c, KEY, -260), fw = KEY, right = norm(cross(fw, [0, 1, 0])), up = cross(right, fw); return mul(ortho(-150, 150, -110, 110, 10, 520), viewOf({ eye, fw, right, up })); })();

        /* ---------- the camera: the room's own shot, its moments, and a seat to watch the video channel from ---------- */
        const cam = { yaw: 0, pitch: 0.5, dist: 300, fov: 40, at: [120, 14, 104] };
        let roomShot = null, roomAspect = 0, aimed = false, cue = null, W = 1, H = 1, VP = null, B = null;
        const CUES = {
            stage: { len: 3.5, shot: () => ({ yaw: 0, pitch: 0.32, dist: roomShot.dist * 0.62, fov: 40, at: [120, 22, 74] }) },
            outside: { len: 6, shot: (s) => ({ yaw: 0.55 + s * 0.05, pitch: 0.3, dist: 560, fov: 40, at: [120, 16, 104] }) },
            dodge: { len: 5, shot: (s) => ({ yaw: 0.7 * Math.sin(s / 5 * Math.PI * 2), pitch: 0.42, dist: roomShot.dist * 1.08, fov: roomShot.fov, at: [120, 14, 100] }) }
        };
        let watchV = null, watchShot = null, watchKey = '', midFront = Z0 + 8.5;
        const TVR = { x0: 84, x1: 156, top: 58 - 3, bot: 58 - 37 };       // hall-art.js CENTRE_TV, on the stage
        function watchAim(aspect) {
            const v = watchV, z = midFront, key = [v.live ? 1 : 0, Math.round(v.deskX || 0), Math.round(v.seatX), aspect.toFixed(3), z].join(':');
            if (key !== watchKey) {
                const pts = [[TVR.x0, TVR.top, z], [TVR.x1, TVR.top, z], [TVR.x1, TVR.bot, z], [TVR.x0, TVR.bot, z]];
                if (v.live) { const dx = 120 + (v.deskX || 0); pts.push([dx - 26, 54, z], [dx + 26, 54, z], [dx - 26, 9, z], [dx + 26, 9, z]); }
                watchShot = fitShot({ yaw: -(v.seatX - 120) / 260, pitch: -0.08, dist: 120, fov: 46, at: [120, 38, z] }, pts, aspect, v.live ? 0.9 : 0.97);
                watchKey = key;
            }
            const s = watchShot, k = v.zoom || 1;
            return { yaw: s.yaw + (v.look || 0) * 0.4, pitch: s.pitch, dist: s.dist * k, fov: s.fov, at: s.at };
        }
        function camAim(dt, t) {
            const aspect = W / H;
            if (!roomShot || Math.abs(aspect - roomAspect) > 0.001) { roomShot = roomFit(aspect); roomAspect = aspect; }
            if (cue && cue.at == null) cue.at = t;
            if (cue && t - cue.at > CUES[cue.kind].len) cue = null;
            const s = cue ? CUES[cue.kind].shot(t - cue.at) : watchV ? watchAim(aspect) : roomShot, e = aimed ? Math.min(1, dt * (watchV ? 3.2 : 2.4)) : 1;
            aimed = true;
            let dy = s.yaw - cam.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); cam.yaw += dy * e;
            for (const k of ['pitch', 'dist', 'fov']) cam[k] += (s[k] - cam[k]) * e;
            for (let i = 0; i < 3; i++) cam.at[i] += (s.at[i] - cam.at[i]) * e;
        }

        /* ---------- the club lights: lamps on the wall tops, a follow spot from above; the mirror ball ---------- */
        const PAL = ['#ff2f6e', '#39e6ff', '#ffd34a', '#9a5cff', '#33ff99', '#ff8a2a'].map(hexRGB);
        const FIX = [[40, WALL + 2.5, Z0 + 0.5], [93, WALL + 2.5, Z0 + 0.5], [147, WALL + 2.5, Z0 + 0.5], [200, WALL + 2.5, Z0 + 0.5], [-2, 41, 104], [242, 41, 104], [120, 100, 175]];
        const walkX = (left, secs) => { const P = phases(secs), w = Math.min(1, Math.max(0, (P.desk - left) / Math.max(0.1, P.desk - P.sit))); return 34 + (120 - 34) * w; };
        function lightsAt(t, o) {
            const club = o.club, beat = t / 0.5, flash = Math.pow(1 - (beat % 1), 3), il = o.intro;
            return FIX.map((P, i) => {
                let Tg = null, col = [0, 0, 0], k = 0, half = 0.17;
                if (il != null && i < 6) { Tg = [120 + 70 * Math.sin(t * 1.3 + i * 1.1), 9, Z0 + 6]; col = il > 0 ? (i % 2 ? [1, 0.35, 0.7] : [0.55, 0.45, 1]) : [1, 1, 1]; k = il > 0 ? 0.6 : 1.1; }
                else if (i === 6 && il != null && il > 0 && il <= phases(o.introSecs).desk) { Tg = [walkX(il, o.introSecs), 28, Z0 + 3]; col = [1, 0.92, 0.75]; k = 0.5; half = 0.11; }
                else if (i === 6 && o.air.live) { Tg = [120 + (o.deskX || 0), 28, Z0 + 3]; col = [1, 0.92, 0.75]; k = 0.5; half = 0.13; }
                else if (club && i < 6) {
                    Tg = [120 + 92 * Math.sin(t * (0.33 + 0.07 * i) + i * 1.7), 0, 106 + 36 * Math.sin(t * (0.47 + 0.05 * i) + i * 2.3)];
                    col = PAL[(i * 2 + Math.floor(beat / 2 + i * 0.5)) % 6]; k = 0.75 + 0.6 * flash;
                }
                return { P, T: Tg || [P[0], 0, 104], col, k, half, beam: i < 6 && k > 0 };
            });
        }
        /* The mirror ball's arm: out (1) or pulled back into the wall top (0) while the video channel is in the middle of the stage. */
        let ballK = 1;
        const ballAt = () => { const e = ballK * ballK * (3 - 2 * ballK); return [BALL[0], BALL[1] + (1 - e) * 4, Z0 - 2 + (BALL[2] - Z0 + 2) * e]; };

        /* ---------- today's pictures ---------- */
        function paintSides(t, music) {
            sideG.clearRect(0, 0, 128, 64);
            for (let x = 0; x < 92; x++) { sideG.fillStyle = Math.floor(x / 6) % 2 ? '#211b37' : '#1d1830'; sideG.fillRect(x, 0, 1, 58); }
            sideG.fillStyle = '#120f1c'; sideG.fillRect(0, 56, 92, 2);
            sideG.fillStyle = music && Math.floor(t * 2) % 2 ? '#ff9ad2' : '#ff5ab0'; sideG.fillRect(0, 8, 92, 1);
        }
        function paintAll(t, o) {
            const a = { ...o.air, noNoise: true };                      // the speakers' waves are rings in the room, not on the wall
            roomG.clearRect(0, 0, 256, 256); A.room(roomG, t, a, o.info);
            if (o.under) o.under(roomG);                                // what lies on the floor or the wall (crop circles, the court, stage effects)
            midG.clearRect(0, 0, 256, 64);
            if (o.intro != null && !o.air.live) A.entrance(midG, t, o.intro, o.introSecs, a, o.info);
            else A.centre(midG, t, o.talking ? { ...a, talking: true } : a, o.info);
            if (o.intro != null) { const Sc = A.SCREEN; scrG.clearRect(0, 0, 256, 64); A.introOver(scrG, t, o.intro, o.introSecs, true); roomG.drawImage(scrC, Sc.x, Sc.y, Sc.w, Sc.h, Sc.x, Sc.y, Sc.w, Sc.h); }
            paintSides(t, o.air.music);
        }

        /* ---------- what moves, each frame ---------- */
        function dynamicGeo(t, o, LIGHTS) {
            const a = o.air, G = new Geo(), Gl = new Geo(), C = hexRGB;
            const neon = C(a.music && Math.floor(t * 2) % 2 ? '#ff9ad2' : '#ff5ab0');                // the neon trim on the floor's front edge
            G.quad([-4, -1.5, Z1 + 0.05], [244, -1.5, Z1 + 0.05], [244, -3, Z1 + 0.05], [-4, -3, Z1 + 0.05], [0, 0, 1], neon, 1.4);
            if (Math.floor(t * 1.2) % 2) G.box(-3, -1.5, WALL + 42, WALL + 44, Z0 - 3.5, Z0 - 2, [1, 0.2, 0.2], { g: 2 });    // the aerial's light
            const bp = ballAt();                                         // the mirror ball's arm
            if (ballK > 0.02) {
                G.box(119, 121, WALL, bp[1] + 6, Z0 - 2, Z0, C('#3a3550'), { top: C('#4a4560') });
                G.box(119, 121, bp[1] + 4.5, bp[1] + 6, Z0 - 2, bp[2], C('#3a3550'), { top: C('#4a4560') });
            }
            // The lamps: a can on each wall top, its lens the colour it's shining; the beams, faint cones down to the floor.
            LIGHTS.forEach((L, i) => {
                if (i === 6) return;
                G.box(L.P[0] - 2, L.P[0] + 2, L.P[1] - 2.5, L.P[1] + 1.5, L.P[2] - 2, L.P[2] + 2, C('#22202c'), { top: C('#33303f') });
                const ax = norm(sub(L.T, L.P)), r = norm(cross(ax, [0, 1, 0])), u = cross(r, ax), c = add(L.P, ax, 2.3);
                G.quad(add(add(c, r, -1.5), u, 1.5), add(add(c, r, 1.5), u, 1.5), add(add(c, r, 1.5), u, -1.5), add(add(c, r, -1.5), u, -1.5), ax, L.k > 0 ? L.col : [0.15, 0.14, 0.2], L.k > 0 ? 1.5 : 0);
                if (!L.beam) return;
                const len = Math.hypot(...sub(L.T, L.P)) * 1.1, rad = len * Math.tan(L.half), base = add(L.P, ax, len), N = 18;
                for (let j = 0; j < N; j++) {
                    const a0 = j / N * Math.PI * 2, a1 = (j + 1) / N * Math.PI * 2;
                    const p0 = add(add(base, r, Math.cos(a0) * rad), u, Math.sin(a0) * rad), p1 = add(add(base, r, Math.cos(a1) * rad), u, Math.sin(a1) * rad);
                    Gl.pt(L.P, ax, L.col, 0.16 * L.k); Gl.pt(p0, ax, L.col, 0.01); Gl.pt(p1, ax, L.col, 0.01);
                }
            });
            // The speakers' sound waves (and the radio's, off air): rings rolling out across the room, growing and fading.
            const emit = [[14, 12, Z0 + 6.2, [0.75, 0.12, 1], 54, 3, 4], [226, 12, Z0 + 6.2, [-0.75, 0.12, 1], 54, 3, 4]];
            if (!a.live && o.intro == null && !(o.info && o.info.tvK)) emit.push([103, 24, Z0 + 8.6, [-1, 0.1, 0.55], 34, 2, 3], [137, 24, Z0 + 8.6, [1, 0.1, 0.55], 34, 2, 3]);
            if (a.music) for (const [sx, sy, sz, dv, far, n, r0] of emit) {
                const or = [sx, sy, sz], ax = norm(dv), r = norm(cross(ax, [0, 1, 0])), u = cross(r, ax), N = 28;
                for (let i = 0; i < n; i++) {
                    const d = (t * 24 + i * far / n) % far, fade = Math.min(1, d / 4) * (1 - d / far), rad = r0 + d * 0.32, c = add(or, ax, d);
                    const col = i % 2 ? [1, 0.75, 0.27] : [1, 1, 1];
                    for (let j = 0; j < N; j++) {
                        if (j % 7 === 6) continue;
                        const a0 = j / N * Math.PI * 2, a1 = (j + 1) / N * Math.PI * 2, at = (an, rr) => add(add(c, r, Math.cos(an) * rr), u, Math.sin(an) * rr);
                        Gl.quad(at(a0, rad), at(a1, rad), at(a1, rad + 1.2), at(a0, rad + 1.2), ax, col, 0.7 * fade);
                    }
                }
            }
            return { G, Gl };
        }
        /** The blocks from today's pictures: the middle of the stage (the host's desk, the radio, the video channel), the speakers. */
        function pictureBlocks(o) {
            const a = o.air, out = [], tv = !!(o.info && o.info.tv);
            const mid = midG.getImageData(30, 0, 180, 49);
            const style = a.live || o.intro != null ? { id: 'desk', ratio: 0.55, maxHT: 4, glow: true, head: 0 } : { id: tv ? 'tv' : 'radio', flat: tv ? 2 : 4, glow: true };
            if (!blank(mid)) out.push([blocks(mid, 30, 0, 0, 58, style), T(0, 0, Z0 + 4.5)]);
            midFront = Z0 + 4.5 + (style.flat || style.maxHT);              // where the video channel's picture goes, on the TV's front
            for (const sx of [4, 216]) out.push([blocks(roomG.getImageData(sx, 24, 20, 34), sx, 24, 0, 58, { id: 'spk', flat: 3, glow: true }), T(0, 0, Z0 + 3)]);
            return out;
        }

        /* ---------- people ---------- */
        const turn = new Map();                                       // which way each person faces: { yaw, x, y, seen }
        let frameNo = 0;
        function yawOf(q, who, dt) {
            let s = turn.get(who.h);
            if (!s) turn.set(who.h, s = { yaw: (who.face || 1) * 0.35, x: q.x, y: q.y });
            const dx = q.x - s.x, dy = q.y - s.y;
            let want = null;
            if (who.walking && Math.hypot(dx, dy) > 0.01) want = Math.atan2(dx, dy);
            else if (!who.walking) want = (who.face || 1) * 0.35;       // standing: turned a little the way they face, toward the camera
            if (who.emote === 'spin') s.yaw += dt * 9;
            else if (want != null) { let d = want - s.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); s.yaw += d * Math.min(1, dt * (who.walking ? 10 : 4)); }
            s.x = q.x; s.y = q.y; s.seen = frameNo;
            return s.yaw;
        }
        /** One part of someone, drawn by hall.js into the person picture, their feet at (FX, FY). */
        function partImg(q, who, part) {
            personG.setTransform(1, 0, 0, 1, 0, 0); personG.clearRect(0, 0, PW, PH);
            personG.save(); personG.translate(FX - Math.round(q.x), FY - Math.round(q.y - (q.lift || 0)));
            try { who.body(personG, part); } catch (err) { console.warn('3D person', err); }
            personG.restore();
            return personG.getImageData(0, 0, PW, PH);
        }
        /** Someone in blocks: body, what's on their back, the UFO. Adds [mesh, matrix] to out; returns their wings (cards). */
        function personBlocks(q, who, t, dt, out) {
            const L = who.look || {}, yaw = yawOf(q, who, dt), lift = q.lift || 0;
            const root = chain(T(q.x, lift, q.y), RY(yaw));
            const body = partImg(q, who, 'body');
            if (!blank(body)) out.push([blocks(body, 0, 0, FX, FY, { id: 'p', ratio: 0.72, maxHT: 3, head: 9, glow: L.face === 5 }), root]);
            let wing = null;
            if (L.back) {
                const back = partImg(q, who, 'back'), busy = !!(who.emote || who.walking), seedX = q.x * 0.1;
                if (WINGS[L.back]) {
                    // The wings stay flat pictures, at the shoulders but joined down the middle of the back, just below
                    // the shoulder blades: the pair opens and closes about that hinge, faster and wider while busy.
                    const Wg = WINGS[L.back], beat = Math.sin(t * Wg.f * (busy ? 1.5 : 1) + seedX), amp = busy ? 0.5 : 0.28;
                    wing = { img: back, glow: L.back === 3, halves: [-1, 1].map(s => [s, chain(root, T(0, 11, -2.6), RY(s * (Wg.sweep + beat * amp)), S(Wg.sc, Wg.sc, 1), T(0, -11, 0))]) };
                } else if (L.back === 4) {
                    // The tail out the back, wagging side to side.
                    const wag = Math.sin(t * (busy ? 9 : 5)) * 0.45;
                    if (!blank(back)) out.push([blocks(back, 0, 0, FX, FY, { id: 'tail', flat: 0.5 }), chain(root, T(-3, 0, -2.6), RY(-Math.PI / 2 + wag), T(3, 0, 0))]);
                } else {
                    // The cape a row at a time: wider towards the hem, blown out behind (more when moving), rippling.
                    let r0 = PH, r1 = -1;
                    const D = back.data;
                    for (let y = 0; y < PH; y++) for (let x = 0; x < PW; x++) if (D[(y * PW + x) * 4 + 3] > 128) { r0 = Math.min(r0, y); r1 = y; break; }
                    const len = Math.max(1, r1 - r0), blow = busy ? 5 : 1.6;
                    for (let y = r0; y <= r1; y++) {
                        const row = personG.getImageData(0, y, PW, 1);           // (the back picture is still in personG)
                        if (blank(row)) continue;
                        const d = (y - r0) / len, ripple = Math.sin(t * (busy ? 9 : 3.5) - d * 4 + seedX);
                        const bk = blow * d * d * (1 + 0.25 * ripple), side = Math.sin(t * 2.2 - d * 2.5 + q.x) * 0.7 * d;
                        out.push([blocks(row, 0, 0, FX, 0, { id: 'cr', flat: 0.5, zs: 0.6 }), chain(root, T(side, FY - y, -3.4 - bk), S(1 + 0.4 * d, 1, 1))]);
                    }
                }
            }
            if (L.ride === 1) {
                const ufo = partImg(q, who, 'ride');
                if (!blank(ufo)) out.push([blocks(ufo, 0, 0, FX, FY, { id: 'ufo', ratio: 1, maxHT: 8, glow: true }), root]);
            }
            return { root, wing };
        }

        /* ---------- the cards: today's 2D art, turned to the camera ---------- */
        function paintCards(t, list, bodies, dt) {
            atlasG.setTransform(1, 0, 0, 1, 0, 0); atlasG.clearRect(0, 0, AW, AH);
            // A soft round shadow, for whatever stands on a card.
            const sg = atlasG.createRadialGradient(8, 8, 0, 8, 8, 8); sg.addColorStop(0, 'rgba(0,0,0,0.5)'); sg.addColorStop(0.8, 'rgba(0,0,0,0.35)'); sg.addColorStop(1, 'rgba(0,0,0,0)');
            atlasG.fillStyle = sg; atlasG.fillRect(0, 0, 16, 16);
            const cards = [], pools = [];
            let sx = 16, sy = 0, rowH = 16;
            const take = (w, h) => { if (sx + w > AW) { sx = 0; sy += rowH; rowH = 0; } if (sy + h > AH) return null; const s = [sx, sy]; sx += w; rowH = Math.max(rowH, h); return s; };
            const paintAt = (q, w, h, ax, ay, fn) => {
                const s = take(w, h); if (!s) return null;
                atlasG.save(); atlasG.beginPath(); atlasG.rect(s[0], s[1], w, h); atlasG.clip();
                atlasG.translate(s[0] + ax - Math.round(q.x), s[1] + ay - Math.round(q.y - (q.lift || 0)));
                try { fn(atlasG); } catch (err) { console.warn('3D card', err); }
                atlasG.restore();
                if (q.fade) { atlasG.save(); atlasG.globalCompositeOperation = 'destination-in'; atlasG.fillStyle = 'rgba(0,0,0,' + q.fade + ')'; atlasG.fillRect(s[0], s[1], w, h); atlasG.restore(); }
                return s;
            };
            const shadowAt = (x, z, r) => cards.push({ at: [x, 0, z], corners: [[x - r, 0.12, z - r * 0.45], [x + r, 0.12, z - r * 0.45], [x + r, 0.12, z + r * 0.45], [x - r, 0.12, z + r * 0.45]], uv: [[0, 0], [16, 0], [16, 16], [0, 16]], dim: 0, first: true });
            for (const q of [...list].sort((a, b) => a.y - b.y)) {
                const w = Math.ceil(q.w || 48), h = Math.ceil(q.h || 64), ax = q.ax != null ? q.ax : w / 2, ay = q.ay != null ? q.ay : h - 6, who = q.who;
                const lift = q.lift || 0, at = [q.x, lift, q.y];
                if (who && who.solid && !q.fade) {
                    const { wing } = personBlocks(q, who, t, dt, bodies);
                    if (wing) {
                        const s = take(PW, PH);
                        if (s) {
                            atlasG.putImageData(wing.img, s[0], s[1]);
                            for (const [side, M] of wing.halves) {
                                const x0 = side < 0 ? 0 : FX, x1 = side < 0 ? FX : PW, sh = -side * 1.5, P = (x, y) => xf(M, [x - FX + sh, FY - y - 2.5, 0]);
                                cards.push({ corners: [P(x0, 0), P(x1, 0), P(x1, PH), P(x0, PH)], at: xf(M, [side * 8, 12, 0]), uv: [[s[0] + x0, s[1]], [s[0] + x1, s[1]], [s[0] + x1, s[1] + PH], [s[0] + x0, s[1] + PH]], dim: wing.glow ? 0 : 0.2 });
                            }
                        }
                    }
                    // Behind them and in front: auras (light adds up, as 'lighter' does in 2D; petals, hearts, butterflies
                    // and the shadow cover what's behind), their team ring, and what's over them (a CRT, a star, the afk flag).
                    const light = who.aura && !SOLID_AURA[who.aura[0]];
                    for (const [part, push, addOn] of [['aura0', -4.5, light], ['under', -3, false], ['aura1', 4.5, light], ['over', 4, false]]) {
                        if (part.startsWith('aura') ? !who.aura : !who[part]) continue;
                        const s = paintAt(q, w, h, ax, ay, (g) => who.paint(g, part));
                        if (s) cards.push({ at, sx: s[0], sy: s[1], w, h, ax, ay, push, add: addOn });
                    }
                    if (who.aura) { const c = auraLight(who.aura[0], who.aura[1], t); if (c) pools.push([q.x, q.y, c]); }
                } else {
                    // Everything else (and anyone see-through): a flat card, as in 2.5D, with a shadow under it.
                    const s = paintAt(q, w, h, ax, ay, q.paint);
                    if (s) cards.push({ at, sx: s[0], sy: s[1], w, h, ax, ay, push: 0, dim: who ? 0.1 : 0 });
                    if (q.shadow) shadowAt(q.x, q.y, 5);
                }
            }
            TX.atlas.up();
            return { cards, pools };
        }
        function cardsMesh(cards) {
            const r = norm([B.right[0], 0, B.right[2]]), fw = norm([B.fw[0], 0, B.fw[2]]), G = new Geo();
            for (const c of cards) {
                if (c.corners) { G.quad(...c.corners, [0, 0, 1], null, 0, c.uv.map(([x, y]) => [x / AW, y / AH, c.dim || 0])); continue; }
                const o = add(c.at, fw, -c.push), l = -c.ax, rr = c.w - c.ax, up = c.ay, dn = -(c.h - c.ay), d = c.dim || 0;
                const P = (x, y) => add(add(o, r, x), [0, 1, 0], y), U = (x, y) => [x / AW, y / AH, d];
                G.quad(P(l, up), P(rr, up), P(rr, dn), P(l, dn), [0, 0, 1], null, 0, [U(c.sx, c.sy), U(c.sx + c.w, c.sy), U(c.sx + c.w, c.sy + c.h), U(c.sx, c.sy + c.h)]);
            }
            dyn.cards.set(G.data());
        }
        function drawCards(cards) {
            if (!cards.length) return;
            gl.enable(gl.BLEND); gl.depthMask(false);
            gl.useProgram(SPRITE.p); gl.uniformMatrix4fv(SPRITE.u.uVP, false, VP);
            gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, TX.atlas.tx); gl.uniform1i(SPRITE.u.uTex, 0);
            const far = (c) => dot(sub(c.at, B.eye), B.fw);
            // Shadows on the floor first; light added up; then the things that cover, far ones first.
            for (const [list, blend] of [[cards.filter(c => c.first), 'n'], [cards.filter(c => c.add), 'a'], [cards.filter(c => !c.add && !c.first).sort((a, b) => far(b) - far(a)), 'n']]) {
                if (!list.length) continue;
                gl.blendFunc(gl.ONE, blend === 'a' ? gl.ONE : gl.ONE_MINUS_SRC_ALPHA);
                cardsMesh(list); gl.bindVertexArray(dyn.cards.vao); gl.drawArrays(gl.TRIANGLES, 0, dyn.cards.n);
            }
            gl.depthMask(true); gl.disable(gl.BLEND);
        }

        /* ---------- each frame ---------- */
        let people = [], unit = 3;
        /**
         * o: { t, dt, air, info, talking, deskX, intro (seconds to live, or null), introSecs, club (lights on),
         *      cards: [{ x, y, lift, w, h, ax, ay, paint(g), shadow, fade, who }], people: [{ x, y, lift }] (to click on),
         *      under(g) (paints onto the floor and wall) }. A card's who (people): { h, look, emote, walking, face, solid,
         *      aura: [kind, colour] or null, under, over (anything to draw there), body(g, part 'body' | 'back' | 'ride'),
         *      paint(g, part 'aura0' | 'under' | 'aura1' | 'over') }.
         */
        function frame(o) {
            const t = o.t, dt = o.dt || 0;
            frameNo++;
            people = o.people || [];
            camAim(dt, t);
            const inf = o.info || {}, tvMid = inf.tv ? (o.air.live ? Math.max(0, Math.min(1, inf.tvK || 0)) : 1) : 0;
            ballK += Math.sign((tvMid > 0.05 ? 0 : 1) - ballK) * Math.min(Math.abs((tvMid > 0.05 ? 0 : 1) - ballK), dt / 0.8);
            B = basis(cam); VP = viewProj(B, W / H, cam.fov);
            const pa = ndc(VP, [120, 0, 104]), pb = ndc(VP, [121, 0, 104]);
            if (pa && pb) unit = Math.abs(pb[0] - pa[0]) * W / 2;
            const club = !!(o.club || o.intro != null), LIGHTS = lightsAt(t, { ...o, club: o.club });
            paintAll(t, o); TX.room.up(); TX.side.up();
            const { G, Gl } = dynamicGeo(t, o, LIGHTS);
            const pics = pictureBlocks(o), bodies = [];
            const { cards, pools } = paintCards(t, o.cards || [], bodies, dt);
            for (const [k, s] of turn) if (s.seen < frameNo - 120) turn.delete(k);        // (gone a while)
            for (const [x, z, c] of pools) {                                                 // an aura's light on the floor round them
                const N = 20, rad = 11, k = 0.32 + 0.06 * Math.sin(t * 3);
                for (let i = 0; i < N; i++) { const a0 = i / N * Math.PI * 2, a1 = (i + 1) / N * Math.PI * 2; Gl.pt([x, 0.9, z], [0, 1, 0], c, k); Gl.pt([x + Math.cos(a0) * rad, 0.9, z + Math.sin(a0) * rad], [0, 1, 0], c, 0); Gl.pt([x + Math.cos(a1) * rad, 0.9, z + Math.sin(a1) * rad], [0, 1, 0], c, 0); }
            }
            dyn.solid.set(G.data()); dyn.glow.set(Gl.data());
            const solids = [[statics.plain, I4], [dyn.solid, I4], ...pics];
            // 1. The shadows: everything solid, seen from the room's light.
            gl.bindFramebuffer(gl.FRAMEBUFFER, shFb); gl.viewport(0, 0, SHADOW, SHADOW);
            gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.colorMask(false, false, false, false);
            gl.useProgram(DEPTH.p); gl.uniformMatrix4fv(DEPTH.u.uL, false, LVP);
            const dd = (m, M) => { gl.uniformMatrix4fv(DEPTH.u.uM, false, M); gl.bindVertexArray(m.vao); gl.drawArrays(gl.TRIANGLES, 0, m.n); };
            for (const [m, M] of solids) dd(m, M);
            dd(statics.room, I4);
            for (const [m, M] of bodies) dd(m, M);
            gl.colorMask(true, true, true, true); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
            // 2. The sky, then the galaxies far out in it.
            gl.disable(gl.DEPTH_TEST); gl.useProgram(SKY.p);
            const tf = Math.tan(cam.fov * Math.PI / 360);
            gl.uniform3fv(SKY.u.R, B.right); gl.uniform3fv(SKY.u.Up, B.up); gl.uniform3fv(SKY.u.Fw, B.fw); gl.uniform2f(SKY.u.tf, tf * W / H, tf);
            gl.uniform1f(SKY.u.px, tf / H); gl.uniform1f(SKY.u.time, t % 1000);
            gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, TX.neb.tx); gl.uniform1i(SKY.u.neb, 0);
            gl.bindVertexArray(skyVao.vao); gl.drawArrays(gl.TRIANGLES, 0, 3);
            const Gg = new Geo();
            for (const g of GALAXIES) {
                const d = norm(g.d), c = add(B.eye, d, 3000), r = norm(cross(d, [0, 1, 0])), u = cross(r, d), s = 1500 * g.s, cx = (g.c % 2) * 0.5, cy = Math.floor(g.c / 2) * 0.5;
                Gg.quad(add(add(c, r, -s), u, s), add(add(c, r, s), u, s), add(add(c, r, s), u, -s), add(add(c, r, -s), u, -s), d, null, 0, [[cx, cy, 0], [cx + 0.5, cy, 0], [cx + 0.5, cy + 0.5, 0], [cx, cy + 0.5, 0]]);
            }
            dyn.gal.set(Gg.data());
            gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.useProgram(GAL.p); gl.uniformMatrix4fv(GAL.u.uVP, false, VP);
            gl.bindTexture(gl.TEXTURE_2D, TX.gal.tx); gl.uniform1i(GAL.u.uTex, 0); gl.bindVertexArray(dyn.gal.vao); gl.drawArrays(gl.TRIANGLES, 0, dyn.gal.n);
            gl.disable(gl.BLEND);
            // 3. The station and everyone in it.
            gl.enable(gl.DEPTH_TEST); gl.depthMask(true);
            const U = MAIN.u; gl.useProgram(MAIN.p);
            gl.uniformMatrix4fv(U.uVP, false, VP); gl.uniformMatrix4fv(U.uL, false, LVP);
            const Lp = new Float32Array(NL * 3), Ld = new Float32Array(NL * 4), Lc = new Float32Array(NL * 3);
            LIGHTS.forEach((L, i) => { const ax = norm(sub(L.T, L.P)); Lp.set(L.P, i * 3); Ld.set([...ax, Math.cos(L.half)], i * 4); Lc.set(L.col.map(c => c * L.k), i * 3); });
            for (let i = LIGHTS.length; i < NL; i++) Ld.set([0, -1, 0, 2], i * 4);
            gl.uniform3fv(U.Lp, Lp); gl.uniform4fv(U.Ld, Ld); gl.uniform3fv(U.Lc, Lc);
            gl.uniform3fv(U.uAmb, club ? [0.2, 0.18, 0.3] : [0.42, 0.4, 0.52]);
            gl.uniform3fv(U.uKeyCol, club ? [0.3, 0.27, 0.38] : [0.72, 0.68, 0.78]);
            gl.uniform3fv(U.uKeyDir, KEY); gl.uniform3fv(U.uBall, ballAt()); gl.uniform3fv(U.uEye, B.eye);
            gl.uniform1f(U.uDisco, o.club ? 0.85 * ballK : 0); gl.uniform1f(U.uTime, t % 1000); gl.uniform1f(U.uShadowOn, 1);
            gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, shTex); gl.uniform1i(U.uSh, 1); gl.activeTexture(gl.TEXTURE0); gl.uniform1i(U.uTex, 0);
            const draw = (m, M, d = {}) => {
                gl.uniformMatrix4fv(U.uM, false, M); gl.uniform1i(U.uMode, d.tex ? 1 : 0);
                gl.uniform4fv(U.uTint, d.tint ? [...d.tint, 1] : [1, 1, 1, 1]); gl.uniform1f(U.uTexGlow, d.glow || 0); gl.uniform1f(U.uSpec, d.spec || 0);
                if (d.tex) gl.bindTexture(gl.TEXTURE_2D, d.tex.tx);
                gl.bindVertexArray(m.vao); gl.drawArrays(gl.TRIANGLES, 0, m.n);
            };
            draw(statics.room, I4, { tex: TX.room, glow: 1 });
            draw(statics.side, I4, { tex: TX.side, glow: 1 });
            draw(statics.hull, I4, { tex: TX.hull, glow: 0.8 });
            for (const [m, M] of solids) draw(m, M);
            for (const [m, M] of bodies) draw(m, M);
            if (ballK > 0.02) { const sz = 4.6 * Math.min(1, 0.2 + ballK); draw(FACETS, chain(T(...ballAt()), RY(t * 0.8), S(sz, sz, sz)), { tint: [0.78, 0.8, 0.88], spec: o.club ? 1.2 : 0.3 }); }
            // 4. Light you can see through: the beams, the sound waves, the auras' pools.
            gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false);
            gl.useProgram(GLOW.p); gl.uniformMatrix4fv(GLOW.u.uVP, false, VP);
            gl.bindVertexArray(dyn.glow.vao); gl.drawArrays(gl.TRIANGLES, 0, dyn.glow.n);
            gl.depthMask(true); gl.disable(gl.BLEND); gl.bindVertexArray(null);
            // 5. The cards: auras, wings, what's round people, and whatever else stands in the room.
            drawCards(cards);
        }
        /** Where a room point is on the canvas (device pixels): (x, height above the floor, z = room y), or null behind the camera. */
        function project(p) { if (!VP) return null; const s = ndc(VP, p); return s && [(s[0] * 0.5 + 0.5) * W, (0.5 - s[1] * 0.5) * H, s[2]]; }
        return {
            el,
            /** The canvas's size in device pixels. */
            size(w, h) { W = Math.max(1, Math.round(w)); H = Math.max(1, Math.round(h)); if (el.width !== W || el.height !== H) { el.width = W; el.height = H; } },
            frame,
            /** Watching the video channel from a seat: { seatX, live, deskX, look (-1 to 1), zoom (0.55 to 1.5) }, or null to stand up. */
            watch(v) { watchV = v; },
            /** A camera moment (CUES), starting on the next frame. */
            cue(kind) { if (CUES[kind]) cue = { kind, at: null }; },
            /** Device pixels per room pixel in the middle of the floor (for text sizes, bubbles). */
            get unit() { return unit; },
            /** The camera's far out (the station ID): names and bubbles would be specks. */
            get far() { return isFar(cam.dist, roomShot && roomShot.dist, cue && cue.kind); },
            /** Where to draw what 2D draws at room (x, y) for someone standing at room y `foot` (as 2.5D). */
            at(x, y, foot) { const h = foot - y, p = h < 0 ? project([x, 0, foot - h]) : project([x, h, foot]); return p ? [p[0], p[1]] : [-9999, -9999]; },
            /** Around a room spot (x, feet at y): where it is on the canvas and how many device pixels a room pixel is there. */
            lens(x, y) { const a = project([x, 0, y]), b = project([x + 1, 0, y]); return a && b ? [a[0], a[1], Math.hypot(b[0] - a[0], b[1] - a[1])] : [-9999, -9999, 1]; },
            /** A spot on the back wall (f 0) or on the front of the TV in the middle of the stage (f 1), as 2D draws it (room x, row). */
            wallPt(x, row, f = 0) { const p = project([x, WALL - row, Z0 + 0.05 + (midFront - Z0) * f]); return p ? [p[0], p[1]] : null; },
            /** On the stage, as 2D draws it (room x, row): at the host's desk. */
            atStage(x, row) { const p = project([x, WALL - row, midFront]); return p ? [p[0], p[1]] : [-9999, -9999]; },
            /** A click at (sx, sy) on the canvas (device pixels), as the 2D room's coordinates (as 2.5D). */
            pick(sx, sy) {
                if (!B) return [-99, -99];
                let best = null;
                for (const q of people) {
                    const f = project([q.x, q.lift || 0, q.y]), hd = project([q.x, (q.lift || 0) + 20, q.y]);
                    if (!f || !hd) continue;
                    const hw = Math.abs(hd[1] - f[1]) * 5.5 / 20;
                    if (Math.abs(sx - f[0]) <= hw && sy <= f[1] + hw * 0.4 && sy >= hd[1] && (!best || q.y > best.q.y)) best = { q, k: (f[1] - sy) / Math.max(1, f[1] - hd[1]) };
                }
                if (best) return [best.q.x, best.q.y - (best.q.lift || 0) - Math.max(0, best.k) * 18];
                const nx = sx / W * 2 - 1, ny = 1 - sy / H * 2, tf = Math.tan(cam.fov * Math.PI / 360);
                const d = norm(add(add(B.fw, B.right, nx * tf * W / H), B.up, ny * tf));
                if (d[1] >= -0.001) return [-99, -99];
                const k = -B.eye[1] / d[1];
                return [B.eye[0] + d[0] * k, B.eye[2] + d[2] * k];
            },
            destroy() {
                for (const m of [...meshes]) m.free();
                built.clear();
                const x = gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext();
                el.remove();
            }
        };
    }
    window.HallView3D = { create, roomFit, isFar };
})();
