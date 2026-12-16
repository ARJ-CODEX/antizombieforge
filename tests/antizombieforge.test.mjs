/* AntiZombieForge unit tests by A.R.J. Fixture /proc trees only;
   no real process is ever signaled (signal function is injected). */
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

function statLine({ pid, comm, state = 'S', ppid = 1, pgrp = pid, session = pid, starttime = '1000' }) {
  const rest = [state, ppid, pgrp, session, 0, -1, 4194560, 100, 0, 0, 0, 10, 5, 0, 0, 20, 0, 1, 0, starttime, 1000000, 500];
  return `${pid} (${comm}) ${rest.join(' ')} 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0\n`;
}

function makeProcTree(procs, opts = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'azf-proc-'));
  fs.writeFileSync(path.join(root, 'stat'), 'cpu  1 2 3\nbtime 1700000000\n');
  fs.mkdirSync(path.join(root, 'net'));
  fs.writeFileSync(path.join(root, 'net', 'tcp'),
    '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n' +
    '   0: 0100007F:1F90 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 424242 1 0000 100 0 0 10 0\n' +
    '   1: 00000000:0050 00000000:0000 01 00000000:00000000 00:00000000 00000000  1000        0 999999 1 0000 100 0 0 10 0\n');
  for (const p of procs) {
    const dir = path.join(root, String(p.pid));
    fs.mkdirSync(path.join(dir, 'fd'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'stat'), statLine(p));
    fs.writeFileSync(path.join(dir, 'status'), `Name:\t${p.comm}\nUid:\t${p.uid ?? OWN}\t${p.uid ?? OWN}\t${p.uid ?? OWN}\t${p.uid ?? OWN}\n`);
    fs.writeFileSync(path.join(dir, 'cmdline'), (p.cmdline || p.comm).split(' ').join('\0') + '\0');
    if (p.socketInode) fs.symlinkSync(`socket:[${p.socketInode}]`, path.join(dir, 'fd', '3'));
  }
  return root;
}

function makeEngine(procs, opts = {}) {
  const procRoot = makeProcTree(procs);
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'azf-user-'));
  const signals = [];
  const engine = new Engine({
    procRoot, ownUid: OWN, selfPid: opts.selfPid || 900,
    userDirs: [userDir],
    signal: (pid, sig) => { signals.push({ pid, sig }); if (opts.onSignal) opts.onSignal(pid, sig, procRoot); },
    now: opts.now,
  });
  return { engine, procRoot, userDir, signals };
}

const BASE = [
  { pid: 1, comm: 'systemd', ppid: 0, session: 1, uid: 0 },
  { pid: 900, comm: 'antizombieforge', ppid: 800, session: 800, uid: OWN },
  { pid: 800, comm: 'shell', ppid: 1, session: 800, uid: OWN },
];

test('parseStat handles comm with spaces and parentheses', () => {
  const p = core.parseStat(statLine({ pid: 42, comm: 'my (weird) proc', state: 'Z', ppid: 7, starttime: '123456' }));
  assert.equal(p.pid, 42);
  assert.equal(p.comm, 'my (weird) proc');
  assert.equal(p.state, 'Z');
  assert.equal(p.ppid, 7);
  assert.equal(p.starttime, '123456');
});

test('parseStat rejects garbage and out-of-range pids', () => {
  assert.equal(core.parseStat('nonsense'), null);
  assert.equal(core.parseStat(statLine({ pid: 99999999, comm: 'x' })), null);
  assert.equal(core.parseStat(null), null);
});

test('sanitizeName strips control and escape characters', () => {
  assert.equal(core.sanitizeName('evil\u001b[31m<script>\u0000name'), 'evil [31m<script> name');
  assert.ok(!core.sanitizeName('a'.repeat(200)).includes('a'.repeat(100)));
});

test('classify finds zombies with parent info and orphans by both rules', () => {
  const procs = [
    { pid: 1, comm: 'systemd', state: 'S', ppid: 0, session: 1, uid: 0, starttime: '1', ageSec: 999 },
    { pid: 100, comm: 'parent', state: 'S', ppid: 1, session: 100, uid: OWN, starttime: '2', ageSec: 500 },
    { pid: 101, comm: 'deadchild', state: 'Z', ppid: 100, session: 100, uid: OWN, starttime: '3', ageSec: 60 },
    { pid: 102, comm: 'leftover', state: 'S', ppid: 1, session: 100, uid: OWN, starttime: '4', ageSec: 300 },
    { pid: 103, comm: 'normal', state: 'S', ppid: 100, session: 100, uid: OWN, starttime: '5', ageSec: 10 },
    { pid: 104, comm: 'lostsession', state: 'S', ppid: 100, session: 555, uid: OWN, starttime: '6', ageSec: 20 },
  ];
  const { zombies, orphans } = core.classify(procs, { ownUid: OWN, selfPid: 900 });
  assert.equal(zombies.length, 1);
  assert.equal(zombies[0].parentName, 'parent');
  assert.deepEqual(orphans.map(o => o.pid).sort(), [100, 102, 104]);
  assert.match(orphans.find(o => o.pid === 104).orphanReason, /session leader/);
});

