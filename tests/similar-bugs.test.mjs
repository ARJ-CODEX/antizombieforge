// AntiZombieForge similar-bugs audit regression tests by A.R.J (2026-12-17, group 6).
// Fixture /proc trees only; no real process is ever signaled.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { Engine } = require('../engine.js');
const OWN = process.getuid();
const read = f => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('export guard realpaths final symlink; journal queue cannot be poisoned', () => {
  const main = read('main.js');
  assert.match(main, /lst\.isSymbolicLink\(\)[\s\S]*?realpath\(resolved\)/,
    'final-component symlink into /proc,/sys,/dev cannot bypass the parent check');
  assert.match(main, /flag: 'wx'/, 'unique journal/settings tmp opened exclusively');
  assert.match(main, /historyWriteQueue\.catch\(\(\) => \{\}\)\.then\(/,
    'one failed journal write must not silently drop every later save');
  assert.doesNotMatch(main + read('engine.js') + read('app.js'), /\.unref\(\)/);
});

test('stale-file scan filters .pid/.lock before the cap', async () => {
  const procRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'azf-proc-'));
  fs.writeFileSync(path.join(procRoot, 'stat'), 'cpu  1 2 3\nbtime 1700000000\n');
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'azf-user-'));
  for (let i = 0; i < 600; i++) fs.writeFileSync(path.join(userDir, `unrelated-${i}.txt`), 'x');
  fs.writeFileSync(path.join(userDir, 'old.pid'), '31337\n');
  const engine = new Engine({ procRoot, ownUid: OWN, selfPid: 900,
    userDirs: [userDir], signal: () => {} });
  const snap = await engine.scan();
  assert.equal(snap.staleFiles.length, 1);
  assert.match(snap.staleFiles[0].path, /old\.pid$/);
  assert.equal(snap.staleFiles[0].stale, true);
});
