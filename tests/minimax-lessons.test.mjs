// GameBoostForge MiniMax-lesson regression tests by A.R.J (2026-12-17).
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

function statLine({ pid, comm, state = 'S', ppid = 1, session = pid, starttime = '1000' }) {
  const rest = [state, ppid, pid, session, 0, -1, 4194560, 100, 0, 0, 0,
    10, 5, 0, 0, 20, 0, 1, 0, starttime, 1000000, 500];
  return `${pid} (${comm}) ${rest.join(' ')} 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0\n`;
}
function makeEngine(procs, opts = {}) {
  const procRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'azf-lessons-'));
  fs.writeFileSync(path.join(procRoot, 'stat'), 'cpu  1 2 3\nbtime 1700000000\n');
  for (const p of procs) {
    const dir = path.join(procRoot, String(p.pid));
    fs.mkdirSync(path.join(dir, 'fd'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'stat'), statLine(p));
    fs.writeFileSync(path.join(dir, 'status'),
      `Name:\t${p.comm}\nUid:\t${p.uid ?? OWN}\t${p.uid ?? OWN}\t${p.uid ?? OWN}\t${p.uid ?? OWN}\n`);
    fs.writeFileSync(path.join(dir, 'cmdline'), p.comm + '\0');
  }
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'azf-lessons-user-'));
  const signals = [];
  const engine = new Engine({ procRoot, ownUid: OWN, selfPid: 900,
    userDirs: [userDir], signal: (pid, sig) => signals.push({ pid, sig }),
    onHistory: opts.onHistory });
  return { engine, procRoot, signals };
}
const BASE = [
  { pid: 1, comm: 'systemd', ppid: 0, session: 1, uid: 0 },
  { pid: 900, comm: 'antizombieforge', ppid: 800, session: 800 },
  { pid: 800, comm: 'shell', ppid: 1, session: 800 },
  { pid: 100, comm: 'parent', ppid: 1, session: 100 },
];

test('cap: scan counts beyond 256 zombies (no read-back cap)', async () => {
  const zombies = Array.from({ length: 300 }, (_, i) => ({
    pid: 1000 + i, comm: 'deadchild', state: 'Z', ppid: 100, session: 100,
    starttime: String(2000 + i),
  }));
  const { engine } = makeEngine([...BASE, ...zombies]);
  const snap = await engine.scan();
  assert.equal(snap.counts.zombies, 300);
  assert.equal(snap.total, BASE.length + 300);
  // Stale-file scan filters .pid/.lock before its 500 cap; asserted in
  // tests/similar-bugs.test.mjs.
});

test('dismiss-busy guard: cancelling a plan mid-execution cannot stop or reuse it', async () => {
  const { engine, signals } = makeEngine([...BASE,
    { pid: 101, comm: 'deadchild', state: 'Z', ppid: 100, session: 100, starttime: '3000' }]);
  const plan = await engine.createPlan(
    { action: 'nudge-parent', pid: 101, starttime: '3000' });
  assert.equal(plan.ok, true, JSON.stringify(plan));
  const executing = engine.executePlan(plan.token);
  // The token was consumed synchronously: dismiss/second execute both fail.
  assert.deepEqual(engine.cancelPlan(plan.token), { ok: false });
  const second = await engine.executePlan(plan.token);
  assert.equal(second.ok, false);
  const result = await executing;
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(signals, [{ pid: 100, sig: 'SIGCHLD' }],
    'exactly one signal despite cancel + double-execute attempts');
});

test('recovery/history overwrite: journal keeps newest 200 and hands out copies', () => {
  let handed = null;
  const { engine } = makeEngine(BASE, { onHistory: h => { handed = h; } });
  for (let i = 0; i < 250; i++) engine.logHistory('scan', `entry ${i}`);
  assert.equal(engine.history.length, 200);
  assert.equal(engine.history[0].detail, 'entry 50');
  assert.equal(engine.history[199].detail, 'entry 249');
  handed.push({ at: 'x', kind: 'evil', detail: 'injected' });
  assert.equal(engine.history.length, 200, 'mutating the copy cannot corrupt the journal');
});

test('timer: watch coalesces scans, pauses hidden, no unref anywhere (static)', () => {
  const app = read('app.js');
  assert.match(app, /if \(scanning\) \{ scanQueued = true; return; \}/,
    'a scan requested mid-scan is queued, never silently dropped');
  assert.match(app, /if \(scanQueued\) \{ scanQueued = false; scan\('watch'\); \}/);
  assert.match(app, /setInterval\(\(\) => \{ if \(!document\.hidden\) scan\('watch'\); \}/);
  assert.match(app, /showAlert\('Scan failed: '/, 'watch failure is visible');
  for (const f of ['app.js', 'main.js', 'engine.js', 'core.js'])
    assert.doesNotMatch(read(f), /\.unref\(\)/, `${f}: no unref timer`);
  // No child processes at all: spawn-hang/orphan lesson is N/A here.
  for (const f of ['app.js', 'main.js', 'engine.js'])
    assert.doesNotMatch(read(f), /child_process|execFile|spawn\(/, f);
});

test('busy/focus (static): execute is single-flight; render never touches the modal', () => {
  const app = read('app.js');
  assert.match(app, /if \(!pendingPlan \|\| !pendingPlan\.token \|\| arjActionRunning\) return;/);
  const render = app.slice(app.indexOf('function render()'),
    app.indexOf('/* ---------- scan & watch'));
  assert.doesNotMatch(render, /modal|pendingPlan/,
    'watch re-render cannot dismiss a pending confirmation');
  assert.match(app, /listSignatures\.get\(container\) === signature/,
    'unchanged watch scan skips the list rebuild, so focus survives');
  assert.match(app, /next\.focus\(\{ preventScroll: true \}\)/,
    'changed rebuild restores focus to the matching action button');
});