test('critical blocklist covers system and session processes', () => {
  for (const name of ['systemd', 'dbus-daemon', 'gnome-shell', 'pipewire', 'Xorg', 'systemd-logind', 'kworker/0:1']) {
    assert.equal(core.isCritical({ pid: 50, comm: name }), true, name);
  }
  assert.equal(core.isCritical({ pid: 1, comm: 'anything' }), true);
  assert.equal(core.isCritical({ pid: 500, comm: 'myworker' }), false);
});

test('explanations are honest about zombies', () => {
  const lines = core.explainZombie({ comm: 'x', pid: 5, ppid: 4, parentName: 'p', parentState: 'S', ownUid: true, parentCritical: false });
  const text = lines.join(' ');
  assert.match(text, /already exited/);
  assert.match(text, /cannot be killed/);
  assert.match(text, /reparent to PID 1/);
});

test('parseNetFile keeps only listening sockets and decodes addresses', () => {
  const tcp = 'header\n 0: 0100007F:1F90 00000000:0000 0A a b c d 1000 0 111 1 0 100 0 0 10 0\n 1: 00000000:0050 00000000:0000 01 a b c d 1000 0 222 1 0 100 0 0 10 0\n';
  const socks = core.parseNetFile(tcp, 'tcp');
  assert.equal(socks.length, 1);
  assert.equal(socks[0].port, 8080);
  assert.equal(core.decodeAddress(socks[0].addressHex, 'tcp'), '127.0.0.1');
  assert.equal(core.decodeAddress('00000000000000000000000000000000', 'tcp6'), '::');
});

test('assessPidFile: dead pid stale, live matching pid current, reused pid stale', () => {
  assert.equal(core.assessPidFile('4242\n', null, 1700000100, 1700000000).stale, true);
  const live = { comm: 'worker', starttime: '500' }; // started 1700000005
  assert.equal(core.assessPidFile('4242', live, 1700000100, 1700000000).stale, false);
  assert.equal(core.assessPidFile('4242', live, 1700000001, 1700000000).stale, true);
  assert.equal(core.assessPidFile('not-a-pid', null, 0, 0).stale, false);
});

test('validateActionRequest rejects bad pids, starttimes, actions', () => {
  assert.equal(core.validateActionRequest({ action: 'terminate-orphan', pid: 1, starttime: '1' }), null);
  assert.equal(core.validateActionRequest({ action: 'terminate-orphan', pid: 50, starttime: 'x' }), null);
  assert.equal(core.validateActionRequest({ action: 'kill-everything', pid: 50, starttime: '1' }), null);
  assert.ok(core.validateActionRequest({ action: 'nudge-parent', pid: 50, starttime: '123' }));
});

test('scan over fixture tree: zombies, orphans, ports, stale files', async () => {
  const { engine, userDir } = makeEngine(BASE.concat([
    { pid: 100, comm: 'parent', ppid: 800, session: 800, uid: OWN, starttime: '2000' },
    { pid: 101, comm: 'deadchild', state: 'Z', ppid: 100, session: 800, uid: OWN, starttime: '3000' },
    { pid: 102, comm: 'leftover', ppid: 1, session: 800, uid: OWN, starttime: '4000', socketInode: 424242, cmdline: 'leftover --serve' },
  ]));
  fs.writeFileSync(path.join(userDir, 'old.pid'), '31337\n');
  fs.writeFileSync(path.join(userDir, 'live.pid'), '102\n');
  const snap = await engine.scan();
  assert.equal(snap.counts.zombies, 1);
  assert.equal(snap.zombies[0].parentName, 'parent');
  assert.ok(snap.orphans.some(o => o.pid === 102));
  assert.equal(snap.ports.length, 1);
  assert.equal(snap.ports[0].port, 8080);
  assert.equal(snap.ports[0].pid, 102);
  const stale = snap.staleFiles.find(f => f.path.endsWith('old.pid'));
  assert.equal(stale.stale, true);
  assert.equal(snap.staleFiles.find(f => f.path.endsWith('live.pid')).stale, false);
});

