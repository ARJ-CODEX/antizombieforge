// AntiZombieForge MiniMax-pattern regression tests by A.R.J.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const core = require('../core.js');
const { Engine } = require('../engine.js');
const OWN = process.getuid();

function makeEngine(userDirs) {
  const procRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'azf-proc-'));
  fs.writeFileSync(path.join(procRoot, 'stat'), 'cpu  1 2 3\nbtime 1700000000\n');
  return new Engine({ procRoot, ownUid: OWN, selfPid: 900, userDirs, signal: () => {} });
}

test('symlinked scanned folder is never listed or deleted through', async () => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'azf-outside-'));
  const stale = path.join(outside, 'old.pid');
  fs.writeFileSync(stale, '31337\n');
  const linkParent = fs.mkdtempSync(path.join(os.tmpdir(), 'azf-link-'));
  const link = path.join(linkParent, 'cache');
  fs.symlinkSync(outside, link);
  const engine = makeEngine([link]);
  const snap = await engine.scan();
  assert.deepEqual(snap.staleFiles, []);
  const plan = await engine.createPlan({ action: 'remove-stale-file', path: stale });
  assert.equal(plan.ok, false);
  assert.equal(fs.existsSync(stale), true);
});

test('traversal and system stale-file paths are refused', async () => {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'azf-user-'));
  const engine = makeEngine([userDir]);
  for (const p of [path.join(userDir, '..', '..', 'proc', 'x.pid'), '/proc/1/x.pid',
                   '/sys/x.lock', path.join(userDir, 'not-a-pid.txt')]) {
    const plan = await engine.createPlan({ action: 'remove-stale-file', path: p });
    assert.equal(plan.ok, false, p);
  }
  assert.equal(core.isForbiddenSystemPath('/home/u/../../dev/null'), true);
  assert.equal(core.isForbiddenSystemPath('/home/u/.cache/x.pid'), false);
  assert.equal(await engine.safeUserDir('/proc'), null);
  assert.equal(await engine.safeUserDir(userDir), fs.realpathSync(userDir));
});

test('history journal writes are serialized with unique tmp files', () => {
  const main = fs.readFileSync(new URL('../main.js', import.meta.url), 'utf8');
  assert.match(main, /historyWriteQueue/);
  assert.match(main, /\.tmp-' \+ process\.pid/);
  assert.doesNotMatch(main, /userFile\(name\) \+ '\.tmp';/);
});

test('CSP stays strict and no inline style attributes exist', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const app = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  assert.match(html, /style-src 'self'/);
  assert.doesNotMatch(html, /unsafe-inline/);
  assert.doesNotMatch(html + app, /\sstyle\s*=/);
  assert.doesNotMatch(app, /\.style\.(width|transform)/);
});
