/* =============================================================
   REPORT A PROBLEM — what the studio's "Report a problem" shows,
   for the person to read, change and send.

   Facts about the station (its version, the machine, the stream's
   state) and the last lines of the engine's log. No settings file,
   no passwords, keys or tokens: anything that looks like one in a
   log line is blanked before it is shown.
   ============================================================= */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT } from './config.js';
import { LOGS_DIR } from './log.js';

const pkg = (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')); } catch { return {}; } })();

/** Where reports go (package.json "bugs"). */
export const REPORT_URL = (pkg.bugs && (pkg.bugs.url || (pkg.bugs.email && 'mailto:' + pkg.bugs.email))) || '';
export const VERSION = pkg.version || '?';

/** Anything shaped like a secret in a log line: password=…, token: …, key=…, Basic/Bearer …, URLs with a login in them. */
export function blank(line) {
    return String(line)
        .replace(/((?:pass(?:word)?|token|secret|key|auth(?:orization)?)\s*[=:]\s*)((?:Basic|Bearer)\s+\S+|"[^"]*"|\S+)/gi, '$1[hidden]')
        .replace(/\b(Basic|Bearer)\s+[A-Za-z0-9+/=._-]+/g, '$1 [hidden]')
        .replace(/(\/\/)[^/\s:@]+:[^/\s@]+@/g, '$1[hidden]@');
}

function lastLogLines(n) {
    let files = [];
    try { files = fs.readdirSync(LOGS_DIR).filter(f => /^\d{4}-\d{2}-\d{2}\.log$/.test(f)).sort().slice(-2); } catch { return []; }
    const lines = [];
    for (const f of files) {
        try { lines.push(...fs.readFileSync(path.join(LOGS_DIR, f), 'utf8').split('\n').filter(Boolean).map(l => f.slice(5, 10) + ' ' + l)); } catch {}
    }
    return lines.slice(-n).map(blank);
}

/** The report's text. `facts` is what the engine knows right now (main.js). */
export function report(facts = {}) {
    const rows = [
        ['SelfCast Studio', VERSION],
        ['Node.js', process.version],
        ['System', `${os.type()} ${os.release()} (${process.platform} ${process.arch})`],
        ['Up for', `${Math.round(process.uptime() / 60)} min`],
        ...Object.entries(facts)
    ];
    const w = Math.max(...rows.map(r => r[0].length));
    return [
        'What happened (what you did, what you expected, what you saw instead):',
        '',
        '',
        '--- about the station ---',
        ...rows.map(([k, v]) => `${k.padEnd(w)}  ${v == null || v === '' ? '—' : blank(typeof v === 'object' ? JSON.stringify(v) : v)}`),
        '',
        '--- the last lines of its log ---',
        ...lastLogLines(60)
    ].join('\n');
}
