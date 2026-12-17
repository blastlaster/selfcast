/* =============================================================
   SOCIAL BLASTER (studio) — 📢 Blast sends one message to every
   connected social account; Settings → Social media connects them.
   The keys go to the engine once and are never sent back: the
   engine answers "connected as …". See engine/social.js.
   ============================================================= */
(function () {
    'use strict';

    const LT = window.LT;
    const { $, esc } = LT;
    const UI = LT.Console;

    const get = () => LT.api('/api/social');
    const post = (body) => LT.api('/api/social', { body });

    /** The template with its words filled in (the engine does the same for automatic posts). */
    function fill(tpl, v) {
        return String(tpl || '').replace(/\{(station|host|show|url)\}/g, (_, k) => String(v[k] || ''))
            .split('\n').map(l => l.replace(/[ \t]{2,}/g, ' ').replace(/\s+([!?.,:])/g, '$1').trim())
            .filter(l => l && !/^[^:\n]{1,24}:$/.test(l)).join('\n').trim();
    }
    const seg = window.Intl && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
    function measure(t, urlLen) {
        const g = (s) => (seg ? [...seg.segment(s)].length : [...s].length);
        if (!urlLen) return g(t);
        return g(t.replace(/https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/g, 'x'.repeat(urlLen)));
    }

    function resultList(results) {
        return `<ul class="list">${results.map(r => `<li><div class="li-main">${r.ok ? '✅' : r.skipped ? '⏭' : '❌'} <b>${esc(r.label)}</b>
  ${r.skipped ? ` — ${esc(r.skipped)}` : r.ok ? (r.link ? ` — <a href="${esc(r.link)}" target="_blank" rel="noopener">see the post</a>` : ' — posted') + (r.shortened ? ' <span class="hint">(shortened to fit)</span>' : '') : `<div class="li-sub">${esc(r.error)}</div>`}</div></li>`).join('')}</ul>`;
    }

    /* ---------- 📢 Blast ---------- */
    async function open() {
        let s;
        try { s = await get(); } catch (e) { return LT.toast(e.message, 'bad'); }
        const S = UI.state() || {};
        const live = (S.live && S.live.on) ? S.live : {};
        const v = { ...s.vars, host: live.by || s.vars.host, show: live.show || '' };
        const nets = s.networks.filter(n => n.connected);
        UI.dialog(`
<h3>📢 Blast to your socials</h3>
<form id="blastForm" class="form">
  ${nets.length ? `
  <label>Message <textarea name="text" rows="4" maxlength="5000">${esc(fill(s.template, v))}</textarea></label>
  <div class="row wrap" id="blastNets">${nets.map(n => `<label class="chk"><input type="checkbox" name="net" value="${esc(n.id)}"${n.on ? ' checked' : ''}> ${esc(n.label)} <span class="hint" data-count="${esc(n.id)}"></span></label>`).join('')}</div>
  <p class="hint">Goes out at once to every ticked account. A message too long for a network is shortened there, keeping the link at the end.${v.url ? '' : ' <b>No link:</b> set your site address under Settings → Alerts or Station so the message can carry it.'}</p>
  <div class="row"><button class="btn btn-primary">Send to all</button><button type="button" class="btn" data-close>Cancel</button></div>
  <div id="blastOut"></div>` : `
  <p class="hint">No social accounts are connected yet. Connect Discord, Bluesky, Mastodon, Telegram, a Facebook Page or X under <b>Settings → Social media</b>.</p>
  <div class="row"><button type="button" class="btn btn-primary" id="blastSetup">Open Settings</button><button type="button" class="btn" data-close>Close</button></div>`}
  ${s.history.length ? `<details class="sub"><summary>Recent blasts</summary>${s.history.slice(0, 5).map(h => `<p class="hint">${new Date(h.at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}${h.auto ? ' (going live)' : ''}: “${esc(h.text.slice(0, 80))}${h.text.length > 80 ? '…' : ''}” — ${h.results.map(r => `${r.ok ? '✅' : r.skipped ? '⏭' : '❌'} ${esc(r.label)}`).join(' ')}</p>`).join('')}</details>` : ''}
</form>`);
        const f = $('#blastForm');
        if (!nets.length) {
            $('#blastSetup').addEventListener('click', () => { UI.closeDialog(); LT.Settings.open(UI.state()).then(() => { const d = $('#socialSet'); if (d) { d.open = true; d.scrollIntoView(); } }); });
            return;
        }
        const counts = () => {
            for (const n of nets) {
                const el = f.querySelector(`[data-count="${n.id}"]`);
                const len = measure(f.text.value.trim(), n.urlLen);
                el.textContent = `${len}/${n.limit}`;
                el.style.color = len > n.limit ? 'var(--warn, #e0a030)' : '';
            }
        };
        f.text.addEventListener('input', counts); counts();
        const send = async (only) => {
            const btn = f.querySelector('.btn-primary');
            btn.disabled = true; btn.textContent = 'Sending…';
            try {
                const r = await post({ blast: { text: f.text.value, only } });
                const failed = r.result.results.filter(x => !x.ok && !x.skipped);
                $('#blastOut').innerHTML = resultList(r.result.results) + (failed.length ? `<div class="row"><button type="button" class="btn" id="blastRetry">Try the failed ${failed.length === 1 ? 'one' : failed.length} again</button></div>` : '');
                if ($('#blastRetry')) $('#blastRetry').addEventListener('click', () => send(failed.map(x => x.id)));
                LT.toast(failed.length ? `Sent to ${r.result.results.length - failed.length} of ${r.result.results.length}.` : 'Sent to every account.', failed.length ? 'warn' : 'ok');
            } catch (e) {
                $('#blastOut').innerHTML = `<p class="hint">❌ ${esc(e.message)}</p>`;
            } finally { btn.disabled = false; btn.textContent = 'Send to all'; }
        };
        f.addEventListener('submit', (e) => {
            e.preventDefault();
            const only = [...f.querySelectorAll('[name=net]:checked')].map(x => x.value);
            if (!only.length) return LT.toast('Tick at least one account.', 'warn');
            send(only);
        });
    }

    /* ---------- Settings → Social media ---------- */
    async function settings(box) {
        if (!box) return;
        let s;
        try { s = await get(); } catch (e) { box.innerHTML = `<p class="hint">${esc(e.message)}</p>`; return; }
        const sum = $('#socialSet summary .hint');
        const on = s.networks.filter(n => n.connected);
        if (sum) sum.textContent = on.length ? on.map(n => n.label).join(', ') : 'none connected';
        box.innerHTML = `
<p class="hint">Press <b>📢 Blast</b> to send one message to every account connected here. The keys you paste are checked by reading your account (nothing is posted), kept only in the station's <code>data/config.json</code>, and never shown again.</p>
${s.networks.map(n => `
<details class="sub" data-net="${esc(n.id)}"><summary>${esc(n.label)} <span class="hint">${n.connected ? '● ' + esc(n.account) : 'not connected'}</span></summary>
  ${n.connected ? `
  <div class="row wrap"><label class="chk"><input type="checkbox" data-on${n.on ? ' checked' : ''}> Ticked in 📢 Blast by default</label><button type="button" class="btn btn-sm" data-disconnect>Disconnect</button></div>` : `
  <p class="hint">${esc(n.help)}</p>
  <form class="form" data-connect>
    ${n.fields.map(fl => `<label>${esc(fl.label)}${fl.optional ? ' <span class="hint">(optional)</span>' : ''} <input name="${esc(fl.k)}" ${fl.secret ? 'type="password" autocomplete="new-password"' : 'autocomplete="off"'} placeholder="${esc(fl.placeholder)}"></label>`).join('')}
    <div class="row"><button class="btn btn-primary">Connect</button></div>
  </form>`}
</details>`).join('')}
<form class="form" id="socialOpts">
  <label>Message to start from <textarea name="template" rows="3" maxlength="1000">${esc(s.template)}</textarea></label>
  <p class="hint">Fills in <code>{station}</code>, <code>{host}</code>, <code>{show}</code> and <code>{url}</code> (your site: Settings → Alerts, or Station). Now: “${esc(fill(s.template, s.vars))}”</p>
  <label class="chk"><input type="checkbox" name="autoLive"${s.autoLive ? ' checked' : ''}> Post it by itself when I go live (not again within 30 minutes)</label>
  <div class="row"><button class="btn btn-primary">Save</button></div>
</form>
${s.history.length ? `<p class="hint">Last blast ${new Date(s.history[0].at).toLocaleString()}: ${s.history[0].results.map(r => `${r.ok ? '✅' : r.skipped ? '⏭' : '❌'} ${esc(r.label)}${r.ok ? '' : ' — ' + esc(r.skipped || r.error)}`).join('; ')}</p>` : ''}`;

        const redraw = (keep) => settings(box).then(() => { if (keep) { const d = box.querySelector(`[data-net="${keep}"]`); if (d) d.open = true; } });
        for (const d of box.querySelectorAll('[data-net]')) {
            const id = d.dataset.net;
            const form = d.querySelector('[data-connect]');
            if (form) form.addEventListener('submit', async (e) => {
                e.preventDefault();
                const fields = {};
                for (const el of form.querySelectorAll('input')) fields[el.name] = el.value.trim();
                const btn = form.querySelector('.btn-primary'); btn.disabled = true; btn.textContent = 'Checking…';
                try {
                    const r = await post({ connect: { id, fields } });
                    LT.toast(`${r.connected ? 'Connected: ' + r.connected.account : 'Connected'}.`, 'ok');
                    redraw(id);
                } catch (err) { LT.toast(err.message, 'bad'); btn.disabled = false; btn.textContent = 'Connect'; }
            });
            const dis = d.querySelector('[data-disconnect]');
            if (dis) dis.addEventListener('click', async () => {
                if (!confirm('Disconnect this account? Its key is deleted from the station.')) return;
                try { await post({ disconnect: id }); redraw(id); } catch (err) { LT.toast(err.message, 'bad'); }
            });
            const tick = d.querySelector('[data-on]');
            if (tick) tick.addEventListener('change', () => post({ options: { on: { [id]: tick.checked } } }).catch(err => LT.toast(err.message, 'bad')));
        }
        $('#socialOpts', box).addEventListener('submit', async (e) => {
            e.preventDefault();
            const f = e.target;
            try {
                await post({ options: { template: f.template.value, autoLive: f.autoLive.checked } });
                LT.flash(e.submitter || f.querySelector('.btn-primary'));
                LT.toast('Social media settings saved', 'ok');
            } catch (err) { LT.toast(err.message, 'bad'); }
        });
    }

    LT.Social = { open, settings };
})();
