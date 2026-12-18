/* The creators' board, in the browser. Everything is built with DOM nodes and
   textContent: nothing anyone writes is ever parsed as HTML. */
(function () {
    'use strict';
    var main = document.getElementById('main');
    var ME = null, SECTIONS = [], THREAD_LEVEL = 4, KEEPER = false;
    var WIKI = {};          // "page#section" → "Page › Section", for wiki links in posts

    /* ---------- the wiki (wiki.mjs, at /wiki on this server) ---------- */
    function loadWiki() {
        return fetch('/wiki/api/titles').then(function (r) { return r.json(); }).then(function (j) { WIKI = j.titles || {}; }).catch(function () {});
    }
    function wikiSearch(q, n) {
        return fetch('/wiki/api/search?n=' + (n || 5) + '&q=' + encodeURIComponent(q)).then(function (r) { return r.json(); }).then(function (j) { return j.results || []; }).catch(function () { return []; });
    }
    /** A wiki link in a post: [[page#section]], or this server's /wiki/… address. */
    function wikiLink(key) {
        var title = WIKI[key] || WIKI[key.split('#')[0]];
        if (!title) return null;
        var parts = key.split('#');
        return el('a', { class: 'wiki', href: '/wiki/' + parts[0] + (parts[1] ? '#' + parts[1] : ''), target: '_blank', rel: 'noopener', title: 'Open in the wiki', text: '📖 ' + title });
    }
    /** A list of wiki sections; `pick` gives each a button (e.g. Insert). */
    function wikiHits(hits, pick) {
        var box = el('div', { class: 'wiki-hits' });
        hits.forEach(function (h) {
            box.appendChild(el('div', { class: 'hit' }, [
                el('a', { href: '/wiki/' + h.page + '#' + h.id, target: '_blank', rel: 'noopener', text: '📖 ' + h.title }),
                el('span', { class: 'dim', text: h.pageTitle + ' — ' + h.snippet }),
                pick ? el('button', { class: 'link', text: pick.label, onclick: function () { pick.fn(h); } }) : null
            ]));
        });
        return box;
    }

    /* ---------- helpers ---------- */
    function el(tag, attrs, kids) {
        var e = document.createElement(tag);
        if (attrs) for (var k in attrs) {
            if (k === 'text') e.textContent = attrs[k];
            else if (k === 'class') e.className = attrs[k];
            else if (k === 'style') e.style.cssText = attrs[k];     // through the CSSOM: the page's CSP allows no style attributes
            else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]);
            else if (attrs[k] != null && attrs[k] !== false) e.setAttribute(k, attrs[k]);
        }
        (kids || []).forEach(function (c) { if (c != null) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
        return e;
    }
    function api(path, body) {
        var o = body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json', 'x-board': '1' }, body: JSON.stringify(body) };
        return fetch('/board/api/' + path, o).then(function (r) {
            return r.json().then(function (j) { if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status); return j; });
        });
    }
    function when(t) {
        var s = (Date.now() - t) / 1000;
        if (s < 60) return 'just now';
        if (s < 3600) return Math.floor(s / 60) + ' min ago';
        if (s < 86400) return Math.floor(s / 3600) + ' h ago';
        if (s < 86400 * 30) return Math.floor(s / 86400) + ' d ago';
        return new Date(t).toLocaleDateString();
    }
    function section(id) { for (var i = 0; i < SECTIONS.length; i++) if (SECTIONS[i].id === id) return SECTIONS[i]; return { id: id, name: id }; }
    function safeUrl(u) { return /^https?:\/\//i.test(u || '') ? u : null; }
    function who(a) {
        var kids = [];
        if (a.id === 'board') kids.push(el('b', { text: a.name }));
        else kids.push(el('a', { class: 'who', href: '#/creator/' + a.id, text: a.name }));
        kids.push(' ');
        if (a.keeper) kids.push(el('span', { class: 'lv keeper', title: 'Keeper of the board', text: a.id === 'board' ? 'Board' : 'Keeper · Lv ' + a.level }));
        else kids.push(el('span', { class: 'lv', text: 'Lv ' + a.level }));
        return el('span', null, kids);
    }
    function error(e) { return el('p', { class: 'err', text: e.message || String(e) }); }
    function show() { main.textContent = ''; for (var i = 0; i < arguments.length; i++) if (arguments[i]) main.appendChild(arguments[i]); }

    /** A post's text: >greentext lines, >>123 quotes, and links. */
    function body(text) {
        var out = el('div', { class: 'text' });
        String(text).split('\n').forEach(function (ln, i) {
            if (i) out.appendChild(document.createTextNode('\n'));
            var holder = /^>(?!>\d)/.test(ln) ? el('span', { class: 'gt' }) : out;
            if (holder !== out) out.appendChild(holder);
            var re = /(>>\d{1,9})|(https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]])|\[\[([\w-]+(?:#[\w-]+)?)\]\]/g, last = 0, m;
            while ((m = re.exec(ln))) {
                if (m.index > last) holder.appendChild(document.createTextNode(ln.slice(last, m.index)));
                if (m[1]) {
                    var n = m[1].slice(2);
                    holder.appendChild(el('a', { class: 'q', href: '#p' + n, 'data-q': n, text: m[1], onclick: jumpTo }));
                } else if (m[3]) {
                    holder.appendChild(wikiLink(m[3]) || document.createTextNode(m[0]));
                } else {
                    var w = m[2].indexOf(location.origin + '/wiki/') === 0 ? wikiLink(m[2].slice(location.origin.length + 6).replace(/\/(?=#|$)/, '')) : null;
                    holder.appendChild(w || el('a', { href: m[2], target: '_blank', rel: 'noopener noreferrer nofollow', text: m[2] }));
                }
                last = re.lastIndex;
            }
            if (last < ln.length) holder.appendChild(document.createTextNode(ln.slice(last)));
        });
        return out;
    }
    function jumpTo(e) {
        var n = e.currentTarget.getAttribute('data-q'), p = document.getElementById('p' + n);
        if (p) { e.preventDefault(); p.scrollIntoView({ block: 'center' }); p.classList.add('hl'); setTimeout(function () { p.classList.remove('hl'); }, 1500); }
    }

    /* ---------- signing in ---------- */
    function start() {
        var m = /[#&]login=([\w-]+)/.exec(location.hash);
        var go = m ? api('session', { token: m[1] }).then(function () { history.replaceState(null, '', location.pathname + '#/'); }) : Promise.resolve();
        go.catch(function (e) { show(error(e)); throw e; }).then(function () { return Promise.all([loadMe(), loadWiki()]); }).then(route);
    }
    function loadMe() {
        return api('me').then(function (j) {
            ME = j.member; SECTIONS = j.sections || []; THREAD_LEVEL = j.threadLevel || 4; KEEPER = !!j.keeper; ME && (ME.canStart = !!j.canStart);
            document.getElementById('nav').hidden = !ME;
            document.getElementById('navReports').hidden = !KEEPER;
            if (ME) document.getElementById('navMe').textContent = ME.name + ' · Lv ' + ME.level;
        });
    }
    function welcome() {
        show(el('div', { class: 'card' }, [
            el('h1', { text: 'For station owners' }),
            el('p', { text: 'This is where people who run SelfCast stations find each other: collabs, guest spots, promo swaps, and help.' }),
            el('p', { text: 'To come in, open your studio and go to Settings → Network → Creators\' board. Press Join (once), then Open the board. Your station is your account: there\'s no password.' }),
            el('p', { class: 'dim small', text: 'Already joined? Press Open the board in your studio again; the sign-in link works once, for two minutes.' }),
            el('p', null, ['Looking for how something works? ', el('a', { href: '/wiki', text: 'The wiki' }), ' is open to everyone.'])
        ]));
    }

    /* ---------- pages ---------- */
    function route() {
        if (!ME) return welcome();
        var h = location.hash.replace(/^#/, '') || '/', m;
        document.querySelectorAll('nav a').forEach(function (a) { a.classList.toggle('on', a.getAttribute('href') === '#' + h); });
        if ((m = /^\/t\/(\d+)/.exec(h))) return threadPage(m[1]);
        if ((m = /^\/creator\/(\w+)/.exec(h))) return creatorPage(m[1]);
        if (h === '/creators') return creatorsPage();
        if (h === '/new') return newThreadPage();
        if (h === '/replies') return repliesPage();
        if (h === '/reports') return reportsPage();
        if (h === '/me') return mePage();
        if ((m = /^\/s\/(\w+)/.exec(h))) return listPage(m[1], false);
        if (h === '/archive') return listPage('', true);
        return listPage('', false);
    }

    function listPage(sec, archive) {
        var tabs = el('div', { class: 'tabs' }, [el('a', { href: '#/', class: !sec && !archive ? 'on' : '', text: 'All' })]
            .concat(SECTIONS.map(function (s) { return el('a', { href: '#/s/' + s.id, class: sec === s.id ? 'on' : '', title: s.hint, text: s.name }); }))
            .concat([el('a', { href: '#/archive', class: archive ? 'on' : '', text: 'Archive' })]));
        var head = el('div', { class: 'row spread' }, [
            el('h1', { text: archive ? 'Archive' : sec ? section(sec).name : 'Threads' }),
            ME.canStart ? el('a', { class: 'btn', href: '#/new' + (sec ? '?s=' + sec : ''), text: '+ New thread' })
                : el('span', { class: 'dim small', text: 'Starting threads unlocks at level ' + THREAD_LEVEL + ': reply in a few first.' })
        ]);
        var list = el('div', null, [el('p', { class: 'dim', text: 'Loading…' })]);
        show(head, sec ? el('p', { class: 'dim small', text: section(sec).hint }) : null, tabs, list);
        api('threads?' + (sec ? 'section=' + sec + '&' : '') + (archive ? 'archive=1' : '')).then(function (j) {
            list.textContent = '';
            if (!j.threads.length) list.appendChild(el('p', { class: 'dim', text: archive ? 'Nothing in the Archive.' : 'No threads here yet.' }));
            j.threads.forEach(function (t) {
                list.appendChild(el('div', { class: 'card thread-row' }, [
                    el('div', { class: 'row' }, [t.pinned ? el('span', { class: 'pin', title: 'Pinned', text: '📌' }) : null,
                        el('a', { class: 'title', href: '#/t/' + t.id, text: t.title })]),
                    el('div', { class: 'dim small' }, [section(t.section).name + ' · started by ', who(t.by), ' · ' + t.replies + (t.replies === 1 ? ' reply' : ' replies') + ' · last ' + when(t.last)])
                ]));
            });
        }).catch(function (e) { list.textContent = ''; list.appendChild(error(e)); });
    }

    function threadPage(id) {
        show(el('p', { class: 'dim', text: 'Loading…' }));
        api('threads/' + id).then(function (t) {
            var head = el('div', null, [
                el('div', { class: 'dim small' }, [el('a', { href: '#/s/' + t.section, text: section(t.section).name }), t.archived ? ' · in the Archive (read-only)' : '']),
                el('h1', { text: (t.pinned ? '📌 ' : '') + t.title })
            ]);
            var keeperBar = KEEPER ? el('div', { class: 'row small' }, [el('button', { class: 'link', text: t.pinned ? 'Unpin' : 'Pin', onclick: function () { api('threads/' + t.id + '/pin', { on: !t.pinned }).then(route).catch(alertErr); } })]) : null;
            var posts = el('div');
            t.posts.forEach(function (p) {
                var mine = p.by.id === ME.id;
                var tools = el('span', { class: 'tools' }, [
                    !p.deleted && !mine ? el('button', { class: 'link', text: 'Report', onclick: function () { report(p.no); } }) : null,
                    !p.deleted && (mine || KEEPER) ? el('button', { class: 'link', text: 'Delete', onclick: function () { if (confirm('Delete this post?')) api('posts/' + p.no + '/delete', {}).then(route).catch(alertErr); } }) : null,
                    KEEPER && !p.by.keeper && p.by.id !== 'board' ? el('button', { class: 'link', text: 'Ban', onclick: function () { if (confirm('Ban ' + p.by.name + ' from the board?')) api('members/' + p.by.id + '/ban', { on: true }).then(route).catch(alertErr); } }) : null
                ]);
                posts.appendChild(el('div', { class: 'post' + (mine ? ' you' : ''), id: 'p' + p.no }, [
                    el('div', { class: 'meta' }, [who(p.by), mine ? el('span', { text: '(You)' }) : null, el('span', { text: when(p.at), title: new Date(p.at).toLocaleString() }),
                        el('a', { class: 'no', text: 'No.' + p.no, title: 'Quote this post', onclick: function () { quote(p.no); } }), tools]),
                    p.deleted ? el('div', { class: 'text dim', text: '[deleted]' }) : body(p.text)
                ]));
            });
            var form = null;
            if (!t.archived) {
                var ta = el('textarea', { id: 'replyText', placeholder: 'Reply… (>>' + t.posts[0].no + ' quotes a post, > greentext)', maxlength: '4000' });
                var err = el('p', { class: 'err' });
                var btn = el('button', { class: 'primary', text: 'Reply', onclick: function () {
                    btn.disabled = true; err.textContent = '';
                    api('threads/' + t.id + '/reply', { text: ta.value }).then(function (r) { return loadMe().then(function () { route(); setTimeout(function () { var p = document.getElementById('p' + r.no); p && p.scrollIntoView({ block: 'center' }); }, 50); }); })
                        .catch(function (e) { err.textContent = e.message; btn.disabled = false; });
                } });
                var wq = el('input', { type: 'search', placeholder: '📖 Search the wiki to link an answer…' }), wbox = el('div'), wt;
                wq.addEventListener('input', function () {
                    clearTimeout(wt);
                    wt = setTimeout(function () {
                        if (wq.value.trim().length < 3) { wbox.textContent = ''; return; }
                        wikiSearch(wq.value, 5).then(function (hits) {
                            wbox.textContent = '';
                            wbox.appendChild(hits.length ? wikiHits(hits, { label: 'Insert', fn: function (h) {
                                ta.value += (ta.value && !/\s$/.test(ta.value) ? '\n' : '') + '[[' + h.page + '#' + h.id + ']]\n'; ta.focus();
                            } }) : el('p', { class: 'dim small', text: 'Nothing in the wiki for that.' }));
                        });
                    }, 250);
                });
                form = el('div', { class: 'card' }, [ta, el('div', { class: 'row', style: 'margin-top:8px' }, [btn, el('span', { class: 'dim small', text: 'A real reply (12+ characters) earns 10 XP; being quoted earns 5.' })]), err,
                    el('div', { style: 'margin-top:10px' }, [wq, wbox])]);
            }
            var fromWiki = null;
            if (t.section === 'help') {
                fromWiki = el('div', { class: 'card' }, [el('div', { class: 'small dim', text: 'From the wiki — these may answer it:' })]);
                wikiSearch(t.title, 3).then(function (hits) { hits.length ? fromWiki.appendChild(wikiHits(hits)) : fromWiki.remove(); });
            }
            show(head, keeperBar, fromWiki, posts, form);
            var m = /#p(\d+)/.exec(location.hash); if (m) { var p = document.getElementById('p' + m[1]); p && p.scrollIntoView(); }
        }).catch(function (e) { show(error(e)); });
    }
    function quote(no) { var ta = document.getElementById('replyText'); if (!ta) return; ta.value += (ta.value && !/\n$/.test(ta.value) ? '\n' : '') + '>>' + no + '\n'; ta.focus(); }
    function report(no) {
        var reason = prompt('What\'s wrong with this post?');
        if (reason) api('posts/' + no + '/report', { reason: reason }).then(function () { alert('Thanks: the keepers will look at it.'); }).catch(alertErr);
    }
    function alertErr(e) { alert(e.message || e); }

    function newThreadPage() {
        if (!ME.canStart) { location.hash = '#/'; return; }
        var pre = (/[?&]s=(\w+)/.exec(location.hash) || [])[1] || 'general';
        var sel = el('select', null, SECTIONS.map(function (s) { return el('option', { value: s.id, selected: s.id === pre ? 'selected' : null, text: s.name + ' — ' + s.hint }); }));
        var title = el('input', { maxlength: '100', placeholder: 'What\'s it about?' });
        var text = el('textarea', { maxlength: '4000', placeholder: 'Say more: what you\'re after, when, how to reach you.' });
        var err = el('p', { class: 'err' });
        var btn = el('button', { class: 'primary', text: 'Start the thread', onclick: function () {
            btn.disabled = true; err.textContent = '';
            api('threads', { section: sel.value, title: title.value, text: text.value }).then(function (r) { return loadMe().then(function () { location.hash = '#/t/' + r.id; }); })
                .catch(function (e) { err.textContent = e.message; btn.disabled = false; });
        } });
        var sugg = el('div'), st;
        var suggest = function () {
            clearTimeout(st);
            st = setTimeout(function () {
                var q = title.value + ' ' + text.value.slice(0, 300);
                if (title.value.trim().length < 4) { sugg.textContent = ''; return; }
                wikiSearch(q, 3).then(function (hits) {
                    sugg.textContent = '';
                    if (hits.length) { sugg.appendChild(el('div', { class: 'small dim', text: 'The wiki may already answer this:' })); sugg.appendChild(wikiHits(hits)); }
                });
            }, 350);
        };
        title.addEventListener('input', suggest); text.addEventListener('input', suggest);
        show(el('h1', { text: 'New thread' }), el('div', { class: 'card' }, [
            el('label', null, [el('span', { text: 'Section' }), sel]), el('label', null, [el('span', { text: 'Title' }), title]), sugg,
            el('label', null, [el('span', { text: 'First post' }), text]), btn, err]));
        title.focus();
    }

    function creatorsPage() {
        var q = el('input', { type: 'search', placeholder: 'Search by name, genre, tagline…' });
        var list = el('div');
        var load = function () {
            api('members?q=' + encodeURIComponent(q.value)).then(function (j) {
                list.textContent = '';
                if (!j.members.length) list.appendChild(el('p', { class: 'dim', text: 'Nobody matches.' }));
                j.members.forEach(function (m) { list.appendChild(creatorCard(m)); });
            }).catch(function (e) { list.textContent = ''; list.appendChild(error(e)); });
        };
        var t; q.addEventListener('input', function () { clearTimeout(t); t = setTimeout(load, 250); });
        show(el('h1', { text: 'Creators' }), el('p', { class: 'dim small', text: 'Every station on the board. Open one for its contact line and threads.' }), q, el('div', { style: 'height:10px' }), list);
        load();
    }
    function creatorCard(m) {
        var c = el('div', { class: 'card creator' }, [
            el('div', { class: 'row spread' }, [el('span', null, [el('a', { class: 'who', href: '#/creator/' + m.id, text: m.name }), ' ', el('span', { class: 'lv' + (m.keeper ? ' keeper' : ''), text: (m.keeper ? 'Keeper · ' : '') + 'Lv ' + m.level })]),
                safeUrl(m.url) ? el('a', { class: 'small', href: m.url, target: '_blank', rel: 'noopener', text: m.url.replace(/^https?:\/\//, '') + ' ↗' }) : null]),
            m.tagline || m.genre ? el('div', { class: 'dim small', text: [m.tagline, m.genre].filter(Boolean).join(' · ') }) : null,
            m.contact ? el('div', { class: 'small', text: 'Contact: ' + m.contact }) : null
        ]);
        if (/^#[0-9a-f]{3,8}$/i.test(m.accent || '')) c.style.setProperty('--c', m.accent);
        return c;
    }
    function creatorPage(id) {
        api('members/' + id).then(function (m) {
            var threads = el('div');
            if (!m.threads.length) threads.appendChild(el('p', { class: 'dim small', text: 'No threads yet.' }));
            m.threads.slice().reverse().forEach(function (t) { threads.appendChild(el('div', { class: 'small' }, [el('a', { href: '#/t/' + t.id, text: t.title }), el('span', { class: 'dim', text: ' · ' + section(t.section).name + ' · ' + when(t.at) })])); });
            show(el('h1', { text: m.name }), creatorCard(m), el('p', { class: 'dim small', text: 'On the board since ' + new Date(m.joined).toLocaleDateString() + ' · ' + m.xp + ' XP' }),
                el('h2', { text: 'Threads' }), threads,
                KEEPER && !m.keeper && m.id !== ME.id ? el('p', null, [el('button', { class: 'link', text: 'Ban from the board', onclick: function () { if (confirm('Ban ' + m.name + '?')) api('members/' + m.id + '/ban', { on: true }).then(function () { location.hash = '#/creators'; }).catch(alertErr); } })]) : null);
        }).catch(function (e) { show(error(e)); });
    }

    function repliesPage() {
        show(el('h1', { text: 'Replies to you' }), el('p', { class: 'dim', text: 'Loading…' }));
        api('replies').then(function (j) {
            var list = el('div');
            if (!j.replies.length) list.appendChild(el('p', { class: 'dim', text: 'Nobody has quoted you yet.' }));
            j.replies.forEach(function (r) {
                list.appendChild(el('div', { class: 'card' }, [
                    el('div', { class: 'dim small' }, [who(r.by), ' in ', el('a', { href: '#/t/' + r.thread + '#p' + r.no, text: r.title }), ' · ' + when(r.at)]),
                    body(r.text)]));
            });
            show(el('h1', { text: 'Replies to you' }), list);
        }).catch(function (e) { show(error(e)); });
    }

    function reportsPage() {
        api('reports').then(function (j) {
            var list = el('div');
            if (!j.reports.length) list.appendChild(el('p', { class: 'dim', text: 'No reports.' }));
            j.reports.forEach(function (r) {
                list.appendChild(el('div', { class: 'card' }, [
                    el('div', { class: 'small' }, [el('b', { text: r.reason }), ' — from ', who(r.from), ' · ' + new Date(r.at).toLocaleString()]),
                    el('div', { class: 'dim small' }, ['Post No.' + r.no + ' by ', r.by ? who(r.by) : '?']),
                    body(r.text),
                    el('div', { class: 'row small', style: 'margin-top:6px' }, [
                        r.thread ? el('a', { href: '#/t/' + r.thread + '#p' + r.no, text: 'Open thread' }) : null,
                        el('button', { class: 'link', text: 'Delete post', onclick: function () { api('posts/' + r.no + '/delete', {}).then(function () { return api('reports/' + r.i + '/dismiss', {}); }).then(route).catch(alertErr); } }),
                        el('button', { class: 'link', text: 'Dismiss', onclick: function () { api('reports/' + r.i + '/dismiss', {}).then(route).catch(alertErr); } })])
                ]));
            });
            show(el('h1', { text: 'Reports' }), list);
        }).catch(function (e) { show(error(e)); });
    }

    function mePage() {
        var lv = ME.level, have = ME.xp - 3 * Math.pow(lv - 1, 2), need = 3 * Math.pow(lv, 2) - 3 * Math.pow(lv - 1, 2);
        var contact = el('input', { maxlength: '160', value: ME.contact || '', placeholder: 'e.g. email me at …, or @me on Discord' });
        var saved = el('span', { class: 'dim small' });
        show(el('h1', { text: ME.name }), creatorCard(ME),
            el('div', { class: 'card' }, [
                el('div', { class: 'row spread small' }, [el('b', { text: 'Level ' + lv }), el('span', { class: 'dim', text: ME.xp + ' XP · ' + (need - have) + ' to level ' + (lv + 1) })]),
                el('div', { class: 'bar' }, [el('i', { style: 'width:' + Math.round(100 * have / need) + '%' })]),
                el('p', { class: 'dim small', text: ME.canStart ? 'You can start threads.' : 'Starting threads unlocks at level ' + THREAD_LEVEL + '.' }),
                el('p', { class: 'dim small', text: 'XP: +10 for a real post (12+ characters, up to 120 a day), +5 when someone quotes you (up to 60 a day).' })
            ]),
            el('div', { class: 'card' }, [
                el('label', null, [el('span', { text: 'How other creators can reach you (shown on your profile)' }), contact]),
                el('div', { class: 'row' }, [el('button', { class: 'primary', text: 'Save', onclick: function () { api('profile', { contact: contact.value }).then(function (m) { ME.contact = m.contact; saved.textContent = 'Saved ✓'; }).catch(alertErr); } }), saved])
            ]),
            el('p', { class: 'dim small', text: 'Your name, tagline and colour come from your station: change them in your studio and open the board again.' }),
            el('p', null, [el('button', { class: 'link', text: 'Sign out on this browser', onclick: function () { api('signout', {}).then(function () { location.hash = '#/'; location.reload(); }); } })]));
    }

    window.addEventListener('hashchange', function () { if (/^#p\d+$/.test(location.hash)) return; route(); });
    start();
})();
