/* AntiZombieForge simulation by A.R.J.
   Spawns only its own fixture processes (Python helpers in a temp dir),
   detects a real zombie and a real orphan through the real /proc, exercises
   the SIGCHLD/reap path and orphan termination, and always cleans up.
   No other process is ever signaled. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { Engine } = require('../engine.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'azf-sim-'));
const engine = new Engine({ userDirs: [tmp] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
function check(name, cond, extra = '') {
  console.log((cond ? 'PASS' : 'FAIL') + ' ' + name + (extra ? ' — ' + extra : ''));
  if (!cond) failures++;
}
async function waitFor(fn, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const v = await fn();
    if (v) return v;
    await sleep(150);
  }
  return null;
}

/* Fixture parent: blocks SIGCHLD, forks a child that exits at once (real
   zombie), writes the child PID, then waits for a "go" file before
   unblocking SIGCHLD, at which point its handler reaps the child. */
const zombieParent = `
import os, signal, sys, time
ready, go = sys.argv[1], sys.argv[2]
def reap(sig, frame):
    try:
        while os.waitpid(-1, os.WNOHANG)[0] > 0:
            pass
    except ChildProcessError:
        pass
signal.signal(signal.SIGCHLD, reap)
signal.pthread_sigmask(signal.SIG_BLOCK, [signal.SIGCHLD])
pid = os.fork()
if pid == 0:
    os._exit(7)
with open(ready, 'w') as f:
    f.write(str(pid))
while not os.path.exists(go):
    time.sleep(0.05)
signal.pthread_sigmask(signal.SIG_UNBLOCK, [signal.SIGCHLD])
time.sleep(0.5)
reap(None, None)
time.sleep(30)
`;

/* Fixture orphan: intermediate child forks a grandchild that sleeps,
   intermediate exits, grandchild is reparented (to PID 1 or a subreaper). */
const orphanMaker = `
import os, sys, time
ready = sys.argv[1]
pid = os.fork()
if pid == 0:
    g = os.fork()
    if g == 0:
        with open(ready, 'w') as f:
            f.write(str(os.getpid()))
        time.sleep(60)
        os._exit(0)
    os._exit(0)
os.waitpid(pid, 0)
time.sleep(60)
`;

const children = [];
function launch(script, args) {
  const file = path.join(tmp, 'fixture-' + children.length + '.py');
  fs.writeFileSync(file, script);
  const child = spawn('python3', [file].concat(args), { stdio: 'ignore' });
  children.push(child);
  return child;
}

async function main() {
  // --- real zombie ---
  const readyZ = path.join(tmp, 'zombie.ready');
  const goZ = path.join(tmp, 'zombie.go');
  const parent = launch(zombieParent, [readyZ, goZ]);
  const zombiePid = await waitFor(() => fs.existsSync(readyZ) && Number(fs.readFileSync(readyZ, 'utf8')));
  check('zombie fixture started', !!zombiePid, 'zombie pid ' + zombiePid + ', parent pid ' + parent.pid);

  const found = await waitFor(async () => {
    const snap = await engine.scan();
    return snap.zombies.find(z => z.pid === zombiePid);
  });
  check('real zombie detected via /proc', !!found,
    found ? `parent ${found.parentName} (${found.ppid}), age ${found.ageSec}s` : 'not found');
  if (found) {
    check('zombie parent identified correctly', found.ppid === parent.pid);
    check('explanation says zombie cannot be killed', /cannot be killed/.test(found.explanation.join(' ')));

    const direct = await engine.createPlan({ action: 'terminate-orphan', pid: found.pid, starttime: found.starttime });
    check('direct zombie termination refused', direct.ok === false);

    const plan = await engine.createPlan({ action: 'nudge-parent', pid: found.pid, starttime: found.starttime });
    check('nudge plan created with preview', plan.ok && /SIGCHLD/.test(plan.preview.lines.join(' ')));
    const nudge = await engine.executePlan(plan.token);
    check('SIGCHLD nudge executed', nudge.ok === true, nudge.message || nudge.error);
    // Parent still has SIGCHLD blocked; release it so its handler reaps.
    fs.writeFileSync(goZ, 'go');
    const reaped = await waitFor(async () => {
      const snap = await engine.scan();
      return !snap.zombies.some(z => z.pid === zombiePid);
    });
    check('zombie reaped after parent unblocked SIGCHLD', !!reaped);
  }

  // --- real orphan ---
  const readyO = path.join(tmp, 'orphan.ready');
  const maker = launch(orphanMaker, [readyO]);
  const orphanPid = await waitFor(() => fs.existsSync(readyO) && Number(fs.readFileSync(readyO, 'utf8')));
  check('orphan fixture started', !!orphanPid, 'orphan pid ' + orphanPid);
  const orphan = await waitFor(async () => {
    const snap = await engine.scan();
    return snap.orphans.find(o => o.pid === orphanPid);
  });
  check('real orphan detected via /proc', !!orphan,
    orphan ? orphan.orphanReason : 'not listed as orphan');
  if (orphan) {
    // Cancel path first: cancelled plan must not signal.
    const cancelPlan = await engine.createPlan({ action: 'terminate-orphan', pid: orphan.pid, starttime: orphan.starttime });
    engine.cancelPlan(cancelPlan.token);
    const cancelled = await engine.executePlan(cancelPlan.token);
    check('cancelled orphan plan does not execute', cancelled.ok === false);
    const stillThere = await engine.readProc(orphanPid);
    check('orphan still alive after cancel', !!stillThere && stillThere.state !== 'Z');

    const plan = await engine.createPlan({ action: 'terminate-orphan', pid: orphan.pid, starttime: orphan.starttime, escalate: true });
    check('orphan terminate plan created', plan.ok === true);
    const res = await engine.executePlan(plan.token);
    check('orphan terminated via SIGTERM', res.ok === true, res.message || res.error);
    const gone = await waitFor(async () => {
      const p = await engine.readProc(orphanPid);
      return !p || p.state === 'Z' || p.starttime !== orphan.starttime;
    });
    check('orphan process is gone', !!gone);
  }

  // --- stale file against real dirs ---
  const stalePath = path.join(tmp, 'leftover.pid');
  fs.writeFileSync(stalePath, '3999999\n');
  const filePlan = await engine.createPlan({ action: 'remove-stale-file', path: stalePath });
  const fileRes = filePlan.ok ? await engine.executePlan(filePlan.token) : filePlan;
  check('stale pid file removed', fileRes.ok === true && !fs.existsSync(stalePath));

  // --- history recorded ---
  check('history recorded actions', engine.history.length >= 3,
    engine.history.map(h => h.kind).join(','));
}

main()
  .catch(err => { console.error('FAIL simulation error: ' + (err && err.stack || err)); failures++; })
  .finally(async () => {
    for (const child of children) {
      try { child.kill('SIGTERM'); } catch { /* already gone */ }
    }
    await sleep(400);
    for (const child of children) {
      try { child.kill('SIGKILL'); } catch { /* already gone */ }
    }
    fs.rmSync(tmp, { recursive: true, force: true });
    console.log(failures === 0 ? 'SIMULATION OK' : 'SIMULATION FAILED (' + failures + ')');
    process.exit(failures === 0 ? 0 : 1);
  });
