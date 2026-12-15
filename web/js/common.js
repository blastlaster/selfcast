/* =============================================================
   COMMON — tiny helpers shared by the studio and the console.
   ============================================================= */
(function () {
    'use strict';

    const LT = window.LT = window.LT || {};

    LT.$ = (s, r) => (r || document).querySelector(s);
    LT.$$ = (s, r) => Array.from((r || document).querySelectorAll(s));

    LT.esc = (s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    LT.fmtTime = (sec) => {
        sec = Math.max(0, Math.floor(sec || 0));
        const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
        const p = (n) => String(n).padStart(2, '0');
        return h ? `${h}:${p(m)}:${p(s)}` : `${m}:${p(s)}`;
    };

    LT.session = () => { try { return localStorage.getItem('lt.session') || ''; } catch { return ''; } };
    LT.setSession = (t) => { try { t ? localStorage.setItem('lt.session', t) : localStorage.removeItem('lt.session'); } catch {} };
    LT.pref = (k, d) => { try { const v = localStorage.getItem('lt.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } };
    LT.setPref = (k, v) => { try { localStorage.setItem('lt.' + k, JSON.stringify(v)); } catch {} if (LT.onPref) LT.onPref(k); };

    /** fetch JSON with the session attached; throws Error(message) on failure. */
    LT.api = async (path, opts = {}) => {
        const headers = Object.assign({}, opts.headers);
        const s = LT.session();
        if (s) headers.Authorization = 'Bearer ' + s;
        let body = opts.body;
        if (body && !(body instanceof Blob) && !(body instanceof ArrayBuffer) && typeof body !== 'string') {
            body = JSON.stringify(body);
            headers['Content-Type'] = 'application/json';
        }
        const res = await fetch(path, { method: opts.method || (body ? 'POST' : 'GET'), headers, body });
        let data = null;
        try { data = await res.json(); } catch {}
        if (!res.ok) throw new Error((data && data.error) || `Request failed (${res.status})`);
        return data;
    };

    /** A WebSocket that comes back by itself. */
    LT.socket = (url, { onMessage, onOpen, onClose }) => {
        let ws = null, closed = false, wait = 500;
        const self = {
            send(obj) { if (ws && ws.readyState === 1) { ws.send(JSON.stringify(obj)); return true; } return false; },
            close() { closed = true; if (ws) ws.close(); },
            get open() { return !!ws && ws.readyState === 1; }
        };
        function go() {
            ws = new WebSocket(url);
            ws.onopen = () => { wait = 500; onOpen && onOpen(); };
            ws.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } onMessage(m); };
            ws.onclose = () => {
                onClose && onClose();
                if (!closed) { setTimeout(go, wait); wait = Math.min(wait * 2, 8000); }
            };
        }
        go();
        return self;
    };

    LT.wsUrl = (path) => (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + path;

    /* ---------- toast ---------- */
    let toastBox;
    /** action: { label, run } adds a button (e.g. Undo) and keeps the toast up a little longer. */
    LT.toast = (msg, kind, action) => {
        if (!toastBox) {
            toastBox = document.createElement('div');
            toastBox.className = 'toasts';
            toastBox.setAttribute('role', 'status');
        }
        // A modal dialog sits in the top layer, above anything in <body>.
        // Toasts live inside whichever dialog is open so they stay visible.
        const host = document.querySelector('dialog[open]') || document.body;
        if (toastBox.parentNode !== host) host.appendChild(toastBox);
        const t = document.createElement('div');
        t.className = 'toast' + (kind ? ' toast--' + kind : '');
        t.textContent = msg;
        const life = action ? 7000 : 3600;
        if (action) {
            const b = document.createElement('button');
            b.className = 'btn btn-sm toast-act';
            b.textContent = action.label;
            b.addEventListener('click', () => { t.remove(); action.run(); });
            t.append(' ', b);
        }
        toastBox.appendChild(t);
        setTimeout(() => t.classList.add('out'), life);
        setTimeout(() => t.remove(), life + 400);
    };

    /** Confirm on the button itself: "Saved ✓" for a moment, then back. */
    LT.flash = (btn, text = 'Saved ✓', ok = true) => {
        if (!btn) return;
        if (!btn.dataset.label) btn.dataset.label = btn.textContent;
        btn.textContent = text;
        btn.classList.toggle('flash-ok', ok);
        btn.classList.toggle('flash-bad', !ok);
        clearTimeout(btn._flash);
        btn._flash = setTimeout(() => {
            btn.textContent = btn.dataset.label;
            btn.classList.remove('flash-ok', 'flash-bad');
        }, 1800);
    };

    LT.ICE = [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun.cloudflare.com:3478' }
    ];

    /** Nudge Opus toward music quality for DJ and line inputs. */
    LT.opusHiFi = (sdp) => sdp.replace(/a=fmtp:(\d+) (.*useinbandfec=1.*)/g,
        (m, pt, rest) => `a=fmtp:${pt} ${rest};stereo=1;sprop-stereo=1;maxaveragebitrate=96000`);
})();
