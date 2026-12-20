// Loaded before every test file (npm test: node --import): tests that load engine/config.js
// without LT_DATA would otherwise save into the real data/ folder, and collide doing it.
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
if (!process.env.LT_DATA) process.env.LT_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'lt-test-'));
process.env.LT_NO_UPDATES = '1';   // engines started by tests don't ask GitHub for releases
