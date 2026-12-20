/* =============================================================
   UPDATES (studio) — Settings → Updates: which version this is,
   whether a newer release is out, and a button that installs it.
   The station downloads it from GitHub and restarts itself.
   See engine/updater.js.
   ============================================================= */
(function () {
    'use strict';

    const LT = window.LT;
    const { $, esc } = LT;

    async function settings(box, check = '1') {
        let s;
        try { s = await LT.api('/api/updates?check=' + check); } catch (e) { box.innerHTML = `<p class="hint">${esc(e.message)}</p>`; return; }
        const l = s.latest;
        const head = s.busy
            ? `<p>⏳ Installing ${esc(s.busy)}: ${esc(s.step || '…')}</p><p class="hint">The station restarts by itself when it's in. This page reconnects.</p>`
            : s.available
                ? `<p>🆕 <b>${esc(l.name || l.version)}</b> is out. This station is on ${esc(s.version)}.</p>`
                : `<p>✅ This station is on <b>${esc(s.version)}</b>${l ? ', the newest version' : ''}.</p>`;
        box.innerHTML = `
${head}
${s.rolledBack ? `<p class="hint">⚠ The last update didn't start, so the station went back to the version it had. <button type="button" class="btn btn-sm" id="updReport">Report it</button></p>` : ''}
${s.error ? `<p class="hint">${esc(s.error)}</p>` : ''}
${s.available && l.notes ? `<details><summary class="hint">What's new</summary><pre class="hint" style="white-space:pre-wrap">${esc(l.notes)}</pre></details>` : ''}
${s.blocked ? `<p class="hint">${esc(s.blocked.replace(/^./, c => c.toUpperCase()))}.</p>` : ''}
<div class="row wrap">
  ${s.available && !s.blocked && !s.busy ? `<button type="button" class="btn btn-primary" id="updInstall">Update to ${esc(l.version)}</button>` : ''}
  ${!s.busy ? '<button type="button" class="btn" id="updCheck">Check now</button>' : ''}
</div>
<label class="chk"><input type="checkbox" id="updAuto"${s.auto ? ' checked' : ''}${s.blocked ? ' disabled' : ''}> Install updates by themselves <span class="hint">(checked every 6 hours; never while someone is on the air)</span></label>
<p class="hint">Updates replace the station's code only: settings, music, recordings and chat stay as they are. Releases come from <a href="https://github.com/${esc(s.repo)}/releases" target="_blank" rel="noopener">github.com/${esc(s.repo)}</a>.</p>`;
        const inst = $('#updInstall'), chk = $('#updCheck'), auto = $('#updAuto'), rep = $('#updReport');
        if (chk) chk.addEventListener('click', () => { chk.disabled = true; chk.textContent = 'Checking…'; settings(box, 'now'); });
        if (auto) auto.addEventListener('change', () => LT.api('/api/updates', { body: { auto: auto.checked } }).catch(() => {}));
        if (rep) rep.addEventListener('click', () => $('#reportBtn') && $('#reportBtn').click());
        if (inst) inst.addEventListener('click', async () => {
            if (!confirm(`Update to ${l.version}? The station restarts: anyone listening hears a few seconds of silence.`)) return;
            inst.disabled = true; inst.textContent = 'Installing…';
            const poll = setInterval(() => settings(box, ''), 2000);
            try { await LT.api('/api/updates/install', { body: {} }); LT.toast(`Updated to ${l.version}: restarting…`); }
            catch (e) { LT.toast(e.message); }
            finally { clearInterval(poll); settings(box, ''); }
        });
    }

    LT.Updates = { settings };
})();
