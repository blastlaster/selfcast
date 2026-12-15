/* Small things the commands share. */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

// Where the last station was set up (no secrets): ~/.selfcast.json
const FILE = path.join(process.env.SELFCAST_STATE_DIR || os.homedir(), '.selfcast.json');

export function remembered() {
    try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; }
}

export function remember(station) {
    try { fs.writeFileSync(FILE, JSON.stringify({ ...station, at: new Date().toISOString() }, null, 2)); } catch { /* only a convenience */ }
}

export function openBrowser(url) {
    const cmd = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
        : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
    if (process.env.SELFCAST_NO_BROWSER) return;
    try { spawn(cmd[0], cmd[1], { detached: true, stdio: 'ignore', windowsHide: true }).unref(); } catch {}
}

/** ssh's arguments for root@host or root@host:port (SELFCAST_SSH_ARGS: more of them, like "-i ~/.ssh/other"). */
export function sshArgs(target) {
    const m = /^(.*?)(?::(\d{1,5}))?$/.exec(target);
    const extra = (process.env.SELFCAST_SSH_ARGS || '').split(/\s+/).filter(Boolean);
    return [...extra, ...(m[2] ? ['-p', m[2]] : []), m[1]];
}

/**
 * The ssh to run. On Windows, Windows' own (System32\OpenSSH) when it's there: it uses the
 * Windows SSH agent, where a key with a passphrase is usually unlocked. Another ssh first on
 * the PATH (Git's, say) can't use that agent and would stop at the passphrase.
 * SELFCAST_SSH: a different one.
 */
export function sshBin() {
    if (process.env.SELFCAST_SSH) return process.env.SELFCAST_SSH;
    if (process.platform === 'win32') {
        const win = path.join(process.env.WINDIR || 'C:\\Windows', 'System32', 'OpenSSH', 'ssh.exe');
        if (fs.existsSync(win)) return win;
    }
    return 'ssh';
}
