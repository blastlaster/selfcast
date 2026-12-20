/* =============================================================
   CONSOLE EXTRAS — the soundboard editor and (studio only) the
   settings sheet. Kept apart from console-ui.js because neither
   is touched mid-show.
   ============================================================= */
(function () {
    'use strict';

    const LT = window.LT;
    const { $, esc } = LT;
    const UI = LT.Console;

    /* =========================================================
       REPORT A PROBLEM — facts about the station and its log's
       last lines (secrets blanked by the engine), to read, add to,
       copy and send.
       ========================================================= */
    async function reportProblem() {
        let r;
        try { r = await LT.api('/api/report'); } catch (e) { LT.toast('Could not read the station: ' + e.message, 'err'); return; }
        UI.dialog(`
<h3>Report a problem</h3>
<p class="hint">Say what happened at the top, then copy it all and send it${r.url ? ` to <a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.url.replace(/^mailto:/, ''))}</a>` : ''}. It holds no passwords or keys; read it first and take out anything you'd rather not share.</p>
<textarea id="reportText" rows="18" style="width:100%;font-family:monospace;font-size:.8rem" spellcheck="false">${esc(r.text)}</textarea>
<div class="row wrap"><button type="button" class="btn btn-primary" id="reportCopy">Copy</button>${r.url ? `<a class="btn" href="${esc(r.url)}" target="_blank" rel="noopener">Open ${r.url.startsWith('mailto:') ? 'email' : 'the bug tracker'}</a>` : ''}<button type="button" class="btn" id="reportClose">Close</button></div>`);
        const ta = $('#reportText');
        ta.focus(); ta.setSelectionRange(ta.value.indexOf('\n') + 1, ta.value.indexOf('\n') + 1);
        $('#reportCopy').addEventListener('click', async (e) => {
            try { await navigator.clipboard.writeText(ta.value); } catch { ta.select(); document.execCommand('copy'); }
            LT.flash(e.currentTarget, 'Copied ✓');
        });
        $('#reportClose').addEventListener('click', () => UI.closeDialog());
    }

    /* =========================================================
       PAD EDITOR
       ========================================================= */
    async function saveBanks(banks) {
        await LT.api('/api/sfx/banks', { body: { banks } });
    }

    const PAD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '='];

    LT.PadEditor = {
        /**
         * Put a sound that is already in the soundboard folder on a pad:
         * pick the bank, pick the pad (empty ones first in mind, any can be
         * replaced). Used by Tracks (a mix) and Voicemail.
         */
        async assign(file, label) {
            const S = UI.state();
            const banks = JSON.parse(JSON.stringify((S && S.studio.sfx && S.studio.sfx.banks) || [{ name: 'Bank 1', slots: [] }]));
            let bi = (S && S.studio.sfx && S.studio.sfx.bank) || 0;
            const draw = () => {
                const bank = banks[bi];
                return Array.from({ length: 12 }, (_, i) => {
                    const sl = bank.slots[i] || {};
                    return `<button type="button" class="pad${sl.file ? '' : ' empty'}" data-slot="${i}" style="--pad:${esc(sl.color || '#2a2a3a')}"><span class="pad-label">${esc(sl.label || sl.file || 'Empty')}</span><kbd>${esc(sl.key || PAD_KEYS[i])}</kbd></button>`;
                }).join('');
            };
            UI.dialog(`
<h3>Put “${esc(label)}” on a pad</h3>
<form class="form" id="padAssign">
  <label>Bank <select name="bank">${banks.map((b, i) => `<option value="${i}"${i === bi ? ' selected' : ''}>${esc(b.name)}</option>`).join('')}</select></label>
  <label>Label <input name="label" maxlength="24" value="${esc(String(label).slice(0, 24))}"></label>
  <p class="hint">Pick a pad. An empty one is safest; a used one is replaced.</p>
  <div class="pads pad-pick">${draw()}</div>
  <div class="row"><button type="button" class="btn" data-close>Cancel</button></div>
</form>`);
            const f = $('#padAssign');
            f.bank.addEventListener('change', () => { bi = +f.bank.value; $('.pad-pick', f).innerHTML = draw(); });
            $('.pad-pick', f).addEventListener('click', async (e) => {
                const b = e.target.closest('[data-slot]'); if (!b) return;
                const i = +b.dataset.slot, bank = banks[bi], old = bank.slots[i] || {};
                if (old.file && !confirm(`Replace “${old.label || old.file}” on pad ${i + 1}?`)) return;
                bank.slots[i] = { label: f.label.value.trim() || label, file, key: old.key || '', color: old.color || '#3a2a5a', gain: 1, loop: false };
                try {
                    await saveBanks(banks);
                    UI.closeDialog();
                    LT.toast(`“${f.label.value.trim() || label}” is on pad ${i + 1} (${banks[bi].name}).`, 'ok');
                } catch (err) { LT.toast(err.message, 'bad'); }
            });
        },

        async open(S, i) {
            const sfx = S.studio.sfx;
            const banks = JSON.parse(JSON.stringify(sfx.banks));
            const bank = banks[sfx.bank];
            const slot = bank.slots[i] || {};
            let files = [];
            try { files = await LT.api('/api/sfx'); } catch {}
            UI.dialog(`
<h3>Pad ${i + 1} — ${esc(bank.name)}</h3>
<form id="padForm" class="form">
  <label>Label <input name="label" maxlength="24" value="${esc(slot.label || '')}" placeholder="Airhorn"></label>
  <label>Sound <select name="file"><option value="">(none)</option>${files.map(f => `<option${f === slot.file ? ' selected' : ''}>${esc(f)}</option>`).join('')}</select></label>
  <label>…or upload one <input type="file" name="upload" accept="audio/*"></label>
  <div class="row wrap">
    <label>Hotkey <input name="key" maxlength="1" size="2" value="${esc(slot.key || '')}" placeholder="${esc(['1','2','3','4','5','6','7','8','9','0','-','='][i])}"></label>
    <label>Colour <input type="color" name="color" value="${esc(slot.color || '#2a2a3a')}"></label>
    <label>Volume <input type="range" name="gain" min="0" max="1.5" step="0.05" value="${slot.gain == null ? 1 : slot.gain}"></label>
    <label class="chk"><input type="checkbox" name="loop"${slot.loop ? ' checked' : ''}> Loop (bed)</label>
  </div>
  <div class="row wrap">
    <button class="btn btn-primary">Save pad</button>
    <button type="button" class="btn" id="padClear">Clear pad</button>
    <button type="button" class="btn" id="bankRename">Rename bank</button>
    ${banks.length > 1 ? '<button type="button" class="btn btn-drop" id="bankDelete">Delete bank</button>' : ''}
    <button type="button" class="btn" data-close>Cancel</button>
  </div>
</form>`);
            const f = $('#padForm');
            f.addEventListener('submit', async (e) => {
                e.preventDefault();
                try {
                    let file = f.file.value;
                    const up = f.upload.files[0];
                    if (up) {
                        if (up.size > 15 * 1024 * 1024) throw new Error('Keep pads under 15 MB.');
                        const r = await LT.api('/api/sfx?name=' + encodeURIComponent(up.name), { method: 'POST', body: up });
                        file = r.file;
                    }
                    bank.slots[i] = {
                        label: f.label.value.trim(), file, key: f.key.value.toLowerCase(),
                        color: f.color.value, gain: +f.gain.value, loop: f.loop.checked
                    };
                    await saveBanks(banks);
                    UI.closeDialog();
                    LT.toast(`Pad ${i + 1} saved`, 'ok');
                } catch (err) { LT.toast(err.message, 'bad'); }
            });
            $('#padClear').addEventListener('click', async () => { bank.slots[i] = {}; await saveBanks(banks); UI.closeDialog(); LT.toast(`Pad ${i + 1} cleared`, 'ok'); });
            $('#bankRename').addEventListener('click', async () => {
                const n = prompt('Bank name', bank.name);
                if (n) { bank.name = n.slice(0, 30); await saveBanks(banks); UI.closeDialog(); }
            });
            const del = $('#bankDelete');
            if (del) del.addEventListener('click', async () => {
                if (!confirm(`Delete the bank "${bank.name}"? The sound files stay.`)) return;
                banks.splice(sfx.bank, 1);
                await saveBanks(banks);
                UI.cmd('sfx.bank', { i: 0 });
                UI.closeDialog();
            });
        },

        async newBank(S) {
            const n = prompt('Name for the new bank', `Bank ${S.studio.sfx.banks.length + 1}`);
            const sel = $('#bankSel');
            if (!n) { sel.value = String(S.studio.sfx.bank); return; }
            const banks = JSON.parse(JSON.stringify(S.studio.sfx.banks));
            banks.push({ name: n.slice(0, 30), slots: [] });
            await saveBanks(banks);
            setTimeout(() => UI.cmd('sfx.bank', { i: banks.length - 1 }), 300);
        }
    };

    /* =========================================================
       SETTINGS (studio only)
       ========================================================= */
    const TYPES = { shoutcast1: 'Shoutcast v1', shoutcast2: 'Shoutcast v2', icecast: 'Icecast / AzuraCast' };

    /** Who is in the Hall, with Kick / Ban, and who is kept out. */
    function hallPeople(S) {
        const el = document.getElementById('hallPeople');
        const people = S.hall.people || [], bans = S.hall.bans || [];
        const until = (t) => { const h = Math.round((t - Date.now()) / 3600e3); return h >= 48 ? Math.round(h / 24) + ' days' : h >= 1 ? h + ' h' : Math.max(1, Math.round((t - Date.now()) / 60e3)) + ' min'; };
        const html = '<h4 style="margin:10px 0 4px">In ' + esc(LT.hallName()) + ' now (' + people.length + ')</h4>' +
            (people.length ? '<ul class="plain">' + people.map(p => `<li>${esc(p.n)}
                <button type="button" class="btn btn-sm" data-hall="kick" data-id="${esc(p.h)}" title="Out for 5 minutes">Kick</button>
                <button type="button" class="btn btn-sm" data-hall="ban" data-hours="24" data-id="${esc(p.h)}">Ban 1 day</button>
                <button type="button" class="btn btn-sm" data-hall="ban" data-hours="720" data-id="${esc(p.h)}">Ban 30 days</button></li>`).join('') + '</ul>'
                : '<p class="hint">Nobody right now.</p>') +
            (bans.length ? '<h4 style="margin:10px 0 4px">Kept out</h4><ul class="plain">' + bans.map(b => `<li>${esc(b.n)} <span class="hint">for ${until(b.until)}</span>
                <button type="button" class="btn btn-sm" data-hall="unban" data-id="${esc(b.a)}">Let back in</button></li>`).join('') + '</ul>' : '') +
            '<p class="hint">A kick or ban goes by their connection, so changing their name doesn\'t get them back in. Hide what they said in the chat as usual.</p>';
        if (el._html !== html) { el.innerHTML = html; el._html = html; }
    }

    /* The Hall's panel on the Studio's front page: dodgeball, the stage effects and who's in
       the room, for during a show (the set-once settings stay in Settings). */
    function hallControls(S) {
        const h = S.hall, fx = h.fx || {};
        return `<p class="hint">${h.on === false ? `Closed (open it in Settings → ${esc(LT.hallName())}).` : ''}</p>
<fieldset class="hall-fx">
  <legend>🏐 Dodgeball</legend>
  <div class="row"><button type="button" class="btn" data-dodge="${h.dodge ? '' : '1'}">${h.dodge ? 'End the game' : 'Start dodgeball'}</button></div>
  <p class="hint">Everyone in the room is asked to play; those who say yes are split into Red and Blue, the rest watch until it's over. Hit and you're out; a dash or jump just as the ball gets to you catches it. Best of three.</p>
</fieldset>
<fieldset class="hall-fx">
  <legend>🏁 Super Nice Kart</legend>
  <div class="row wrap"><button type="button" class="btn" data-kart="${h.kart ? '' : '1'}">${h.kart ? 'Close the station’s race' : 'Open a race for the room'}</button>
    <label class="inline"><input name="kartLaps" type="number" min="1" max="9" step="1" value="3" style="width:3.5em"> laps</label>
    <label class="inline">starting on <select name="kartTrack"><option value="any">any track</option><option value="neon">Neon Loop</option><option value="sunset">Sunset Speedway</option><option value="frost">Frostbite Hairpins</option><option value="burger">Burger Boulevard</option><option value="crop">Crop Circle Raceway</option><option value="static">Static Peaks</option></select></label></div>
  <p class="hint">Opens the station’s race lobby: everyone in the room is invited, and it starts by itself after 20 seconds. Up to 8 race, one race after another, with a leaderboard and a vote on the next track between races, until the last one leaves; anyone can sit down for the next race or watch. Listeners can open their own from 🎮 Games.</p>
</fieldset>
<fieldset class="hall-fx">
  <legend>📺 ${esc(LT.tvName())} on the stage</legend>
  <div class="row wrap"><button type="button" class="btn${h.screen === 'tv' ? ' btn-primary' : ''}" data-tvstage="${h.screen === 'tv' ? '' : '1'}">${h.screen === 'tv' ? 'Back to what’s playing' : `Put ${esc(LT.tvName())} on the stage`}</button>
    <span class="hint">${h.screen === 'tv' ? (h.tvLive ? 'On now.' : `On as soon as ${esc(LT.tvName())} goes live.`) : h.tvLive ? `${esc(LT.tvName())} is live.` : `${esc(LT.tvName())} isn’t live right now (Settings → Video stream).`}</span></div>
  <p class="hint">Off air it takes the middle of the stage; live, the host's desk moves aside for it. Sound off: everyone keeps hearing the radio. (The same as Settings → ${esc(LT.hallName())} → the stage screen.)</p>
</fieldset>
${tvReqControls(S.tvReq)}
<fieldset class="hall-fx">
  <legend>🎥 The 2.5D camera</legend>
  <div class="row wrap"><button type="button" class="btn btn-sm" data-cam="stage">👀 Everyone look at the stage</button><button type="button" class="btn btn-sm" data-cam="outside">🛰 Station ID (out into space)</button></div>
  <p class="hint">For listeners seeing the room in 2.5D: their view goes there for a few seconds, then back to the whole room. Nobody's held there, and they can walk the whole time. The 2D room doesn't move.</p>
</fieldset>
<fieldset class="hall-fx">
  <legend>Stage effects <span class="hint">${h.fxNow ? '· now: ' + ['nothing', 'a glow', 'a party', 'a rave'][h.fxNow.level || 0] : ''}</span></legend>
  <div class="row wrap"><span class="hint">Set off now:</span>
    <button type="button" class="btn btn-sm" data-burst="fire">🔥 Fire</button><button type="button" class="btn btn-sm" data-burst="smoke">💨 Smoke</button>
    <button type="button" class="btn btn-sm" data-burst="confetti">🎊 Confetti</button><button type="button" class="btn btn-sm" data-burst="lasers">⚡ Lasers</button></div>
  <label>How wild <select name="fxMode">
    ${[['auto', 'Auto — with the music'], ['off', 'Off'], ['chill', 'Chill — slow spotlights'], ['party', 'Party — lasers, disco ball, haze'], ['rave', 'Rave — everything, fire on the beat']]
        .map(([v, n]) => `<option value="${v}"${(fx.mode || 'auto') === v ? ' selected' : ''}>${n}</option>`).join('')}
  </select></label>
  <div class="row wrap">${[['spots', 'Spotlights'], ['lasers', 'Lasers'], ['disco', 'Disco ball'], ['smoke', 'Smoke'], ['fire', 'Fire']]
        .map(([k, n]) => `<label class="chk"><input type="checkbox" name="fx_${k}"${fx[k] === false ? '' : ' checked'}> ${n}</label>`).join('')}</div>
  <label class="chk"><input type="checkbox" name="fx_crowd"${fx.crowd === false ? '' : ' checked'}> Listeners can set off 🔥 fire and 🎊 confetti (once every 30 s each)</label>
  <p class="hint"><b>Auto</b> is a party while music plays and nothing when it's quiet. Whatever you pick, it calms down to a glow while someone's talking on air.</p>
</fieldset>`;
    }
    /* Video requests (engine/tv-requests.js): on or off, how long and how many each; what's playing (skip it);
       what's waiting (play it now, or remove it); and the host's own link, any length or live. */
    const mmss = (sec) => { sec = Math.max(0, Math.round(sec || 0)); const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, x = sec % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };
    function tvReqControls(r) {
        if (!r) return '';
        return `<fieldset class="hall-fx">
  <legend>📥 ${esc(LT.tvName())} requests</legend>
  <div class="row wrap"><label class="chk"><input type="checkbox" name="tvr_on"${r.on ? ' checked' : ''}> Take video requests</label>
    <label class="inline">up to <input name="tvr_max" type="number" min="1" max="180" step="1" value="${Math.round(r.maxSec / 60)}" style="width:4.5em"> min</label>
    <label class="inline"><input name="tvr_per" type="number" min="1" max="10" step="1" value="${r.perPerson}" style="width:3.5em"> each</label></div>
  ${r.on && r.why ? `<p class="hint">${esc(r.why)}</p>` : ''}
  ${r.now ? `<div class="row wrap"><span>▶ <b>${esc(r.now.title)}</b> <span class="hint">${r.now.live ? 'live' : mmss(r.now.sec)} · ${esc(r.now.by)}</span></span><button type="button" class="btn btn-sm" data-tvr="skip">Skip</button></div>` : ''}
  ${(r.queue || []).map(q => `<div class="row wrap"><span>${esc(q.title)} <span class="hint">${mmss(q.sec)} · ${esc(q.by)}</span></span><button type="button" class="btn btn-sm" data-tvr="play" data-id="${esc(q.id)}">Play now</button><button type="button" class="btn btn-sm" data-tvr="remove" data-id="${esc(q.id)}">Remove</button></div>`).join('')}
  <div class="row wrap"><label class="chk"><input type="checkbox" name="tvr_bed"${!LT.tvBed || LT.tvBed.on ? ' checked' : ''}> On air, while one plays: waiting music on the radio</label></div>
  <div class="row wrap"><input name="tvr_url" placeholder="A YouTube link to put on now (any length, live streams too)" style="flex:1;min-width:12em"><button type="button" class="btn btn-sm" data-tvr="add">Put it on</button></div>
  <p class="hint">Listeners ask for YouTube videos (from the room's 📥 or the Requests window); each plays on ${esc(LT.tvName())} in ${esc(LT.hallName())}, everyone at the same moment, with its sound in the room. The radio and the 24/7 stream don't carry it: on air, the waiting music below fills in. Off air they play in turn; on air they wait here for you. Only while ${esc(LT.tvName())} itself isn't live; no live streams and nothing longer than the limit from listeners.</p>
</fieldset>`;
    }
    function bindHall(el) {
        el.addEventListener('change', (e) => {
            if (e.target.name === 'btSecs' || e.target.name === 'kartLaps' || e.target.name === 'kartTrack' || e.target.name === 'tvr_url') return;
            if (e.target.name === 'tvr_bed') return LT.tvBed && LT.tvBed.set(e.target.checked);
            if (/^tvr_/.test(e.target.name || '')) return UI.cmd('tvreq.set', { on: el.querySelector('[name="tvr_on"]').checked, maxMin: Number(el.querySelector('[name="tvr_max"]').value) || 10, perPerson: Number(el.querySelector('[name="tvr_per"]').value) || 3 });
            const fx = { mode: el.querySelector('[name="fxMode"]').value, crowd: el.querySelector('[name="fx_crowd"]').checked };
            for (const k of ['spots', 'lasers', 'disco', 'smoke', 'fire']) fx[k] = el.querySelector(`[name="fx_${k}"]`).checked;
            UI.cmd('hall.set', { fx });
        });
        el.addEventListener('click', (e) => {
            const b = e.target.closest('button');
            if (!b) return;
            if (b.dataset.burst) { UI.cmd('hall.fx', { k: b.dataset.burst }); LT.flash(b); }
            else if (b.dataset.cam) { UI.cmd('hall.cam', { shot: b.dataset.cam }); LT.flash(b); }
            else if (b.dataset.tvstage != null) UI.cmd('hall.set', { screen: b.dataset.tvstage ? 'tv' : 'song' });
            else if (b.dataset.tvr) {
                const k = b.dataset.tvr;
                if (k === 'add') { const i = el.querySelector('[name="tvr_url"]'); if (i && i.value.trim()) { UI.cmd('tvreq.add', { url: i.value.trim() }); i.value = ''; } }
                else UI.cmd('tvreq.' + k, { id: b.dataset.id || '' });
                LT.flash(b);
            }
            else if (b.dataset.kart != null) {
                const on = !!b.dataset.kart;
                UI.cmd('hall.kart', { on, laps: Number(el.querySelector('[name="kartLaps"]').value) || 3, track: el.querySelector('[name="kartTrack"]').value });
                b.dataset.kart = on ? '' : '1'; b.textContent = on ? 'Close the station’s race' : 'Open a race for the room';
            }
            else if (b.dataset.dodge != null) {
                const on = !!b.dataset.dodge;
                UI.cmd('hall.dodgeball', { on });
                b.dataset.dodge = on ? '' : '1'; b.textContent = on ? 'End the game' : 'Start dodgeball';
            }
        });
        document.getElementById('hallPeople').addEventListener('click', (e) => {
            const b = e.target.closest('button[data-hall]');
            if (!b) return;
            const [what, id] = [b.dataset.hall, b.dataset.id];
            if (what === 'kick') UI.cmd('hall.kick', { h: id });
            else if (what === 'ban') UI.cmd('hall.ban', { h: id, hours: Number(b.dataset.hours) || 24 });
            else if (what === 'unban') UI.cmd('hall.unban', { a: id });
        });
    }
    LT.hallPanel = function (S) {
        if (LT.tvBed) LT.tvBed.sync(S);                 // on air with a request playing: the waiting music (tv-bed.js)
        const el = document.getElementById('hallPanel');
        if (!el || !S || !S.hall) return;
        if (!el.dataset.bound) { el.dataset.bound = '1'; bindHall(el); }
        const count = document.getElementById('hallCount');
        if (count) count.textContent = S.hall.on === false ? 'closed' : S.hall.count ? S.hall.count + ' in it' : '';
        // Not while a menu or box in it has the focus (it would close under the pointer); the next update catches up.
        const html = hallControls(S), f = document.activeElement;
        // (Against what it last drew: the browser writes innerHTML back differently, so that never matches.)
        if (el._html !== html && !(f && el.contains(f) && /^(SELECT|INPUT)$/.test(f.tagName))) { el.innerHTML = html; el._html = html; }
        hallPeople(S);
    };

    /* Settings → Links: the groups of links listeners see on the listener page.
       They live in the station's extras.json, which the engine keeps and publishes once it has taken it over. */
    async function linksEditor(box) {
        let ex;
        try { ex = await LT.api('/api/extras'); } catch (e) { box.innerHTML = '<p class="hint">' + esc(e.message) + '</p>'; return; }
        const head = (ex) => ex.publishing ? '' : '<p class="hint"><b>Link the Neocities site</b> (Sharing &amp; tunnel → Keep a Neocities site up to date) so your links reach the site.</p>';
        if (!ex.extras) {
            box.innerHTML = head(ex) + '<p class="hint">Your links are still in the <code>extras.json</code> you upload to the site by hand. Take it over once, and from then on you edit the links here and the station publishes them (keep the rest of that file as it is; the station keeps it too).</p>' +
                (ex.from ? '<div class="row"><button type="button" class="btn btn-primary" id="lkImport">Take over ' + esc(ex.from.replace('https://', '')) + '</button></div>' : '');
            const b = $('#lkImport', box);
            if (b) b.onclick = async () => {
                b.disabled = true;
                try { await LT.api('/api/extras', { body: { import: true } }); linksEditor(box); }
                catch (e) { b.disabled = false; LT.toast(e.message, 'bad'); }
            };
            return;
        }
        let groups = JSON.parse(JSON.stringify(ex.extras.links || []));
        const read = () => [...box.querySelectorAll('.lk-g')].map(g => ({
            title: $('[data-f="gtitle"]', g).value,
            items: [...g.querySelectorAll('.lk-i')].map(i => ({ title: $('[data-f="title"]', i).value, url: $('[data-f="url"]', i).value, nsfw: $('[data-f="nsfw"]', i).checked }))
        }));
        const draw = () => {
            box.innerHTML = head(ex) + '<form id="lkForm" class="lk-ed">' + groups.map((g, gi) =>
                '<fieldset class="lk-g" data-g="' + gi + '"><div class="row"><input data-f="gtitle" placeholder="Group (Contact, Frens…)" value="' + esc(g.title || '') + '" style="flex:1">' +
                '<button type="button" class="btn btn-quiet" data-act="gup" title="Move the group up">↑</button><button type="button" class="btn btn-quiet" data-act="gdel" title="Remove the group">✕</button></div>' +
                (g.items || []).map((l, li) => '<div class="row lk-i" data-i="' + li + '"><input data-f="title" placeholder="Title" value="' + esc(l.title || '') + '" style="flex:1 1 9em">' +
                    '<input data-f="url" placeholder="https://…" value="' + esc(l.url || '') + '" style="flex:2 1 14em">' +
                    '<label class="chk" title="Marked NSFW"><input type="checkbox" data-f="nsfw"' + (l.nsfw ? ' checked' : '') + '> NSFW</label>' +
                    '<button type="button" class="btn btn-quiet" data-act="up" title="Move up">↑</button><button type="button" class="btn btn-quiet" data-act="del" title="Remove">✕</button></div>').join('') +
                '<button type="button" class="btn btn-quiet" data-act="add">+ Link</button></fieldset>').join('') +
                '<div class="row"><button type="button" class="btn" data-act="addg">+ Group</button><span style="flex:1"></span><button class="btn btn-primary">Save' + (ex.publishing ? ' and publish' : '') + '</button></div></form>';
        };
        draw();
        box.onclick = (e) => {
            const b = e.target.closest('[data-act]');
            if (!b) return;
            groups = read();
            const g = b.closest('.lk-g'), gi = g ? +g.dataset.g : -1, i = b.closest('.lk-i'), li = i ? +i.dataset.i : -1;
            const swap = (a, x) => { if (x > 0) [a[x - 1], a[x]] = [a[x], a[x - 1]]; };
            const act = b.dataset.act;
            if (act === 'add') groups[gi].items.push({ title: '', url: '' });
            if (act === 'del') groups[gi].items.splice(li, 1);
            if (act === 'up') swap(groups[gi].items, li);
            if (act === 'gup') swap(groups, gi);
            if (act === 'gdel' && (!groups[gi].items.length || confirm('Remove the group “' + (groups[gi].title || 'untitled') + '” and its links?'))) groups.splice(gi, 1);
            if (act === 'addg') groups.push({ title: '', items: [{ title: '', url: '' }] });
            draw();
            const f = $('#lkForm', box); if (f) f.dispatchEvent(new Event('input', { bubbles: true }));     // unsaved until Save
            if (act === 'add' || act === 'addg') { const last = [...box.querySelectorAll(act === 'add' ? '.lk-g[data-g="' + gi + '"] .lk-i [data-f="title"]' : '.lk-g [data-f="gtitle"]')].pop(); if (last) last.focus(); }
        };
        box.onsubmit = async (e) => {
            e.preventDefault();
            const links = read().map(g => ({ ...g, items: g.items.filter(l => l.title.trim() || l.url.trim()) }));
            try {
                ex = await LT.api('/api/extras', { body: { links } });
                groups = JSON.parse(JSON.stringify(ex.extras.links || []));
                draw();
                LT.toast(ex.publishing ? 'Links saved. Publishing to the site…' : 'Links saved.', 'ok');
            } catch (err) { LT.toast(err.message, 'bad'); }
        };
    }

    LT.Settings = {
        async open(S, keepOpen) {
            // Re-opening after a change: give the engine a beat to push the new state.
            if (keepOpen) { await new Promise(r => setTimeout(r, 200)); S = UI.state(); }
            const c = S.config, st = c.station, src = c.source, tn = S.tunnel || {};
            let recs = [];
            try { recs = await LT.api('/api/recordings'); } catch {}
            const pub = UI.publicBase();
            const tvc = c.tv || {}, tvs = S.tvStatus || {};
            const tunnelUp = tn.state === 'up';
            const pbc = (c.publish && c.publish.neocities) || {};
            const pb = { ...(S.publish || {}), on: !!pbc.hasKey, auto: pbc.auto !== false, dir: pbc.dir || 'selfcast', site: pbc.site || '' };
            UI.dialog(`
<h3>Settings</h3>
<p class="hint">Something not working? <button type="button" class="btn btn-sm" id="reportBtn">Report a problem</button></p>

<details class="set" ${src.host ? '' : 'open'}>
  <summary>Broadcast server <span class="hint">${src.host ? esc(src.host + ':' + src.port) : 'not set'}</span></summary>
  <form id="srcForm" class="form">
    <p class="hint">From your host's panel, under DJ, live or encoder settings. The password is kept only by the station and is never sent to a browser.</p>
    <label>Server type <select name="type">${Object.entries(TYPES).map(([k, v]) => `<option value="${k}"${src.type === k ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
    <div class="row wrap">
      <label class="grow">Server address <input name="host" value="${esc(src.host)}" placeholder="stream.example.com"></label>
      <label>Port <input name="port" type="number" value="${esc(src.port)}" style="width:6em"></label>
    </div>
    <div class="row wrap">
      <label class="grow">DJ name / username <input name="user" value="${esc(src.user)}" placeholder="optional for Shoutcast"></label>
      <label class="grow">Password <input name="password" type="password" autocomplete="new-password" placeholder="${src.hasPassword ? '•••••• saved — leave blank to keep' : ''}"></label>
    </div>
    <div class="row wrap">
      <label data-only="icecast">Mount <input name="mount" value="${esc(src.mount)}"></label>
      <label data-only="shoutcast2">Stream ID <input name="sid" type="number" value="${esc(src.sid)}" style="width:5em"></label>
      <label>Quality <select name="bitrate">${[64, 96, 128, 192, 256, 320].map(b => `<option${+src.bitrate === b ? ' selected' : ''}>${b}</option>`).join('')}</select> kbps</label>
      <label class="chk"><input type="checkbox" name="public"${src.public ? ' checked' : ''}> List in public directories</label>
    </div>
    <label>Between shows <select name="autodjPlay">${[['auto', 'Automatic: the station on Icecast, the panel on Shoutcast'], ['station', 'The station plays its own music (MP3s from Music folders)'], ['panel', "The hosting panel's AutoDJ"]].map(([v, t]) => `<option value="${v}"${((c.autodj && c.autodj.play) || 'auto') === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
    <p class="hint">When the station plays its own music, it streams MP3 files from your music folders between shows, and a show takes over without a gap. With no MP3s to play, the listener page says the station is offline.</p>
    <details class="sub"${src.panelApi ? ' open' : ''}><summary>AutoDJ song &amp; listener count <span class="hint">${src.panelApi ? 'linked' : 'optional'}</span></summary>
      <p class="hint">Many hosting panels publish what AutoDJ is playing and how many are listening. Panels like yesstreaming's do, at your panel address followed by <code>/api/v2</code>. (Icecast's own listener count needs nothing here.)</p>
      <div class="row wrap">
        <label class="grow">Panel API <input name="panelApi" value="${esc(src.panelApi || '')}" placeholder="https://panel.example.com:3650/api/v2"></label>
        <label>Server # <input name="panelServer" type="number" min="1" value="${esc(src.panelServer || 1)}" style="width:5em"></label>
      </div>
      ${!src.panelApi && /yesstreaming\.net$/i.test(src.host || '') ? `<button type="button" class="btn btn-sm" id="panelGuess">Use https://${esc(src.host)}:3650/api/v2</button>` : ''}
      <h4>⏭ Listeners vote to skip</h4>
      <p class="hint">Listeners can vote an AutoDJ song off: when more than half of the people listening vote, the station presses the panel's <b>Next Track</b> for AutoDJ. It works while the station is running. Every skipped song is listed below, so you can take the bad ones out of the playlist. It needs your panel login (kept only by the station; a login with a two-step code won't work).</p>
      <label class="chk"><input type="checkbox" name="skipsOn"${c.skips && c.skips.on ? ' checked' : ''}> Let listeners vote to skip AutoDJ songs</label>
      <div class="row wrap">
        <label class="chk"><input type="checkbox" name="silenceOn"${!(c.skips && c.skips.silence && c.skips.silence.on === false) ? ' checked' : ''}> Skip dead air: when the AutoDJ is totally silent for more than</label>
        <label class="inline"><input name="silenceSecs" type="number" min="5" max="60" value="${esc((c.skips && c.skips.silence && c.skips.silence.seconds) || 11)}" style="width:4em"> seconds, press Next Track</label>
      </div>
      <p class="hint">Listens to the station's own stream while the AutoDJ is on and nobody is live (it isn't counted as a listener), then waits 30 s before it would skip again. Uses the same panel login.</p>
      <div class="row wrap">
        <label class="grow">Panel username <input name="panelUser" autocomplete="off" value="${esc(src.panelUser || '')}"></label>
        <label class="grow">Panel password <input name="panelPassword" type="password" autocomplete="new-password" placeholder="${src.hasPanelPassword ? 'saved — type to change' : 'not set'}"></label>
      </div>
      <button type="button" class="btn btn-sm" id="skipTest">Save &amp; test the panel login</button> <span class="hint">Signs in and finds AutoDJ; skips nothing.</span>
      <pre id="skipResult" class="result" hidden></pre>
      <div id="skipList"><p class="hint">Loading skipped songs…</p></div>
    </details>
    <div class="row wrap"><button class="btn btn-primary">Save</button><button type="button" class="btn" id="srcTest">Save &amp; test connection</button></div>
    <pre id="srcResult" class="result" hidden></pre>
    <p class="hint">Testing connects for a moment and hangs up. On some servers AutoDJ listeners hear a short blip.
    ${src.sourcePort ? `Last working: port ${src.sourcePort}${src.loginStyle === 'userpass' ? ', DJ login' : ''}.` : ''}</p>
  </form>
</details>

<details class="set">
  <summary>Station</summary>
  <form id="stForm" class="form">
    <div class="row wrap">
      <label class="grow">Station name <input name="name" value="${esc(st.name)}" maxlength="60"></label>
      <label class="grow">Your on-air name <input name="hostName" value="${esc(st.hostName || 'Host')}" maxlength="32"></label>
    </div>
    <p class="hint">Your on-air name is what chat and the live light show when you go live from this PC.</p>
    <label>Tagline <input name="tagline" value="${esc(st.tagline)}" maxlength="120"></label>
    <label>Listen URL <input name="listenUrl" value="${esc(st.listenUrl)}" placeholder="https://stream.example.com:8000/live"></label>
    <p class="hint">What the listener page plays. Your host's bandwidth serves listeners, not the station.</p>
    <label>Off-air chat — Chattable room <input name="chattable" value="${esc(st.chattable || '')}" placeholder="myroom"></label>
    <p class="hint">While nobody is live, the listener page shows this Chattable room instead of the station chat. The name after <code>?chat=</code> in your Chattable link.</p>
    <label class="chk"><input type="checkbox" name="toChattable"${c.chat.toChattable && c.chat.toChattable.on ? ' checked' : ''}> During shows, copy the live chat into this room — one post a minute, as “SelfCast Studio” (off air too: ${esc(LT.hallName())} uses the station chat whenever the station is on)</label>
    <p class="hint">The studio window does the posting, so keep it open. Anything you hide within a minute is never copied.${LT.chatBridge && LT.chatBridge.status().lastAt ? ' Last copied ' + new Date(LT.chatBridge.status().lastAt).toLocaleTimeString() + '.' : ''}${LT.chatBridge && LT.chatBridge.status().error ? ' <b>Last try failed:</b> ' + esc(LT.chatBridge.status().error) : ''}</p>
    <div class="row wrap">
      <label class="grow">Website <input name="url" value="${esc(st.url)}"></label>
      <label>Genre <input name="genre" value="${esc(st.genre)}"></label>
    </div>
    <div class="row wrap">
      <label>Live light <input type="color" name="accent" value="${esc(st.accent)}"></label>
      <label>AutoDJ light <input type="color" name="autoAccent" value="${esc(st.autoAccent)}"></label>
      <label>Look <select name="look">${[['classic', 'Classic (your colours)'], ['teletext', 'Teletext'], ['msdos', 'MS-DOS'], ['win95', 'Windows 95'], ['amber', 'Amber Terminal'], ['comic', 'Comic Strip']]
        .map(([v, n]) => `<option value="${v}"${(st.look || 'classic') === v ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
    </div>
    <div class="row wrap"><button class="btn btn-primary">Save</button>${LT.firstRun ? '<button type="button" class="btn" id="firstRunAgain">Welcome page: site, chat, video, music, network…</button>' : ''}</div>
  </form>
</details>

<details class="set">
  <summary>Requests <span class="hint">${c.requests.enabled ? 'on' : 'off'}</span></summary>
  <form id="reqForm" class="form">
    <label class="chk"><input type="checkbox" name="enabled"${c.requests.enabled ? ' checked' : ''}> Listeners can request songs</label>
    <label class="chk"><input type="checkbox" name="fromLibrary"${c.requests.fromLibrary ? ' checked' : ''}> They search your music and pick — picks go straight to the bottom of the queue</label>
    <label class="chk"><input type="checkbox" name="freeText"${c.requests.freeText ? ' checked' : ''}> Anything not in the library becomes a request slot you can fill</label>
    <label class="chk"><input type="checkbox" name="autodj"${c.requests.autodj ? ' checked' : ''}> While nobody is live, requests go to the AutoDJ (needs the panel linked under Broadcast server)</label>
    <label>Most waiting requests per listener <input name="maxPerListener" type="number" min="1" max="10" value="${esc(c.requests.maxPerListener)}" style="width:5em"></label>
    <div class="row"><button class="btn btn-primary">Save</button></div>
  </form>
</details>

<details class="set">
  <summary>Alerts <span class="hint">${c.alerts && c.alerts.ntfyTopic ? 'ntfy on' : 'off'}</span></summary>
  <form id="alertsForm" class="form">
    <p class="hint">Press <b>📣 Ping</b> when you want people told you're live. Nothing is ever sent by itself.</p>
    <label>Tapping an alert opens <input name="url" type="url" placeholder="${esc(c.station.url || 'https://your-site.example')}" value="${esc((c.alerts && c.alerts.url) || '')}"></label>
    <p class="hint">Leave empty to use the station site (Settings → Station).</p>
    <label>ntfy topic <input name="ntfyTopic" maxlength="64" placeholder="mystation-live" value="${esc((c.alerts && c.alerts.ntfyTopic) || '')}"></label>
    <label>ntfy server <input name="ntfyServer" placeholder="https://ntfy.sh" value="${esc((c.alerts && c.alerts.ntfyServer) || 'https://ntfy.sh')}"></label>
    <p class="hint">With a topic set, every ping also goes to <a href="https://ntfy.sh" target="_blank" rel="noopener">ntfy</a>: people install the free ntfy app (Android, iPhone, desktop) and subscribe to the topic. Topics on ntfy.sh are public — pick a name nobody would guess, or anyone could post to it.</p>
    <div class="row"><button class="btn btn-primary">Save</button></div>
  </form>
</details>

<details class="set">
  <summary>${esc(LT.hallName())} <span class="hint">${S.hall && S.hall.on === false ? 'closed' : 'open' + (S.hall && S.hall.count ? ' · ' + S.hall.count + ' in it' : '')}</span></summary>
  <form id="hallForm" class="form">
    <label>The room's name <input name="hallName" maxlength="40" value="${esc(st.hallName || '')}" placeholder="The Hall" style="width:16em"></label>
    <p class="hint"><b>${esc(LT.hallName())}</b> (🕺 on your listener page) is a little pixel room: listeners pick a look, walk around and dance while the station plays, and what they say comes out of their character's mouth. It runs through the station's engine. Their messages are your station chat, so you see them here and can hide them, and off air they are copied to your Chattable room if copying is on (Station settings).</p>
    <label class="chk"><input type="checkbox" name="on"${S.hall && S.hall.on === false ? '' : ' checked'}> Open — closing it sends everyone in it back out</label>
    <label>Up to <input name="cap" type="number" min="2" max="100" value="${(S.hall && S.hall.cap) || 40}" style="width:5em"> people at once</label>
    <label>The screen on the stage shows <select name="screen">
      <option value="song"${S.hall && S.hall.screen === 'tv' ? '' : ' selected'}>what's playing</option>
      <option value="tv"${S.hall && S.hall.screen === 'tv' ? ' selected' : ''}>${esc(LT.tvName())} while it's on (what's playing otherwise)</option>
    </select></label>
    <p class="hint">${esc(LT.tvName())} plays on the screen with its sound off; everyone keeps hearing the radio.</p>
    <label>Your name tag <input name="tag" maxlength="40" value="${esc((S.hall && S.hall.tag) || '')}" placeholder="${esc(st.hostName || 'Host')}" style="width:14em"></label>
    <p class="hint">When you type in chat while you're not live, your head pops up in a corner of the room with this name under it (it scrolls if it's long). Live, you talk from your desk on the stage.</p>
    <label class="chk"><input type="checkbox" name="introOn"${S.hall && S.hall.intro && S.hall.intro.on === false ? '' : ' checked'}> Count down before going live: <input name="introSecs" type="number" min="3" max="30" value="${(S.hall && S.hall.intro && S.hall.intro.secs) || 8}" style="width:4em"> seconds</label>
    <p class="hint">Go live starts the countdown (tap it again to call it off) and you're on air at zero. In the room, smoke covers the stage, your desk appears and you walk out and sit down just as you go live.</p>
    <p class="hint">It steps aside by itself if the station gets busy (people keep walking, just less smoothly), so it can't slow the show down.</p>
    <label>Room delay <input name="delay" type="number" min="0" max="30" step="0.5" value="${(S.hall && S.hall.delay) || 0}" style="width:4.5em"> seconds</label>
    <p class="hint">Listeners hear the show a few seconds after you say it (the stream server and their player hold some back). The room waits this long before it shows you going live, you talking, the speakers and the callers' boxes, so what people see matches what they hear. To measure it: listen to the station on your phone, say "now" into the mic, and count until you hear it. Each listener's own player adds or takes off what it holds back more or less than usual, so someone further behind sees it later too. 0 shows everything straight away, for everyone.</p>
    <div class="row"><button class="btn btn-primary">Save</button></div>
    <p class="hint">Dodgeball, the stage effects and who's in the room (Kick / Ban) are in the <b>${esc(LT.hallName())}</b> panel on the Studio's front page.</p>
  </form>
</details>

<details class="set">
  <summary>Video stream (YouTube) <span class="hint">${tvc.on ? (tvs.live ? '● live' : tvc.mode === 'off' ? 'off' : 'watching') : 'off'}</span></summary>
  <form id="tvForm" class="form">
    <label>The channel's name <input name="tvName" maxlength="40" value="${esc(st.tvName || '')}" placeholder="${esc((st.name || 'Station') + ' TV')}" style="width:16em"></label>
    <p class="hint">While your YouTube video stream (${esc(LT.tvName())}) is live, listener pages show a pulsing <b>📺 Stream</b> button that opens it. It disappears when the stream ends.</p>
    <label class="chk"><input type="checkbox" name="on"${tvc.on ? ' checked' : ''}> Show the Stream button when it is live</label>
    <label>YouTube channel <input name="channel" value="${esc(tvc.channel || '')}" placeholder="@yourchannel"></label>
    <label>The show's title contains <input name="match" value="${esc(tvc.match || '')}" placeholder="any live stream"></label>
    <p class="hint">The channel's Live tab is checked every minute. Leave it empty and any live stream counts; with a word, only a live stream with it in its title does (so a 24/7 radio stream on the same channel doesn't). Several words: separate them with commas.</p>
    <label>How to tell <select name="mode">
      <option value="auto"${tvc.mode !== 'live' && tvc.mode !== 'off' ? ' selected' : ''}>Automatically, from the channel</option>
      <option value="live"${tvc.mode === 'live' ? ' selected' : ''}>Live now — use this link</option>
      <option value="off"${tvc.mode === 'off' ? ' selected' : ''}>Off for now</option>
    </select></label>
    <label data-tvurl>The stream's link <input name="url" value="${esc(tvc.url || '')}" placeholder="https://youtube.com/live/…"></label>
    <p class="hint">${tvs.live ? `Live now: <b>${esc(tvs.title || tvs.videoId)}</b>` : tvc.on ? 'Not live right now.' : ''}${tvs.error ? ' <b>Last check:</b> ' + esc(tvs.error) : ''} Embedding must be allowed on the stream in YouTube Studio.</p>
    <div class="row"><button class="btn btn-primary">Save</button></div>
  </form>
</details>

<details class="set">
  <summary>Voicemail <span class="hint">${c.voicemail && c.voicemail.enabled !== false ? 'on' : 'off'}</span></summary>
  <form id="vmForm" class="form">
    <label class="chk"><input type="checkbox" name="enabled"${!c.voicemail || c.voicemail.enabled !== false ? ' checked' : ''}> Listeners can leave voicemail (up to 5 minutes), live or not</label>
    <label>Most messages per listener per hour <input name="perHour" type="number" min="1" max="30" value="${esc((c.voicemail && c.voicemail.perHour) || 3)}" style="width:5em"></label>
    <p class="hint">Messages are held in quarantine, then rebuilt: the studio decodes them in an isolated sandbox and writes a brand-new MP3; the original is deleted. Anything that is not real audio is thrown away. If ClamAV is installed on this PC, files are scanned too. Only you and your DJs can listen.</p>
    <div class="row"><button class="btn btn-primary">Save</button></div>
  </form>
</details>

<details class="set">
  <summary>Music folders <span class="hint">${S.library ? S.library.count + ' tracks' : ''}</span></summary>
  <form id="musForm" class="form">
    <label>One folder per line <textarea name="folders" rows="4" placeholder="C:\\Users\\you\\Music">${esc(c.music.folders.join('\n'))}</textarea></label>
    <p class="hint">Nothing is copied. Files are read where they are.</p>
    <div class="row"><button class="btn btn-primary">Save &amp; scan</button></div>
  </form>
</details>

<details class="set" data-sec="djs">
  <summary>DJs who can go live remotely <span class="hint">${c.djs.length}</span></summary>
  <ul class="list" id="djList">${c.djs.map(d => `<li data-user="${esc(d.user)}"><span class="tag" style="background:${esc(d.color)}"></span><div class="li-main"><b>${esc(d.name)}</b> <span class="hint">${esc(d.user)}</span></div><div class="li-acts"><button class="btn btn-sm btn-drop" data-rmdj>Remove</button></div></li>`).join('') || '<li class="empty">Nobody yet. Add someone below.</li>'}</ul>
  <form id="djForm" class="form">
    <div class="row wrap">
      <label>Username <input name="user" required pattern="[A-Za-z0-9_.\\-]{2,32}"></label>
      <label>Display name <input name="name"></label>
      <label>Password <input name="password" type="password" autocomplete="new-password" minlength="6"></label>
      <label>Colour <input type="color" name="color" value="#ffb347"></label>
    </div>
    <div class="row"><button class="btn btn-primary">Add / update DJ</button></div>
    <p class="hint">They open <b>${esc(pub)}/console</b> and log in.</p>
  </form>
</details>

<details class="set" ${tunnelUp ? '' : 'open'}>
  <summary>Sharing &amp; tunnel <span class="hint">${esc(tn.state || 'off')}</span></summary>
  <div class="form">
    <p>${tunnelUp ? `Public address: <b>${esc(tn.url)}</b>` : tn.state === 'missing' ? 'The tunnel helper (cloudflared) is not installed yet.' : tn.error ? esc(tn.error) : 'The tunnel is off, so only this PC can reach the station.'}</p>
    ${tn.binary ? '' : '<button class="btn btn-primary" id="tnInstall">Download tunnel helper (Cloudflare, ~40 MB)</button>'}
    <form id="tnForm" class="form">
      <label>Mode <select name="mode">
        <option value="quick"${c.tunnel.mode === 'quick' ? ' selected' : ''}>Quick — no account, new address every start</option>
        <option value="named"${c.tunnel.mode === 'named' ? ' selected' : ''}>Permanent — free Cloudflare account</option>
        <option value="off"${c.tunnel.mode === 'off' ? ' selected' : ''}>Off</option>
      </select></label>
      <div data-named>
        <label>Tunnel token <input name="token" type="password" placeholder="${c.tunnel.hasToken ? '•••••• saved' : 'from Zero Trust → Tunnels'}"></label>
        <label>Its public address <input name="publicUrl" value="${esc(c.tunnel.publicUrl)}" placeholder="https://live.yoursite.com"></label>
        <p class="hint">In the Cloudflare dashboard, point the tunnel's public hostname at <code>http://127.0.0.1:7701</code>.</p>
      </div>
      <div class="row"><button class="btn">Apply</button></div>
    </form>
    <h4>Links</h4>
    <label>Listener page <input readonly value="${esc(pub)}/"></label>
    <label>DJ console <input readonly value="${esc(pub)}/console"></label>
    <label>Embed on your site <textarea readonly rows="3">&lt;iframe src="${esc(pub)}/embed" style="width:100%;max-width:440px;height:600px;border:0;border-radius:12px" allow="microphone; autoplay"&gt;&lt;/iframe&gt;</textarea></label>
    <label>Just the compact player <textarea readonly rows="2">&lt;iframe src="${esc(pub)}/embed?compact=1" style="width:100%;max-width:440px;height:96px;border:0" allow="autoplay"&gt;&lt;/iframe&gt;</textarea></label>
    <h4>A listener page that works with the station off</h4>
    <p class="hint">The embed above comes from the station, so it disappears when the station is off. This file is the same page, self-contained:
    host it anywhere (your Neocities site, for one). Off air it talks to your hosting panel and Chattable directly;
    when you go live it joins the studio by itself.${(/^https:/.test(pub) && c.tunnel.mode === 'named') || pb.on ? '' : ' <b>Set up the permanent tunnel first, or link a Neocities site below</b> — a quick-tunnel address changes every start, and the file would lose track of the studio.'}</p>
    <a class="btn btn-primary" href="/api/export/listener?engine=${encodeURIComponent(/^https:/.test(pub) ? pub : '')}" download="listen.html">Download listen.html</a>
    <h4>Keep a Neocities site up to date</h4>
    <p class="hint">Every time the engine starts (or the tunnel gets a new address) it uploads a small
    <code>${esc(pb.dir)}/</code> folder to your site: where the studio is right now, and the listener tools that match
    this version. Pages on the site read it, so they always find the studio — no permanent tunnel needed.
    When you close the engine it tells them the studio is off.</p>
    ${pb.on
        ? `<p>Linked to <b>${esc(pb.site || 'your site')}</b>${pb.site ? ` — page: <a href="https://${esc(pb.site)}.neocities.org/${esc(pb.dir)}/" target="_blank" rel="noopener">${esc(pb.site)}.neocities.org/${esc(pb.dir)}/</a>` : ''}.
           <span class="hint">${pb.state === 'busy' ? 'Uploading…' : pb.state === 'error' ? 'Last upload failed: ' + esc(pb.error) : pb.at ? 'Last update ' + new Date(pb.at).toLocaleTimeString() + (pb.engine ? ' (studio reachable)' : ' (studio marked off)') : 'Not uploaded yet.'}</span></p>`
        : ''}
    <form id="pubForm" class="form">
      <label>Neocities API key <input name="key" type="password" autocomplete="off" placeholder="${pb.on ? '•••••• saved' : 'neocities.org → Settings → your site → API key'}"></label>
      <label>Folder on the site <input name="dir" value="${esc(pb.dir)}" style="width:10em"></label>
      <label class="chk"><input type="checkbox" name="auto"${pb.auto ? ' checked' : ''}> Update automatically (start, new address, shutdown)</label>
      <div class="row">
        <button class="btn btn-primary">${pb.on ? 'Save' : 'Link site'}</button>
        ${pb.on ? '<button type="button" class="btn" id="pubNow">Publish now</button><button type="button" class="btn btn-quiet" id="pubForget">Forget key</button>' : ''}
      </div>
    </form>
    <p class="hint">The key can change any file on that site, so it is kept only in the station's <code>data/config.json</code> and used only from there.</p>
    <p class="hint">Live status as JSON for your own code: <code>${esc(pub)}/api/status</code></p>
  </div>
</details>

<details class="set" id="netSet">
  <summary>Network <span class="hint">${esc(((S.config && S.config.network && S.config.network.listing) || 'private').replace(/^./, c => c.toUpperCase()))}</span></summary>
  <div id="netBox" class="form"><p class="hint">Loading…</p></div>
</details>

<details class="set" id="updSet">
  <summary>Updates <span class="hint">new versions of SelfCast Studio</span></summary>
  <div id="updBox" class="form"><p class="hint">Loading…</p></div>
</details>

<details class="set" id="socialSet">
  <summary>Social media <span class="hint">📢 Blast</span></summary>
  <div id="socialBox" class="form"><p class="hint">Loading…</p></div>
</details>

<details class="set">
  <summary>Links <span class="hint">the Links on the listener page</span></summary>
  <div id="lkBox" class="form"><p class="hint">Loading…</p></div>
</details>

<details class="set">
  <summary>Recordings <span class="hint">${recs.length}</span></summary>
  <p class="hint">Every show is recorded from the moment you go live until you end it. Press <b>Rec</b> to record off air too.</p>
  <p class="hint">Each show is an MP3 exactly as it went out, plus a <code>.labels.txt</code> of your ✂ clip markers and the songs that played — in Audacity use File → Import → Labels. Shows you were live for also get <code>.songs.json</code> and <code>.songs.txt</code>: every song, request, voicemail and Tracks play, timed to the recording, for chapters and transcripts.</p>
  <ul class="list">${recs.slice(0, 30).map(r => `<li><div class="li-main"><a href="/recordings/${encodeURIComponent(r.file)}">${esc(r.file)}</a><div class="li-sub">${(r.size / 1048576).toFixed(1)} MB${r.labels ? ` · <a href="/recordings/${encodeURIComponent(r.file.replace(/\.mp3$/, '.labels.txt'))}">labels</a>` : ''}${r.songs ? ` · songs <a href="/recordings/${encodeURIComponent(r.file.replace(/\.mp3$/, '.songs.json'))}">json</a> <a href="/recordings/${encodeURIComponent(r.file.replace(/\.mp3$/, '.songs.txt'))}">txt</a>` : ''}</div></div></li>`).join('') || '<li class="empty">Nothing recorded yet.</li>'}</ul>
</details>

<div class="row"><button class="btn" data-close>Close</button></div>`);

            linksEditor($('#lkBox'));
            $('#reportBtn').addEventListener('click', reportProblem);
            if (LT.Social) LT.Social.settings($('#socialBox'));
            if (LT.Network) LT.Network.settings($('#netBox'));
            if (LT.Updates) $('#updSet').addEventListener('toggle', (e) => { if (e.target.open) LT.Updates.settings($('#updBox')); });
            const srcForm = $('#srcForm');
            const showType = () => {
                srcForm.querySelectorAll('[data-only]').forEach(el => { el.hidden = el.dataset.only !== srcForm.type.value; });
            };
            srcForm.type.addEventListener('change', showType); showType();
            const sendSource = () => UI.cmd('station.update', { source: {
                type: srcForm.type.value, host: srcForm.host.value, port: +srcForm.port.value, user: srcForm.user.value,
                password: srcForm.password.value, mount: srcForm.mount.value, sid: +srcForm.sid.value,
                bitrate: +srcForm.bitrate.value, public: srcForm.public.checked,
                panelApi: srcForm.panelApi.value.trim(), panelServer: +srcForm.panelServer.value || 1,
                panelUser: srcForm.panelUser.value.trim(), panelPassword: srcForm.panelPassword.value
            }, autodj: { play: srcForm.autodjPlay.value }, skips: { on: srcForm.skipsOn.checked, silence: { on: srcForm.silenceOn.checked, seconds: +srcForm.silenceSecs.value || 11 } } });
            srcForm.addEventListener('submit', (e) => {
                e.preventDefault(); sendSource();
                srcForm.password.value = ''; srcForm.panelPassword.value = '';
                LT.flash(e.submitter || srcForm.querySelector('.btn-primary'));
                LT.toast('Broadcast server saved', 'ok');
            });
            // Skipped songs: the ones listeners voted off, most-skipped first.
            const showSkipped = (list) => {
                $('#skipList').innerHTML = list.length
                    ? '<p class="hint">Skipped by listeners or for dead air — most often first:</p><ul class="list">' + list.map(f => `<li><div class="li-main">${esc([f.artist, f.title].filter(Boolean).join(' — ') || 'Song #' + f.musicId)}<div class="li-sub">${[f.skips ? `skipped ${f.skips}× (last vote: ${f.votes} of ${f.listeners} listening)` : '', f.silence ? `dead air ${f.silence}×` : ''].filter(Boolean).join(' · ')} · last ${esc(new Date(f.last).toLocaleString())}</div></div><button type="button" class="btn btn-sm" data-forget="${esc(String(f.musicId))}" title="Take it off this list (after you've dealt with it in the panel)">Forget</button></li>`).join('') + '</ul>'
                    : '<p class="hint">No songs skipped yet.</p>';
            };
            LT.api('/api/skips').then(r => showSkipped(r.skipped || [])).catch(() => { $('#skipList').innerHTML = ''; });
            $('#skipList').addEventListener('click', async (e) => {
                const b = e.target.closest('[data-forget]'); if (!b) return;
                const r = await LT.api('/api/skips/forget', { body: { key: b.dataset.forget } }).catch(() => null);
                if (r) showSkipped(r.skipped || []);
            });
            $('#skipTest').addEventListener('click', async () => {
                sendSource(); srcForm.panelPassword.value = '';
                UI.markClean();
                const out = $('#skipResult');
                out.hidden = false; out.textContent = 'Signing in to the panel…'; out.className = 'result';
                await new Promise(r => setTimeout(r, 300));
                const r = await LT.api('/api/skips/test', { method: 'POST' }).catch(e => ({ ok: false, error: e.message }));
                out.className = 'result ' + (r.ok ? 'ok' : 'bad');
                out.textContent = r.ok ? `Signed in. Found ${r.autodj}${r.onAir ? ' (on air now)' : ''}. Skipping will work.` : 'Could not: ' + r.error;
            });
            const guess = $('#panelGuess');
            if (guess) guess.addEventListener('click', () => {
                srcForm.panelApi.value = `https://${srcForm.host.value.trim()}:3650/api/v2`;
                srcForm.panelApi.dispatchEvent(new Event('input', { bubbles: true }));
                guess.remove();
            });
            $('#srcTest').addEventListener('click', async () => {
                sendSource();
                UI.markClean();
                const out = $('#srcResult');
                out.hidden = false; out.textContent = 'Testing…'; out.className = 'result';
                await new Promise(r => setTimeout(r, 300));
                const r = await LT.api('/api/source/test', { method: 'POST' });
                out.className = 'result ' + (r.ok ? 'ok' : 'bad');
                out.textContent = r.ok ? `Connected. Port ${r.port}${r.style === 'userpass' ? ', logged in as DJ' : ''}. You are ready to go live.` : 'Could not connect:\n' + r.error;
            });

            $('#stForm').addEventListener('submit', (e) => {
                e.preventDefault();
                const f = e.target;
                UI.cmd('station.update', { station: {
                    name: f.name.value, hostName: f.hostName.value, tagline: f.tagline.value, listenUrl: f.listenUrl.value, url: f.url.value,
                    genre: f.genre.value, accent: f.accent.value, autoAccent: f.autoAccent.value, look: f.look.value,
                    chattable: f.chattable.value.trim().replace(/^.*[?&]chat=/, '').replace(/[^\w-].*$/, '')
                }, chat: { toChattable: { on: f.toChattable.checked } } });
                LT.flash(e.submitter || f.querySelector('.btn-primary'));
                LT.toast('Station saved', 'ok');
            });

            if ($('#firstRunAgain')) $('#firstRunAgain').addEventListener('click', () => {
                // Settings is a modal dialog, drawn above everything: close it so the welcome page shows.
                const dlg = $('#firstRunAgain').closest('dialog');
                if (dlg && dlg.open) dlg.close();
                LT.firstRun.maybe(true);
            });

            $('#hallForm').addEventListener('submit', (e) => {
                e.preventDefault();
                const f = e.target;
                UI.cmd('station.update', { station: { hallName: f.hallName.value.trim() } });
                UI.cmd('hall.set', { on: f.on.checked, cap: Number(f.cap.value), screen: f.screen.value, tag: f.tag.value, delay: Number(f.delay.value) || 0, intro: { on: f.introOn.checked, secs: Number(f.introSecs.value) } });
                LT.flash(e.submitter || f.querySelector('.btn-primary'));
                const room = f.hallName.value.trim() || 'The Hall';
                LT.toast(f.on.checked ? room + ' is open.' : room + ' is closed.', 'ok');
            });
            $('#alertsForm').addEventListener('submit', (e) => {
                e.preventDefault();
                const f = e.target;
                UI.cmd('station.update', { alerts: { url: f.url.value.trim(), ntfyTopic: f.ntfyTopic.value.trim(), ntfyServer: f.ntfyServer.value.trim() } });
                LT.flash(e.submitter || f.querySelector('.btn-primary'));
                LT.toast('Alert settings saved', 'ok');
            });

            const tvForm = $('#tvForm');
            const tvUrlRow = () => { tvForm.querySelector('[data-tvurl]').hidden = tvForm.mode.value !== 'live'; };
            tvForm.mode.addEventListener('change', tvUrlRow); tvUrlRow();
            tvForm.addEventListener('submit', (e) => {
                e.preventDefault();
                const f = e.target;
                UI.cmd('station.update', { station: { tvName: f.tvName.value.trim() } });
                UI.cmd('tv.set', { on: f.on.checked, channel: f.channel.value.trim(), match: f.match.value.trim(), mode: f.mode.value, url: f.url.value.trim() });
                LT.flash(e.submitter || f.querySelector('.btn-primary'));
                LT.toast(f.on.checked ? 'Video stream settings saved — checking now.' : 'Stream button off.', 'ok');
            });

            $('#vmForm').addEventListener('submit', (e) => {
                e.preventDefault();
                const f = e.target;
                UI.cmd('station.update', { voicemail: { enabled: f.enabled.checked, perHour: +f.perHour.value } });
                LT.flash(e.submitter || f.querySelector('.btn-primary'));
                LT.toast('Voicemail settings saved', 'ok');
            });

            $('#reqForm').addEventListener('submit', (e) => {
                e.preventDefault();
                const f = e.target;
                UI.cmd('station.update', { requests: {
                    enabled: f.enabled.checked, fromLibrary: f.fromLibrary.checked, freeText: f.freeText.checked, autodj: f.autodj.checked, maxPerListener: +f.maxPerListener.value
                } });
                LT.flash(e.submitter || f.querySelector('.btn-primary'));
                LT.toast('Request settings saved', 'ok');
            });

            $('#musForm').addEventListener('submit', async (e) => {
                e.preventDefault();
                const btn = e.submitter || e.target.querySelector('.btn-primary');
                try {
                    const r = await LT.api('/api/music/folders', { body: { folders: e.target.folders.value.split(/\r?\n/) } });
                    e.target.folders.value = r.folders.join('\n');
                    if (r.rejected) { LT.flash(btn, 'Check paths', false); LT.toast(`${r.rejected} folder(s) not found — check the path. The rest are saved.`, 'warn'); }
                    else { LT.flash(btn, 'Saved ✓'); LT.toast(`Saved ${r.folders.length} folder(s). Scanning your music…`, 'ok'); }
                    setTimeout(async () => {
                        try { const lib = await LT.api('/api/library?q='); LT.toast(`Library: ${lib.info.count} tracks`, 'ok'); } catch {}
                    }, 2500);
                } catch (err) { LT.flash(btn, 'Failed', false); LT.toast(err.message, 'bad'); }
            });

            $('#djForm').addEventListener('submit', async (e) => {
                e.preventDefault();
                const f = e.target;
                try {
                    const d = await LT.api('/api/djs', { body: { user: f.user.value, name: f.name.value, password: f.password.value, color: f.color.value } });
                    UI.markClean();
                    await LT.Settings.open(UI.state(), 'djs');
                    LT.toast(`${d.name} can now log in as “${d.user}”`, 'ok');
                } catch (err) { LT.toast(err.message, 'bad'); }
            });
            $('#djList').addEventListener('click', async (e) => {
                const b = e.target.closest('[data-rmdj]'); if (!b) return;
                const user = b.closest('li').dataset.user;
                if (!confirm(`Remove ${user}? They will not be able to log in.`)) return;
                await LT.api('/api/djs/' + encodeURIComponent(user), { method: 'DELETE' });
                await LT.Settings.open(UI.state(), 'djs');
                LT.toast(`Removed ${user}`, 'ok');
            });

            if (keepOpen) { const sec = $(`[data-sec="${keepOpen}"]`); if (sec) sec.open = true; }

            const tnForm = $('#tnForm');
            const showNamed = () => { $('[data-named]').hidden = tnForm.mode.value !== 'named'; };
            tnForm.mode.addEventListener('change', showNamed); showNamed();
            tnForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                try {
                    await LT.api('/api/tunnel', { body: { mode: tnForm.mode.value, token: tnForm.token.value, publicUrl: tnForm.publicUrl.value } });
                    LT.flash(e.submitter, 'Applied ✓');
                    LT.toast(tnForm.mode.value === 'off' ? 'Tunnel off' : 'Tunnel starting — the address appears here in a few seconds.', 'ok');
                } catch (err) { LT.toast(err.message, 'bad'); }
            });
            const pubForm = $('#pubForm');
            const pubCall = async (body, btn, done) => {
                if (btn) btn.disabled = true;
                try {
                    const r = await LT.api('/api/publish', { body });
                    LT.toast(done(r), 'ok');
                    LT.Settings.open(UI.state(), true);
                } catch (err) { LT.toast(err.message, 'bad'); if (btn) btn.disabled = false; }
            };
            pubForm.addEventListener('submit', (e) => {
                e.preventDefault();
                const body = { auto: pubForm.auto.checked, dir: pubForm.dir.value, now: true };
                if (pubForm.key.value.trim()) body.key = pubForm.key.value.trim();
                else if (!pb.on) { LT.toast('Paste the API key from your Neocities settings first.', 'warn'); return; }
                pubCall(body, e.submitter, (r) => `Linked to ${r.site || 'your site'} — ${r.sent ? r.sent + ' file(s) uploaded' : 'already up to date'}.`);
            });
            if ($('#pubNow')) $('#pubNow').addEventListener('click', (e) =>
                pubCall({ now: true, force: true }, e.target, (r) => `Published ${r.sent} file(s) to ${r.site || 'your site'}.`));
            if ($('#pubForget')) $('#pubForget').addEventListener('click', (e) => {
                if (!confirm('Forget the Neocities key? The site keeps its files; it just stops getting updates.')) return;
                pubCall({ forget: true }, e.target, () => 'Key forgotten.');
            });
            const inst = $('#tnInstall');
            if (inst) inst.addEventListener('click', async () => {
                inst.disabled = true; inst.textContent = 'Downloading…';
                try {
                    await LT.api('/api/tunnel', { body: { install: true, mode: tnForm.mode.value === 'off' ? 'quick' : tnForm.mode.value } });
                    LT.toast('Tunnel helper installed. Starting…', 'ok');
                    setTimeout(() => LT.Settings.open(UI.state()), 4000);
                } catch (err) { LT.toast(err.message, 'bad'); inst.disabled = false; inst.textContent = 'Retry download'; }
            });

        }
    };
})();