test('nudge plan: preview, single-use token, SIGCHLD only to parent', async () => {
  const { engine, signals } = makeEngine(BASE.concat([
    { pid: 100, comm: 'parent', ppid: 800, session: 800, uid: OWN, starttime: '2000' },
    { pid: 101, comm: 'deadchild', state: 'Z', ppid: 100, session: 800, uid: OWN, starttime: '3000' },
  ]));
  const plan = await engine.createPlan({ action: 'nudge-parent', pid: 101, starttime: '3000' });
  assert.equal(plan.ok, true);
  assert.match(plan.preview.lines.join(' '), /SIGCHLD/);
  const res = await engine.executePlan(plan.token);
  assert.equal(res.ok, true);
  assert.deepEqual(signals, [{ pid: 100, sig: 'SIGCHLD' }]);
  const reuse = await engine.executePlan(plan.token);
  assert.equal(reuse.ok, false);
  assert.equal(signals.length, 1);
});

test('plan tokens expire', async () => {
  let t = 1000000;
  const { engine, signals } = makeEngine(BASE.concat([
    { pid: 102, comm: 'leftover', ppid: 1, session: 800, uid: OWN, starttime: '4000' },
  ]), { now: () => t });
  const plan = await engine.createPlan({ action: 'terminate-orphan', pid: 102, starttime: '4000' });
  assert.equal(plan.ok, true);
  t += 61 * 1000;
  const res = await engine.executePlan(plan.token);
  assert.equal(res.ok, false);
  assert.equal(signals.length, 0);
});

test('cancelled plan never executes', async () => {
  const { engine, signals } = makeEngine(BASE.concat([
    { pid: 102, comm: 'leftover', ppid: 1, session: 800, uid: OWN, starttime: '4000' },
  ]));
  const plan = await engine.createPlan({ action: 'terminate-orphan', pid: 102, starttime: '4000' });
  assert.equal(engine.cancelPlan(plan.token).ok, true);
  assert.equal((await engine.executePlan(plan.token)).ok, false);
  assert.equal(signals.length, 0);
});

test('PID-reuse guard: identity change between plan and execute blocks signal', async () => {
  const { engine, procRoot, signals } = makeEngine(BASE.concat([
    { pid: 102, comm: 'leftover', ppid: 1, session: 800, uid: OWN, starttime: '4000' },
  ]));
  const plan = await engine.createPlan({ action: 'terminate-orphan', pid: 102, starttime: '4000' });
  // Simulate PID reuse: same PID, different starttime (different process).
  fs.writeFileSync(path.join(procRoot, '102', 'stat'),
    statLine({ pid: 102, comm: 'innocent', ppid: 1, session: 800, starttime: '9999' }));
  const res = await engine.executePlan(plan.token);
  assert.equal(res.ok, false);
  assert.match(res.error, /reused/);
  assert.equal(signals.length, 0);
});

test('terminate orphan: SIGTERM, exit detected, no SIGKILL without escalation', async () => {
  const { engine, signals } = makeEngine(BASE.concat([
    { pid: 102, comm: 'leftover', ppid: 1, session: 800, uid: OWN, starttime: '4000' },
  ]), { onSignal: (pid, sig, procRoot) => {
    if (sig === 'SIGTERM') fs.rmSync(path.join(procRoot, String(pid)), { recursive: true, force: true });
  } });
  const plan = await engine.createPlan({ action: 'terminate-orphan', pid: 102, starttime: '4000', escalate: false });
  const res = await engine.executePlan(plan.token);
  assert.equal(res.ok, true);
  assert.deepEqual(signals, [{ pid: 102, sig: 'SIGTERM' }]);
});

test('terminate orphan with escalation: SIGKILL only after wait', async () => {
  const { engine, signals } = makeEngine(BASE.concat([
    { pid: 102, comm: 'stubborn', ppid: 1, session: 800, uid: OWN, starttime: '4000' },
  ]), { onSignal: (pid, sig, procRoot) => {
    if (sig === 'SIGKILL') fs.rmSync(path.join(procRoot, String(pid)), { recursive: true, force: true });
  } });
  const started = Date.now();
  const plan = await engine.createPlan({ action: 'terminate-orphan', pid: 102, starttime: '4000', escalate: true });
  const res = await engine.executePlan(plan.token);
  assert.equal(res.ok, true);
  assert.deepEqual(signals.map(s => s.sig), ['SIGTERM', 'SIGKILL']);
  assert.ok(Date.now() - started >= 2900, 'SIGKILL must wait for SIGTERM grace period');
});

