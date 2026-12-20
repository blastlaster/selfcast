/* The wiki: SelfCast Studio's own docs (README.md, docs/*.md), served as pages
   on the network server at /wiki, with a link for every section and a search.
   The repo stays the one copy of the docs: change a .md file and the wiki
   shows it (it reads them again when they change). Public: anyone can read and
   share a link.

   The Markdown here is the docs' own subset (headings, paragraphs, lists,
   tables, code, quotes, links, bold, italic). Everything is escaped first and
   only those marks are turned into HTML, so nothing in a file can add a script. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** The pages, in the order the wiki lists them: id → file (relative to the repo). */
export const PAGES = [
    { id: 'overview', file: 'README.md', title: 'Overview' },
    { id: 'setup-guide', file: 'docs/setup-guide.md' },
    { id: 'studio-guide', file: 'docs/studio-guide.md' },
    { id: 'settings', file: 'docs/settings.md' },
    { id: 'how-it-works', file: 'docs/how-it-works.md' },
    { id: 'contributing', file: 'CONTRIBUTING.md' }
];

const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** GitHub's heading anchors, so links written for GitHub (#the-network) work here too. */
export function slug(text) {
    return String(text).toLowerCase().replace(/<[^>]*>/g, '').replace(/[`*_~[\]()]/g, '')
        .replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s/g, '-');
}

/** Where a link in a doc goes on the wiki: other docs become wiki pages; the web stays the web. */
function href(u) {
    u = String(u).trim();
    if (/^https?:\/\//i.test(u) || /^mailto:/i.test(u)) return u;
    if (u.startsWith('#')) return u;
    const [file, hash] = u.split('#');
    const name = path.posix.basename(file);
    const page = PAGES.find(p => path.posix.basename(p.file) === name);
    if (page) return '/wiki/' + page.id + (hash ? '#' + hash : '');
    return null;          // a file in the repo that isn't a page: shown as text
}

function inline(src) {
    // Code spans first, kept aside so nothing inside them is touched.
    const codes = [];
    let s = String(src).replace(/`([^`]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
    s = esc(s);
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, text, u) => {
        const h = href(u.replace(/&amp;/g, '&'));
        return h ? `<a href="${esc(h)}"${/^https?:/i.test(h) ? ' target="_blank" rel="noopener"' : ''}>${text}</a>` : text;
    });
    s = s.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\w)/g, '$1<i>$2</i>');
    return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${esc(codes[i])}</code>`);
}
const plain = (src) => String(src).replace(/`([^`]+)`/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\*/g, '');

/**
 * Markdown → { title, html, sections: [{ id, level, title, text }] }.
 * `sections` holds each heading's own text, for the search.
 */
export function render(md) {
    const lines = String(md).replace(/\r\n?/g, '\n').split('\n');
    const out = [], sections = [];
    let title = '', i = 0, cur = null;
    const used = new Map();
    const note = (t) => { if (cur) cur.text += ' ' + plain(t); };

    const list = (start) => {
        // A list (and lists inside it, by indent). Returns the next line.
        const ordered = /^\s*\d+\.\s/.test(lines[start]);
        const base = lines[start].match(/^\s*/)[0].length;
        const items = [];
        let j = start;
        while (j < lines.length) {
            const ln = lines[j];
            const m = ln.match(/^(\s*)([-*]|\d+\.)\s+(.*)$/);
            if (m && m[1].length < base) break;                                   // back out to the list around this one
            if (m && m[1].length === base) {
                if (/\d/.test(m[2]) !== ordered) break;                           // the other kind of list starts here
                items.push({ text: [m[3]], sub: [] }); j++; continue;
            }
            if (!ln.trim()) {
                // A blank line ends the list unless the next line is still part of it.
                const nx = lines[j + 1] || '';
                if (nx.match(/^\s*/)[0].length > base || (nx.match(/^(\s*)([-*]|\d+\.)\s/) && nx.match(/^\s*/)[0].length === base)) { j++; continue; }
                break;
            }
            const ind = ln.match(/^\s*/)[0].length;
            if (ind <= base && !m) break;
            if (m && m[1].length > base) {               // a list inside this item
                const r = list(j);
                items[items.length - 1].sub.push(r.html);
                j = r.next; continue;
            }
            if (/^\s*```/.test(ln)) {                      // code inside an item
                const r = code(j);
                items[items.length - 1].sub.push(r.html);
                j = r.next; continue;
            }
            if (items.length) items[items.length - 1].text.push(ln.trim());
            j++;
        }
        const tag = ordered ? 'ol' : 'ul';
        items.forEach(it => note(it.text.join(' ')));
        return { html: `<${tag}>${items.map(it => `<li>${inline(it.text.join(' '))}${it.sub.join('')}</li>`).join('')}</${tag}>`, next: j };
    };
    const code = (start) => {
        const ind = lines[start].match(/^\s*/)[0].length;
        const lang = lines[start].trim().slice(3).trim();
        const body = [];
        let j = start + 1;
        while (j < lines.length && !/^\s*```\s*$/.test(lines[j])) { body.push(lines[j].slice(Math.min(ind, lines[j].match(/^\s*/)[0].length))); j++; }
        note(body.join(' '));
        return { html: `<pre${lang ? ` data-lang="${esc(lang)}"` : ''}><code>${esc(body.join('\n'))}</code></pre>`, next: j + 1 };
    };

    while (i < lines.length) {
        const ln = lines[i];
        if (!ln.trim()) { i++; continue; }
        let m;
        if ((m = ln.match(/^(#{1,4})\s+(.*?)\s*#*$/))) {
            const level = m[1].length, text = m[2];
            if (level === 1 && !title) { title = plain(text); i++; continue; }
            let id = slug(text);
            const n = used.get(id) || 0; used.set(id, n + 1);
            if (n) id += '-' + n;
            cur = { id, level, title: plain(text), text: '' };
            sections.push(cur);
            out.push(`<h${level} id="${esc(id)}">${inline(text)} <a class="anchor" href="#${esc(id)}" title="Link to this section" aria-label="Link to this section">#</a></h${level}>`);
            i++; continue;
        }
        if (/^\s*```/.test(ln)) { const r = code(i); out.push(r.html); i = r.next; continue; }
        if (/^(-{3,}|\*{3,})\s*$/.test(ln)) { out.push('<hr>'); i++; continue; }
        if (/^\s*([-*]|\d+\.)\s+/.test(ln)) { const r = list(i); out.push(r.html); i = r.next; continue; }
        if (/^\|/.test(ln)) {
            const rows = [];
            while (i < lines.length && /^\|/.test(lines[i])) { rows.push(lines[i]); i++; }
            const cells = (r) => r.replace(/^\|/, '').replace(/\|\s*$/, '').split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));
            const head = cells(rows[0]), body = rows.slice(/^\|[\s:|-]+\|?\s*$/.test(rows[1] || '') ? 2 : 1).map(cells);
            [head, ...body].forEach(r => note(r.join(' ')));
            out.push(`<div class="table"><table><thead><tr>${head.map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${body.map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
            continue;
        }
        if (/^>/.test(ln)) {
            const q = [];
            while (i < lines.length && /^>/.test(lines[i])) { q.push(lines[i].replace(/^>\s?/, '')); i++; }
            note(q.join(' '));
            out.push(`<blockquote>${render(q.join('\n')).html}</blockquote>`);
            continue;
        }
        const para = [];
        while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|\s*```|\||>|\s*([-*]|\d+\.)\s+|(-{3,}|\*{3,})\s*$)/.test(lines[i])) { para.push(lines[i].trim()); i++; }
        note(para.join(' '));
        out.push(`<p>${inline(para.join(' '))}</p>`);
    }
    return { title, html: out.join('\n'), sections };
}

export class Wiki {
    /** @param {object} o  root: the repo folder the docs are in; editUrl: "Suggest an edit" goes here + the file */
    constructor({ root = path.resolve(HERE, '..'), editUrl = '' } = {}) {
        Object.assign(this, { root, editUrl });
        this.cache = new Map();
    }

    page(id) {
        const p = PAGES.find(x => x.id === id);
        if (!p) return null;
        const f = path.join(this.root, p.file);
        let st;
        try { st = fs.statSync(f); } catch { return null; }
        const c = this.cache.get(id);
        if (c && c.mtime === st.mtimeMs) return c.page;
        const r = render(fs.readFileSync(f, 'utf8'));
        const page = { id, file: p.file, title: p.title || r.title || id, html: r.html, sections: r.sections };
        this.cache.set(id, { mtime: st.mtimeMs, page });
        return page;
    }

    pages() { return PAGES.map(p => this.page(p.id)).filter(Boolean); }

    /** Sections for the board: "page#section" → titles, for links in posts. */
    titles() {
        const t = {};
        for (const p of this.pages()) { t[p.id] = p.title; for (const s of p.sections) t[p.id + '#' + s.id] = p.title + ' › ' + s.title; }
        return t;
    }

    /** The best sections for some words: rare words count more than common ones, titles more than text, and the words together more than apart. */
    search(q, limit = 8) {
        const words = String(q).toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || [];
        const stop = new Set(['the', 'and', 'for', 'how', 'can', 'what', 'does', 'with', 'my', 'is', 'it', 'to', 'do', 'in', 'on', 'of', 'an', 'i', 'why', 'when', 'where', 'you', 'your', 'not', 'get', 'set', 'are', 'be', 'or', 'at', 'there', 'this', 'that', 'me', 'we', 'our', 'selfcast']);   // the product's name is on every page
        const terms = [...new Set(words.filter(w => !stop.has(w)))].map(w => (w.length > 4 ? w.replace(/(ing|es|s|ed|e)$/, '') : w));
        if (!terms.length) return [];
        const all = [];
        for (const p of this.pages()) for (const s of p.sections) all.push({ p, s, title: s.title.toLowerCase(), text: s.text.toLowerCase() });
        const idf = terms.map(w => Math.log(1 + all.length / (1 + all.filter(x => x.title.includes(w) || x.text.includes(w)).length)));
        // Words next to each other in the question ("hand off", "dead air"), found together in a section.
        const kept = words.filter(w => !stop.has(w));
        const pairs = kept.slice(1).map((w, k) => kept[k] + ' ' + w);
        const hits = [];
        for (const x of all) {
            let score = 0, matched = 0;
            terms.forEach((w, k) => {
                const inTitle = x.title.includes(w), n = x.text.split(w).length - 1;
                if (inTitle || n) matched++;
                score += idf[k] * ((inTitle ? 6 : 0) + Math.min(n, 4) / Math.sqrt(1 + x.text.length / 1500));   // long sections don't win on length alone
            });
            if (!matched) continue;
            for (const ph of pairs) if (x.title.includes(ph)) score += 12 * Math.max(...idf); else if (x.text.includes(ph)) score += 5 * Math.max(...idf);
            score *= (matched / terms.length) ** 2;
            hits.push({ page: x.p.id, pageTitle: x.p.title, id: x.s.id, title: x.s.title, score, snippet: snippet(x.s.text, terms) });
        }
        return hits.sort((a, b) => b.score - a.score).slice(0, limit).map(({ score, ...h }) => h);
    }
}

function snippet(text, terms) {
    const t = text.replace(/\s+/g, ' ').trim(), low = t.toLowerCase();
    let at = -1;
    for (const w of terms) { at = low.indexOf(w); if (at >= 0) break; }
    const start = Math.max(0, at - 60);
    return (start ? '…' : '') + t.slice(start, start + 180) + (start + 180 < t.length ? '…' : '');
}

/* ---------- HTTP ---------- */

const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

function shell({ name, title, body, sidebar = '', boardUrl = '/board' }) {
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} — ${esc(name)} wiki</title>
<link rel="stylesheet" href="/board/board.css">
</head>
<body class="wiki">
<header class="top">
  <a class="brand" href="/wiki">Wiki <span>${esc(name)}</span></a>
  <nav><a href="/wiki">Pages</a><a href="${esc(boardUrl)}">Creators' board</a><a href="/">Stations</a></nav>
</header>
<div class="wiki-wrap">
${sidebar ? `<aside class="wiki-side">${sidebar}</aside>` : ''}
<main>
<form class="wiki-search" action="/wiki/search" method="get"><input type="search" name="q" placeholder="Search the wiki…" aria-label="Search the wiki"></form>
${body}
</main>
</div>
<script src="/wiki/wiki.js"></script>
</body>
</html>`;
}

export function wikiHandler(wiki, { name = 'SelfCast network' } = {}) {
    const html = (res, code, text) => { res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'content-security-policy': CSP, 'referrer-policy': 'no-referrer' }); res.end(text); };
    const json = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache', 'access-control-allow-origin': '*', 'x-content-type-options': 'nosniff' }); res.end(JSON.stringify(body)); };
    return async (req, res, u) => {
        const p = u.pathname;
        if (p !== '/wiki' && !p.startsWith('/wiki/')) return false;
        if (req.method !== 'GET') { json(res, 405, { error: 'method not allowed' }); return true; }
        if (p === '/wiki/wiki.js') {
            res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' });
            res.end(fs.readFileSync(path.join(HERE, 'wiki.js')));
            return true;
        }
        if (p === '/wiki/api/search') { json(res, 200, { results: wiki.search(u.searchParams.get('q') || '', Math.min(20, Number(u.searchParams.get('n')) || 8)) }); return true; }
        if (p === '/wiki/api/titles') { json(res, 200, { titles: wiki.titles() }); return true; }
        if (p === '/wiki/search') {
            const q = String(u.searchParams.get('q') || '').slice(0, 200);
            const r = wiki.search(q, 20);
            const body = `<h1>Search</h1><p class="dim">${r.length ? r.length + ' section' + (r.length === 1 ? '' : 's') : 'Nothing'} for “${esc(q)}”.</p>` +
                r.map(h => `<div class="card"><a class="title" href="/wiki/${esc(h.page)}#${esc(h.id)}"><b>${esc(h.title)}</b></a> <span class="dim small">· ${esc(h.pageTitle)}</span><div class="small dim">${esc(h.snippet)}</div></div>`).join('');
            html(res, 200, shell({ name, title: 'Search', body }));
            return true;
        }
        if (p === '/wiki' || p === '/wiki/') {
            const body = `<h1>Wiki</h1><p class="dim">How SelfCast Studio works, from setting up a station to every setting. Every section has its own link (the <b>#</b> by its heading) to share on the board or anywhere.</p>` +
                wiki.pages().map(pg => `<div class="card"><a class="title" href="/wiki/${esc(pg.id)}"><b>${esc(pg.title)}</b></a><div class="small dim">${pg.sections.filter(s => s.level === 2).slice(0, 10).map(s => `<a href="/wiki/${esc(pg.id)}#${esc(s.id)}">${esc(s.title)}</a>`).join(' · ')}</div></div>`).join('');
            html(res, 200, shell({ name, title: 'Wiki', body }));
            return true;
        }
        const id = p.slice('/wiki/'.length).replace(/\/$/, '');
        const pg = /^[\w-]+$/.test(id) && wiki.page(id);
        if (!pg) { html(res, 404, shell({ name, title: 'Not found', body: '<h1>Not found</h1><p><a href="/wiki">All pages</a></p>' })); return true; }
        const side = `<b class="small">${esc(pg.title)}</b><ul>${pg.sections.filter(s => s.level <= 3).map(s => `<li class="l${s.level}"><a href="#${esc(s.id)}">${esc(s.title)}</a></li>`).join('')}</ul>` +
            `<p class="small"><a href="/wiki">All pages</a></p>` +
            (wiki.editUrl ? `<p class="small"><a href="${esc(wiki.editUrl.replace(/\/?$/, '/') + pg.file)}" target="_blank" rel="noopener">Suggest an edit ↗</a></p>` : '');
        html(res, 200, shell({ name, title: pg.title, sidebar: side, body: `<article class="doc"><h1>${esc(pg.title)}</h1>${pg.html}</article>` }));
        return true;
    };
}
