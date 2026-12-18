/* =============================================================
   THE NETWORK (studio) — Settings → Network says how the station
   is listed in the network directory; ↪ Hand off ends a show by
   sending listeners to another live station. See engine/network.js
   and directory/server.mjs.
   ============================================================= */
(function () {
    'use strict';

    const LT = window.LT;
    const { $, esc } = LT;
    const UI = LT.Console;

    const ago = (t) => { const s = Math.round((Date.now() - t) / 1000); return s < 90 ? s + ' s ago' : Math.round(s / 60) + ' min ago'; };

    /* ---------- Settings → Network ---------- */
    async function settings(box) {
        let n;
        try { n = await LT.api('/api/network'); } catch (e) { box.innerHTML = `<p class="hint">${esc(e.message)}</p>`; return; }
        const opt = (v, label, hint) => `<label class="chk"><input type="radio" name="listing" value="${v}"${n.listing === v ? ' checked' : ''}> <b>${label}</b> <span class="hint">${hint}</span></label>`;
        const st = n.state || {};
        const status = n.listing !== 'public' ? ''
            : n.waiting ? `⏸ Not in the list: ${esc(n.waiting)}.`
            : st.listed ? `✅ In the list (checked ${ago(st.at)}).`
            : st.at ? `❌ Not in the list: ${esc(st.error || 'the directory said no')}.`
            : '… Checking in with the directory.';
        box.innerHTML = `
<form class="form" id="netForm">
  <p class="hint">The network is a list of stations, live ones first. It only points people to you: they still listen, chat and call here.</p>
  ${opt('public', 'Public', 'in the list, with whether you are live, what is on and how many are listening')}
  ${opt('unlisted', 'Unlisted', 'not in the list; anyone with your address can still tune in')}
  ${opt('private', 'Private', 'never contacts the directory')}
  <label>Directory address <input name="directory" placeholder="https://…" value="${esc(n.directory || '')}" autocomplete="off"></label>
  ${status ? `<p class="hint" id="netStatus">${status}</p>` : ''}
  ${n.listing === 'public' && n.directory ? `<p class="hint">See the list: <a href="${esc(n.directory)}" target="_blank" rel="noopener">${esc(n.directory.replace(/^https?:\/\//, ''))}</a></p>` : ''}
  <div class="row"><button class="btn btn-primary">Save</button></div>
</form>
${n.directory ? `<div class="form" id="boardBox">
  <p><b>Creators' board</b> <span class="hint">where station owners find each other for collabs, guest spots, promo swaps and help. Your station is your account: no password.</span></p>
  ${n.board && n.board.joined
        ? `<p class="hint">✅ You're on the board.</p><div class="row wrap"><button type="button" class="btn btn-primary" id="boardOpen">Open the board</button><button type="button" class="btn" id="boardJoin" title="A new key, e.g. after moving the station">Join again</button></div>`
        : `<div class="row"><button type="button" class="btn btn-primary" id="boardJoin">Join the creators' board</button></div>`}
  <p class="hint" id="boardMsg"></p>
  <p class="hint">How-tos and every setting: <a href="${esc(n.directory)}/wiki" target="_blank" rel="noopener">the wiki</a>.</p>
</div>` : ''}`;
        $('#netForm').addEventListener('submit', (e) => {
            e.preventDefault();
            const f = e.currentTarget;
            const listing = (f.querySelector('[name=listing]:checked') || {}).value || n.listing;
            UI.cmd('station.update', { network: { listing, directory: f.directory.value.trim() } });
            LT.flash(f.querySelector('.btn-primary'), 'Saved ✓');
            setTimeout(() => settings(box), 2500);       // the first check-in's answer
        });
        const msg = (t) => { const m = $('#boardMsg'); if (m) m.textContent = t; };
        const join = $('#boardJoin'), open = $('#boardOpen');
        if (join) join.addEventListener('click', async () => {
            join.disabled = true; msg('Joining… the board is checking this station is yours.');
            try { await LT.api('/api/network/board/join', { body: {} }); msg(''); settings(box); }
            catch (e) { msg('Couldn\'t join: ' + e.message); join.disabled = false; }
        });
        if (open) open.addEventListener('click', async () => {
            // Open the tab now (a popup blocker allows it during the click), then send it to the sign-in link.
            const w = window.open('about:blank', '_blank');
            try {
                const { link } = await LT.api('/api/network/board/open', { body: {} });
                if (w) { w.opener = null; w.location.replace(link); } else location.href = link;
            } catch (e) { if (w) w.close(); msg('Couldn\'t open the board: ' + e.message); }
        });
    }

    /* ---------- ↪ Hand off ---------- */
    async function handoff() {
        UI.dialog(`<h3>Hand off</h3><p class="hint">Loading the network's live stations…</p><div class="row"><button class="btn" data-close>Cancel</button></div>`);
        let r;
        try { r = await LT.api('/api/network/stations'); }
        catch (e) {
            UI.dialog(`<h3>Hand off</h3><p class="hint">Couldn't get the list: ${esc(e.message)}</p><div class="row"><button class="btn" data-close>Close</button></div>`);
            return;
        }
        const live = (r.stations || []).filter(s => s.state === 'live');
        UI.dialog(`
<h3>Hand off</h3>
<p class="hint">Ends your show and asks your listeners "Head over to …?" for the next 15 minutes. It's also said in chat.</p>
${live.length ? `<ul class="list">${live.map((s, i) => `<li><div class="li-main"><b>${esc(s.name)}</b><div class="li-sub">${esc(s.show || (s.dj ? s.dj + ' is on the air' : 'Live'))}${typeof s.listeners === 'number' ? ' · ' + s.listeners + ' listening' : ''}</div></div><button type="button" class="btn btn-live" data-pick="${i}">End show &amp; send them</button></li>`).join('')}</ul>`
        : '<p>Nobody else in the network is live right now.</p>'}
<div class="row"><button class="btn" data-close>Cancel</button></div>`);
        document.querySelectorAll('#dlg [data-pick]').forEach(b => b.addEventListener('click', () => {
            const s = live[+b.dataset.pick];
            UI.cmd('live.stop', { handoff: { name: s.name, url: s.url } });
            UI.closeDialog();
            LT.toast(`Show ended — your listeners are invited over to ${s.name}.`);
        }));
    }

    LT.Network = { settings, handoff };
})();