test('critical orphan and other-user orphan fail closed with preview only', async () => {
  const { engine, signals } = makeEngine(BASE.concat([
    { pid: 103, comm: 'pipewire', ppid: 1, session: 103, uid: OWN, starttime: '4000' },
    { pid: 104, comm: 'otherworker', ppid: 1, session: 104, uid: OWN + 1, starttime: '4000' },
  ]));
  const critical = await engine.createPlan({ action: 'terminate-orphan', pid: 103, starttime: '4000' });
  assert.equal(critical.ok, false);
  assert.match(critical.error, /blocklist/);
  const other = await engine.createPlan({ action: 'terminate-orphan', pid: 104, starttime: '4000' });
  assert.equal(other.ok, true);
  assert.equal(other.previewOnly, true);
  assert.match(other.preview.lines.join(' '), /pkexec kill -TERM 104/);
  assert.equal(signals.length, 0);
});

test('zombie cannot be terminated directly; critical parent cannot be terminated', async () => {
  const { engine } = makeEngine(BASE.concat([
    { pid: 105, comm: 'dbus-daemon', ppid: 1, session: 105, uid: OWN, starttime: '2000' },
    { pid: 106, comm: 'deadchild', state: 'Z', ppid: 105, session: 105, uid: OWN, starttime: '3000' },
  ]));
  const direct = await engine.createPlan({ action: 'terminate-orphan', pid: 106, starttime: '3000' });
  assert.equal(direct.ok, false);
  assert.match(direct.error, /zombie/);
  const parent = await engine.createPlan({ action: 'terminate-parent', pid: 106, starttime: '3000' });
  assert.equal(parent.ok, false);
  assert.match(parent.error, /critical/);
  const nudge = await engine.createPlan({ action: 'nudge-parent', pid: 106, starttime: '3000' });
  assert.equal(nudge.ok, true);
});

test('stale file removal re-checks and deletes only the stale file', async () => {
  const { engine, userDir } = makeEngine(BASE);
  const stalePath = path.join(userDir, 'old.pid');
  fs.writeFileSync(stalePath, '31337\n');
  const plan = await engine.createPlan({ action: 'remove-stale-file', path: stalePath });
  assert.equal(plan.ok, true);
  const res = await engine.executePlan(plan.token);
  assert.equal(res.ok, true);
  assert.equal(fs.existsSync(stalePath), false);
  // A file that becomes current between plan and execute is kept.
  const livePath = path.join(userDir, 'now.pid');
  fs.writeFileSync(livePath, '31338\n');
  const plan2 = await engine.createPlan({ action: 'remove-stale-file', path: livePath });
  fs.writeFileSync(livePath, '900\n'); // now points at a live process
  const res2 = await engine.executePlan(plan2.token);
  assert.equal(res2.ok, false);
  assert.equal(fs.existsSync(livePath), true);
});

test('hostile comm names are escaped in scan output', async () => {
  const { engine } = makeEngine(BASE.concat([
    { pid: 107, comm: 'x\u001b[2J<script>', state: 'Z', ppid: 800, session: 800, uid: OWN, starttime: '3000' },
  ]));
  const snap = await engine.scan();
  assert.ok(!snap.zombies[0].comm.includes('\u001b'));
  assert.ok(!JSON.stringify(snap).includes('\u001b'));
});

test('settings validation clamps watch interval', () => {
  assert.equal(core.validateSettings({ watchSec: 1 }).watchSec, 10);
  assert.equal(core.validateSettings({ watchSec: 30 }).watchSec, 30);
  assert.equal(core.validateSettings(null).ownOnly, true);
});

test('report text is factual and complete', async () => {
  const { engine } = makeEngine(BASE.concat([
    { pid: 101, comm: 'deadchild', state: 'Z', ppid: 800, session: 800, uid: OWN, starttime: '3000' },
  ]));
  const report = engine.buildReport(await engine.scan());
  const text = core.buildReportText(report);
  assert.match(text, /AntiZombieForge report by A\.R\.J/);
  assert.match(text, /cannot be killed directly/);
  assert.match(text, /deadchild/);
});

test('static safety: CSP, sandbox flags, no shell, no innerHTML with data', () => {
  const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
  const engineSrc = fs.readFileSync(path.join(root, 'engine.js'), 'utf8');
  assert.match(html, /connect-src 'none'/);
  assert.match(main, /contextIsolation: true/);
  assert.match(main, /nodeIntegration: false/);
  assert.match(main, /sandbox: true/);
  assert.match(main, /requestSingleInstanceLock/);
  assert.ok(!/child_process|exec\(|execSync|spawn\(/.test(main + engineSrc), 'no shell/child processes');
  assert.ok(!app.includes('innerHTML'), 'renderer must not use innerHTML');
  assert.ok(!/https?:\/\//.test(app.replace('https://github.com/ARJ-CODEX', '')), 'offline renderer');
});
