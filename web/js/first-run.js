/* =============================================================
   FIRST RUN — the studio's welcome. The installer set up the
   machine; this asks about the station itself, one screen at a
   time: name, look, site, chat, video, music, network. Each
   screen saves on Next; Skip leaves it as it is; everything can
   be changed later in Settings. Shown until finished (or
   "Not now" each time); /studio.html?setup opens it again.
   ============================================================= */
(function () {
    'use strict';

    const LT = window.LT;
    const { $, esc } = LT;
    const FR = LT.firstRun = {};

    // Rough colours for the look cards (the looks themselves come with the listener page).
    const SWATCH = {
        classic: null,                                  // the station's own colours
        teletext: ['#000000', '#ffff00', '#00ffff', '#ff00ff'],
        msdos: ['#0000aa', '#aaaaaa', '#ffffff', '#55ffff'],
        win95: ['#008080', '#c0c0c0', '#000080', '#ffffff'],
        amber: ['#120a00', '#ffb000', '#7a5200', '#ffcc55'],
        comic: ['#fffbe6', '#111111', '#e4002b', '#ffe600']
    };

    let S = null;        // what the engine knows (GET /api/setup)
    let i = 0;
    let done = null;     // called when the page closes

    const SCREENS = [
        { id: 'station', title: 'Your station', draw: drawStation, read: readStation },
        { id: 'look', title: 'Its look', draw: drawLook, read: readLook },
        { id: 'site', title: 'Where listeners find it', draw: drawSite, read: readSite },
        { id: 'chat', title: 'Chat', draw: drawChat, read: readChat },
        { id: 'video', title: 'Video', draw: drawVideo, read: readVideo },
        { id: 'music', title: 'Music', draw: drawMusic, read: () => null },
        { id: 'network', title: 'The network', draw: drawNetwork, read: readNetwork }
    ];

    /** Open the page if the station hasn't been through it (or `force`). Resolves when it closes. */
    FR.maybe = async function (force) {
        try { S = await LT.api('/api/setup'); } catch { return; }
        if (S.done && !force) return;
        i = 0;
        return new Promise((resolve) => { done = resolve; mount(); });
    };

    function mount() {
        const el = document.createElement('div');
        el.id = 'firstRun';
        el.className = 'gate fr';
        el.innerHTML = `<form class="gate-card form fr-card" novalidate>
  <p class="fr-steps" aria-hidden="true"></p>
  <h1 class="fr-title"></h1>
  <div class="fr-body"></div>
  <p class="warn fr-err" role="alert"></p>
  <div class="row fr-nav">
    <button type="button" class="btn" data-fr="back">Back</button>
    <span class="grow"></span>
    <button type="button" class="btn" data-fr="skip">Skip</button>
    <button class="btn btn-primary" data-fr="next">Next</button>
  </div>
  <p class="hint fr-later"><button type="button" class="linkish" data-fr="later">Not now</button> — this page opens again next time. Everything here is also in Settings.</p>
</form>`;
        document.body.prepend(el);
        const gate = $('#gate');
        if (gate) gate.hidden = true;
        const f = el.querySelector('form');
        f.addEventListener('submit', (e) => { e.preventDefault(); next(true); });
        el.addEventListener('click', (e) => {
            const b = e.target.closest('[data-fr]');
            if (!b || b.dataset.fr === 'next') return;
            if (b.dataset.fr === 'back') { i = Math.max(0, i - 1); draw(); }
            if (b.dataset.fr === 'skip') next(false);
            if (b.dataset.fr === 'later') close();
        });
        draw();
    }

    function close() {
        $('#firstRun') && $('#firstRun').remove();
        const gate = $('#gate');
        if (gate) gate.hidden = false;
        if (done) { const d = done; done = null; d(); }
    }

    function draw() {
        const el = $('#firstRun');
        const body = el.querySelector('.fr-body');
        el.querySelector('.fr-err').textContent = '';
        if (i >= SCREENS.length) return drawDone();
        const sc = SCREENS[i];
        el.querySelector('.fr-steps').innerHTML = SCREENS.map((s, n) => `<span class="${n < i ? 'was' : n === i ? 'now' : ''}">${esc(s.title)}</span>`).join('');
        el.querySelector('.fr-title').textContent = sc.title;
        body.innerHTML = sc.draw();
        el.querySelector('[data-fr="back"]').hidden = i === 0;
        el.querySelector('[data-fr="skip"]').hidden = false;
        el.querySelector('[data-fr="next"]').textContent = i === SCREENS.length - 1 ? 'Finish' : 'Next';
        sc.wire && sc.wire(body);
        const first = body.querySelector('input:not([type=radio]):not([type=checkbox]), input:checked');
        if (first) first.focus();
    }

    async function next(save) {
        if (i >= SCREENS.length) {
            close();
            // Straight into the studio (this click counts as the one audio needs), not its "Open" card.
            const go = $('#startBtn');
            if (go && !go.disabled) go.click();
            return;
        }
        const el = $('#firstRun');
        const err = el.querySelector('.fr-err');
        const btn = el.querySelector('[data-fr="next"]');
        const sc = SCREENS[i];
        const last = i === SCREENS.length - 1;
        let body = save ? await sc.read(el.querySelector('.fr-body')) : null;
        if (body instanceof Error) { err.textContent = body.message; return; }
        if (last) body = Object.assign(body || {}, { done: true });
        if (body) {
            btn.disabled = true;
            try { S = Object.assign(S, await LT.api('/api/setup', { method: 'POST', body })); }
            catch (e) { err.textContent = e.message; btn.disabled = false; return; }
            btn.disabled = false;
        }
        i++;
        draw();
    }

    /* ---------- the screens ---------- */

    function drawStation() {
        const st = S.station;
        const fresh = st.name === 'My Station';
        return `<p>The basics. Listeners see these on the station's page and in chat.</p>
<label>Station name <input name="name" maxlength="60" value="${fresh ? '' : esc(st.name)}" placeholder="My Station" autocomplete="off"></label>
<label>Your on-air name <input name="hostName" maxlength="32" value="${st.hostName === 'Host' ? '' : esc(st.hostName)}" placeholder="Host" autocomplete="off"></label>
<label>Tagline <span class="hint">(optional)</span> <input name="tagline" maxlength="120" value="${esc(st.tagline || '')}" placeholder="Music and talk, live most nights" autocomplete="off"></label>`;
    }
    function readStation(b) {
        const v = (n) => b.querySelector(`[name=${n}]`).value.trim();
        return { station: { name: v('name') || S.station.name, hostName: v('hostName') || S.station.hostName, tagline: v('tagline') } };
    }

    function drawLook() {
        const st = S.station;
        const cards = S.looks.map((l) => {
            const sw = SWATCH[l.id] || [st.accent, st.autoAccent, '#0b0b12', '#ecebf2'];
            return `<label class="fr-look"><input type="radio" name="look" value="${esc(l.id)}"${(st.look || 'classic') === l.id ? ' checked' : ''}>
  <span class="fr-sw${l.id === 'classic' ? ' fr-own' : ''}">${sw.map(c => `<i style="background:${esc(c)}"></i>`).join('')}</span>
  <b>${esc(l.name)}</b>${l.hint ? `<span class="hint">${esc(l.hint)}</span>` : ''}${S.preview ? `<a class="hint fr-peek" href="${esc(S.preview)}/?look=${esc(l.id)}" target="_blank" rel="noopener">Preview</a>` : ''}</label>`;
        }).join('');
        return `<p>How the listener page looks. Pick one now; you can change it any time.</p>
<div class="fr-looks">${cards}</div>
<div class="row wrap fr-colours">
  <label class="chk"><input type="color" name="accent" value="${esc(st.accent)}"> Live colour</label>
  <label class="chk"><input type="color" name="autoAccent" value="${esc(st.autoAccent)}"> AutoDJ colour</label>
</div>
<p class="hint">The live colour lights up while you're on air; the AutoDJ colour, while the station plays by itself. Classic uses both for the whole page.${S.preview ? ' Preview shows the listener page in that look (Classic with the colours saved so far).' : ''}</p>`;
    }
    SCREENS[1].wire = (b) => {
        const paint = () => {
            for (const s of b.querySelectorAll('.fr-own')) {
                const [a, c] = s.querySelectorAll('i');
                a.style.background = b.querySelector('[name=accent]').value;
                c.style.background = b.querySelector('[name=autoAccent]').value;
            }
        };
        b.addEventListener('input', paint);
    };
    function readLook(b) {
        const look = (b.querySelector('[name=look]:checked') || {}).value || 'classic';
        return { station: { look, accent: b.querySelector('[name=accent]').value, autoAccent: b.querySelector('[name=autoAccent]').value } };
    }

    function drawSite() {
        const m = S.site.mode;
        const addr = S.address || '';
        const opt = (v, label, hint) => `<label class="fr-opt"><input type="radio" name="site" value="${v}"${m === v ? ' checked' : ''}> <span><b>${label}</b><span class="hint">${hint}</span></span></label>`;
        return `<p>Listeners need a page to tune in, chat and call. The station has its own; you can also send them there from a site you already have.</p>
${opt('own', "The station's own page", addr ? esc(addr) : 'Its address shows here once the station is reachable.')}
${opt('existing', 'My own site', 'Link to the station from it, or put the player on one of its pages.')}
${opt('neocities', 'A Neocities site', 'The station keeps a copy of its page there, up to date, even while the station is off.')}
<div class="fr-more" data-for="existing">
  <label>Your site's address <input name="url" value="${esc(S.site.url || '')}" placeholder="https://example.com" autocomplete="off" inputmode="url"></label>
  ${addr ? `<p class="hint">A link for it: <code>${esc(addr)}</code></p>
  <label>Or the whole page in one of yours <textarea readonly rows="3" class="fr-code">${esc(`<iframe src="${addr}" title="${String(S.station.name).replace(/"/g, '')}" style="width:100%;height:720px;border:0" allow="autoplay; microphone"></iframe>`)}</textarea></label>` : '<p class="hint">The link and the embed code show here once the station has an address.</p>'}
</div>
<div class="fr-more" data-for="neocities">
  <label>Neocities API key <input name="neoKey" type="password" autocomplete="off" placeholder="from neocities.org → Settings → API"></label>
  <p class="hint">It stays on this station and is only used to upload the page. Leave it empty to add it later (Settings → Keep a Neocities site up to date).</p>
</div>`;
    }
    SCREENS[2].wire = (b) => {
        const show = () => {
            const v = (b.querySelector('[name=site]:checked') || {}).value;
            for (const d of b.querySelectorAll('.fr-more')) d.hidden = d.dataset.for !== v;
        };
        b.addEventListener('change', show);
        show();
        const code = b.querySelector('.fr-code');
        if (code) code.addEventListener('focus', () => code.select());
    };
    function readSite(b) {
        const mode = (b.querySelector('[name=site]:checked') || {}).value || 'own';
        const out = { site: { mode } };
        if (mode === 'existing') out.site.url = b.querySelector('[name=url]').value.trim();
        const key = mode === 'neocities' ? b.querySelector('[name=neoKey]').value.trim() : '';
        if (key) {
            // Checked and kept by the engine's own Neocities setting; never part of the page's answers.
            return LT.api('/api/publish', { method: 'POST', body: { key } }).then(() => out, (e) => new Error(e.message));
        }
        return out;
    }

    function drawChat() {
        const c = S.chat;
        return `<p>The station has its own chat, built in: on the listener page, in the studio and in the apps. Nothing to set up.</p>
<p>Already have a <a href="https://chattable.net" target="_blank" rel="noopener">Chattable</a> room? Listener pages can use it while nobody is live.</p>
<label>Chattable room <span class="hint">(optional)</span> <input name="chattable" value="${esc(c.chattable)}" placeholder="myroom" autocomplete="off"></label>
<label class="chk"><input type="checkbox" name="toChattable"${c.toChattable ? ' checked' : ''}> During shows, copy the live chat into that room (one post a minute)</label>`;
    }
    function readChat(b) {
        return { chat: { chattable: b.querySelector('[name=chattable]').value.trim(), toChattable: b.querySelector('[name=toChattable]').checked } };
    }

    function drawVideo() {
        const v = S.video;
        return `<p>Stream video on YouTube too? While it's live, the listener page shows a <b>📺 Stream</b> button that opens it.</p>
<label>YouTube channel <span class="hint">(optional)</span> <input name="channel" value="${esc(v.channel)}" placeholder="@yourchannel" autocomplete="off"></label>
<label>Only streams with this in the title <span class="hint">(optional; words, separated by commas)</span> <input name="match" value="${esc(v.match)}" placeholder="radio" autocomplete="off"></label>
<label>The video channel's name <input name="tvName" maxlength="40" value="${esc(v.tvName)}" placeholder="${esc((S.station.name || 'Station') + ' TV')}" autocomplete="off"></label>`;
    }
    function readVideo(b) {
        const v = (n) => b.querySelector(`[name=${n}]`).value.trim();
        return { video: { channel: v('channel'), match: v('match'), tvName: v('tvName') } };
    }

    function drawMusic() {
        const f = S.music.folders || [];
        return `<p>Songs for your shows and for listeners to request. ${S.server ? 'Send them to the station from this computer:' : 'Point at a folder on this computer, or add songs to the station’s own folder:'}</p>
${S.server ? '' : `<label>A music folder <input name="folder" placeholder="${navigator.platform.startsWith('Win') ? 'C:\\Users\\you\\Music' : '/home/you/Music'}" autocomplete="off"></label>
<div class="row"><button type="button" class="btn" data-music="folder">Add this folder</button></div>`}
<div class="row wrap">
  <label class="btn fr-file">Add songs<input type="file" accept="audio/*,.mp3,.m4a,.ogg,.opus,.flac,.wav" multiple hidden data-music="files"></label>
  <label class="btn fr-file">Add a folder of songs<input type="file" webkitdirectory multiple hidden data-music="files"></label>
</div>
<p class="hint fr-music-state">${f.length ? 'In the library: ' + f.map(esc).join(', ') : 'No music yet. That’s fine: you can add it later in the studio (Music).'}</p>`;
    }
    SCREENS[5].wire = (b) => {
        const state = b.querySelector('.fr-music-state');
        const err = $('#firstRun .fr-err');
        const add = b.querySelector('[data-music=folder]');
        // Enter in the folder box adds the folder (not "Next").
        if (add) b.querySelector('[name=folder]').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add.click(); } });
        if (add) add.addEventListener('click', async () => {
            const dir = b.querySelector('[name=folder]').value.trim();
            if (!dir) return;
            try {
                const r = await LT.api('/api/music/folders', { method: 'POST', body: { folders: [...(S.music.folders || []), dir] } });
                if (r.rejected) { err.textContent = 'That folder isn’t on this computer (or isn’t a folder).'; return; }
                S.music.folders = r.folders;
                err.textContent = '';
                state.textContent = 'In the library: ' + r.folders.join(', ') + ' (reading the songs now).';
                b.querySelector('[name=folder]').value = '';
            } catch (e) { err.textContent = e.message; }
        });
        for (const inp of b.querySelectorAll('[data-music=files]')) {
            inp.addEventListener('change', async () => {
                const files = [...inp.files].filter(f => /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|webm)$/i.test(f.name));
                inp.value = '';
                if (!files.length) { err.textContent = 'No music files there (mp3, m4a, ogg, opus, wav, flac).'; return; }
                const nav = $('#firstRun .fr-nav');
                nav.querySelectorAll('button').forEach(x => { x.disabled = true; });
                let sent = 0, failed = 0;
                for (const f of files) {
                    state.textContent = `Sending ${sent + failed + 1} of ${files.length}: ${f.name}`;
                    const dir = (f.webkitRelativePath || '').split('/').slice(0, -1).join('/');
                    const q = `name=${encodeURIComponent(f.name)}&dir=${encodeURIComponent(dir)}${sent + failed === files.length - 1 ? '&last=1' : ''}`;
                    try { await LT.api('/api/music/upload?' + q, { method: 'POST', body: f }); sent++; }
                    catch (e) { failed++; err.textContent = `${f.name}: ${e.message}`; }
                }
                nav.querySelectorAll('button').forEach(x => { x.disabled = false; });
                state.textContent = `${sent} song${sent === 1 ? '' : 's'} added${failed ? `, ${failed} not` : ''}. The library is reading them now.`;
                if (!S.music.folders.includes(S.musicHome)) S.music.folders = [...S.music.folders, S.musicHome];
            });
        }
    };

    function drawNetwork() {
        const n = S.network;
        const opt = (v, label, hint) => `<label class="fr-opt"><input type="radio" name="network" value="${v}"${n === v ? ' checked' : ''}> <span><b>${label}</b><span class="hint">${hint}</span></span></label>`;
        return `<p>SelfCast Studio stations can find each other: a list of public stations, live ones first. The list only points people to your station; they still listen to you directly. You can change this any time under Settings → Network.</p>
${opt('public', 'Public', 'In the list, for anyone to find.')}
${opt('unlisted', 'Unlisted', 'Not in the list. People you give the link to can still tune in.')}
${opt('private', 'Private', 'Not part of the network at all.')}`;
    }
    function readNetwork(b) {
        return { network: (b.querySelector('[name=network]:checked') || {}).value || S.network };
    }

    function drawDone() {
        const el = $('#firstRun');
        el.querySelector('.fr-steps').innerHTML = '';
        el.querySelector('.fr-title').textContent = `${S.station.name} is ready`;
        const addr = S.address;
        el.querySelector('.fr-body').innerHTML = `<p>Next: open the studio, let it use your microphone, and go live when you're ready. Until then the station plays by itself if your stream host has an AutoDJ.</p>
${addr ? `<p>Your listener page: <a href="${esc(addr)}" target="_blank" rel="noopener">${esc(addr)}</a></p>` : ''}
<p class="hint">Everything you chose is in Settings, and this page opens again from Settings → Station.</p>`;
        el.querySelector('[data-fr="back"]').hidden = true;
        el.querySelector('[data-fr="skip"]').hidden = true;
        el.querySelector('.fr-later').hidden = true;
        const btn = el.querySelector('[data-fr="next"]');
        btn.textContent = 'Open the studio';
        btn.focus();
    }

})();
