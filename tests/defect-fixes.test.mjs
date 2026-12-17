// Defect-fix regressions by A.R.J (2026-12-17): list signature guards and
// silent caps. Fixture /proc trees only; no real process is ever signaled,
// and this app spawns no child processes (setsid lesson is N/A here).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { Engine } = require('../engine.js');
const core = require('../core.js');
const OWN = process.getuid();
const read = f => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

function statLine({ pid, comm, state = 'S', ppid = 1, session = pid, starttime = '1000' }) {
  const rest = [state, ppid, pid, session, 0, -1, 4194560, 100, 0, 0, 0,
    10, 5, 0, 0, 20, 0, 1, 0, starttime, 1000000, 500];
  return `${pid} (${comm}) ${rest.join(' ')} 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0\n`;
}
function makeEngine(userDir) {
  const procRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'azf-defect-'));
  fs.writeFileSync(path.join(procRoot, 'stat'), 'cpu  1 2 3\nbtime 1700000000\n');
  for (const p of [
    { pid: 1, comm: 'systemd', ppid: 0, session: 1, uid: 0 },
    { pid: 900, comm: 'antizombieforge', ppid: 800, session: 800 },
    { pid: 800, comm: 'shell', ppid: 1, session: 800 },
  ]) {
    const dir = path.join(procRoot, String(p.pid));
    fs.mkdirSync(path.join(dir, 'fd'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'stat'), statLine(p));
    fs.writeFileSync(path.join(dir, 'status'),
      `Name:\t${p.comm}\nUid:\t${p.uid ?? OWN}\t${p.uid ?? OWN}\t${p.uid ?? OWN}\t${p.uid ?? OWN}\n`);
    fs.writeFileSync(path.join(dir, 'cmdline'), p.comm + '\0');
  }
  return new Engine({ procRoot, ownUid: OWN, selfPid: 900, userDirs: [userDir],
    signal: () => assert.fail('no signal expected') });
}

test('cap honesty: stale-file scan above 500 per folder is flagged truncated', async () => {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'azf-stale-cap-'));
  for (let i = 0; i < 510; i++)
    fs.writeFileSync(path.join(userDir, `worker${i}.pid`), '3999999\n');
  const engine = makeEngine(userDir);
  const snap = await engine.scan();
  assert.equal(snap.staleFilesTruncated, true);
  assert.equal(snap.staleFilesTotal, 510);
  assert.equal(snap.staleFilesLimit, 500);
  assert.equal(snap.staleFiles.length, 500);
  const report = engine.buildReport(snap);
  assert.equal(report.staleFilesTruncated, true);
  assert.match(core.buildReportText(report), /truncated: showing 500 of 510/);
});

test('cap honesty: below the cap nothing is flagged; history drops are counted', async () => {
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'azf-stale-ok-'));
  fs.writeFileSync(path.join(userDir, 'one.pid'), '3999999\n');
  const engine = makeEngine(userDir);
  const snap = await engine.scan();
  assert.equal(snap.staleFilesTruncated, false);
  assert.equal(snap.staleFilesTotal, 1);
  for (let i = 0; i < 250; i++) engine.logHistory('scan', `entry ${i}`);
  assert.equal(engine.history.length, 200);
  assert.equal(engine.historyDropped, 50, 'journal cap drops are counted, not silent');
  const report = engine.buildReport(snap);
  assert.equal(report.historyTruncated, true);
  assert.equal(report.historyTotal, 200);
  assert.equal(report.historyDropped, 50);
  assert.match(core.buildReportText(report), /truncated: showing the most recent 50 of 200/);
});

test('signature guard (static): lists skip unchanged rebuilds, preserve focus/checked/scroll', () => {
  const app = read('app.js');
  assert.match(app, /const listSignatures = new WeakMap\(\)/);
  assert.match(app, /if \(listSignatures\.get\(container\) === signature && container\.childElementCount\) return;/,
    'unchanged watch scan does not rebuild the lists');
  assert.match(app, /k === 'ageSec' \? fmtAge\(v\) : v/,
    'age signed by displayed text so unchanged scans stay unchanged');
  assert.match(app, /next\.focus\(\{ preventScroll: true \}\)/, 'focus restored after changed rebuild');
  assert.match(app, /window\.scrollTo\(window\.scrollX, scrollY\)/, 'scroll restored');
  assert.match(app, /snapshot\.staleFilesTruncated/, 'stale truncation notice in UI');
  assert.match(app, /data\.truncated/, 'history truncation notice in UI');
  const main = read('main.js');
  assert.match(main, /truncated: engine\.history\.length > 100 \|\| engine\.historyDropped > 0/,
    'history IPC carries the truncated flag');
});
