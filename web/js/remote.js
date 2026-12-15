/* =============================================================
   REMOTE CONSOLE — a DJ anywhere, on anything with a browser.
   Log in, and the whole board is here. "Join with my mic" puts
   your voice into the studio as a host lane and sends the show
   back to your headphones with no broadcast delay.
   ============================================================= */
(function () {
    'use strict';

    const LT = window.LT;
    const { $, esc } = LT;
    const UI = LT.Console;
    let sock = null, call = null, wake = null, build = '';

    function showLogin(err) {
        $('#app').innerHTML = `
<div class="gate"><form class="gate-card form" id="loginForm">
  <div class="lamp is-auto big" aria-hidden="true"></div>
  <h1>DJ login</h1>
  <label>Username <input name="user" autocomplete="username" autocapitalize="off" required autofocus></label>
  <label>Password <input name="password" type="password" autocomplete="current-password" required></label>
  <button class="btn btn-live btn-xl">Log in</button>
  <p class="warn">${esc(err || '')}</p>
  <p class="hint">No account? The station owner adds DJs from the studio's settings.</p>
</form></div>`;
        $('#loginForm').addEventListener('submit', async (e) => {
            e.preventDefault();
            try {
                const r = await LT.api('/api/login', { body: { user: e.target.user.value, password: e.target.password.value } });
                LT.setSession(r.token);
                boot();
            } catch (err) { showLogin(err.message); }
        });
    }

    function boot() {
        const token = LT.session();
        if (!token) return showLogin();
        UI.init({ role: 'dj', send: (o) => sock && sock.send(o), onMyMic: toggleMic });
        sock = LT.socket(LT.wsUrl('/ws?session=' + encodeURIComponent(token)), {
            onMessage: (m) => {
                switch (m.t) {
                    case 'welcome':
                        if (m.role !== 'dj') { sock.close(); LT.setSession(''); return showLogin('Your login expired. Log in again.'); }
                        UI.chatReset(m.chat);
                        if (m.pins) UI.chatPins(m.pins);
                        if (!build) build = m.build;
                        else if (m.build && m.build !== build) UI.staleBuild();
                        break;
                    case 'control': UI.update(m.state); break;
                    case 'levels': UI.levels(m.l); UI.peerLevels(m.l); break;
                    case 'chat': UI.chatAdd(m.msg); break;
                    case 'chat-hide': UI.chatHide(m.id); break;
                    case 'chat-pins': UI.chatPins(m.pins); break;
                    case 'pass': UI.onPass(m.pass); break;
                    case 'rtc': if (call) call.onRtc(m.data); break;
                    case 'rtc-restart': if (call && call.pc) call.restart(); break;
                    case 'resumed-call': if (call) { call.restart(); LT.toast('Mic back on the line.', 'ok'); } break;
                    case 'call':
                        if (!call) break;
                        if (m.state === 'ended' || m.state === 'closed') { LT.toast(m.reason || 'Mic disconnected', 'warn'); endMic(); }
                        else { if (m.token) call.token = m.token; if (m.ice) call.ice = m.ice; if (!call.pc) call.connect(); }
                        break;
                    case 'error': LT.toast(m.message, 'bad'); break;
                    case 'notice': LT.toast(m.text, 'ok'); break;
                }
            },
            onOpen: () => { UI.setLink(true); if (call && call.token) sock.send({ t: 'resume', token: call.token }); },
            // The engine holds the mic's place for a minute; resume on reconnect.
            onClose: () => { UI.setLink(false); }
        });
    }

    async function toggleMic() {
        if (call) { sock.send({ t: 'hangup' }); endMic(); return; }
        if (!LT.callSupported()) { LT.toast('This browser cannot send audio. Try Chrome, Edge, Firefox or Safari over https.', 'bad'); return; }
        let devices = [];
        try { devices = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput'); } catch {}
        UI.dialog(`
<h3>Join with your mic</h3>
<form id="micForm" class="form">
  <label>Input <select name="dev"><option value="">Default microphone</option>${devices.map(d => `<option value="${esc(d.deviceId)}">${esc(d.label || 'Input')}</option>`).join('')}</select></label>
  <label class="chk"><input type="radio" name="mode" value="voice" checked> Voice — cleans up a phone or laptop mic</label>
  <label class="chk"><input type="radio" name="mode" value="hifi"> Music — DAW, synth or mixer; no processing, stereo</label>
  <p class="hint">Wear headphones. You'll hear the show live, without your own voice.</p>
  <div class="row"><button class="btn btn-live">Join</button><button type="button" class="btn" data-close>Cancel</button></div>
</form>`);
        $('#micForm').addEventListener('submit', async (e) => {
            e.preventDefault();
            const f = e.target;
            UI.closeDialog();
            call = new LT.Call({ send: (o) => sock.send(o), hifi: f.mode.value === 'hifi', deviceId: f.dev.value, beaconUrl: '/api/call/away' });
            try {
                await call.getMic();
                sock.send({ t: 'call' });
                $('#myMicBtn').textContent = 'Leave (mic live)';
                $('#myMicBtn').classList.add('on');
                // Keep a phone awake while it is carrying a voice.
                try { wake = navigator.wakeLock && await navigator.wakeLock.request('screen'); } catch {}
            } catch (err) { LT.toast('Microphone: ' + err.message, 'bad'); endMic(); }
        });
    }

    function endMic() {
        if (call) call.end();
        call = null;
        const b = $('#myMicBtn');
        if (b) { b.textContent = 'Join with my mic'; b.classList.remove('on'); }
        if (wake) { wake.release().catch(() => {}); wake = null; }
    }

    document.addEventListener('DOMContentLoaded', boot);
})();
