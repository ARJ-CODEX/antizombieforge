'use strict';
/* AntiZombieForge engine by A.R.J.
   Reads /proc directly (no shell, no external commands except an optional
   pkexec *preview* that is never executed by this app), and performs only
   confirmed, single-use, expiring plan actions after re-verifying the
   target identity (PID + starttime + UID) immediately before each signal,
   which guards against PID reuse. */
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const core = require('./core');

const PLAN_TTL_MS = 60 * 1000;
const TERM_WAIT_MS = 3000;

function defaultSignal(pid, sig) { process.kill(pid, sig); }

class Engine {
  constructor(opts = {}) {
    this.procRoot = opts.procRoot || '/proc';
    this.ownUid = opts.ownUid !== undefined ? opts.ownUid : (typeof process.getuid === 'function' ? process.getuid() : -1);
    this.selfPid = opts.selfPid || process.pid;
    this.signal = opts.signal || defaultSignal;
    this.now = opts.now || (() => Date.now());
    this.userDirs = opts.userDirs || null; // for stale-file scan; set by main
    this.plans = new Map();
    this.history = [];
    this.historyDropped = 0; // entries pushed out by the 200-entry journal cap
    this.onHistory = opts.onHistory || null;
  }

  logHistory(kind, detail) {
    const entry = { at: new Date(this.now()).toISOString(), kind, detail: core.sanitizeName(String(detail), 300) };
    this.history.push(entry);
    if (this.history.length > 200) {
      this.historyDropped += this.history.length - 200;
      this.history.splice(0, this.history.length - 200);
    }
    if (this.onHistory) { try { this.onHistory(this.history.slice()); } catch { /* persistence is best-effort */ } }
    return entry;
  }

  async readProc(pid, opts = {}) {
    const base = path.join(this.procRoot, String(pid));
    let statText;
    try { statText = await fsp.readFile(path.join(base, 'stat'), 'utf8'); }
    catch { return null; }
    const parsed = core.parseStat(statText);
    if (!parsed || parsed.pid !== pid) return null;
    let uid = null;
    try {
      const st = core.parseStatusUid(await fsp.readFile(path.join(base, 'status'), 'utf8'));
      if (st) uid = st.effective;
    } catch { /* process may have exited */ }
    if (uid === null) {
      try { uid = (await fsp.stat(base)).uid; } catch { return null; }
    }
    let cmdline = '';
    if (parsed.state !== 'Z' && opts.cmdline !== false) {
      try {
        const raw = await fsp.readFile(path.join(base, 'cmdline'), 'utf8');
        cmdline = core.sanitizeName(raw.split('\0').filter(Boolean).join(' '), 240);
      } catch { /* kernel thread or exited */ }
    }
    return Object.assign(parsed, { uid, cmdline });
  }

  async bootTime() {
    try { return core.parseBootTime(await fsp.readFile(path.join(this.procRoot, 'stat'), 'utf8')); }
    catch { return null; }
  }

  async scan() {
    const boot = await this.bootTime();
    let entries = [];
    try { entries = await fsp.readdir(this.procRoot); } catch { entries = []; }
    const pids = entries.filter(e => /^[0-9]+$/.test(e)).map(Number).filter(p => p >= 1 && p <= core.MAX_PID);
    const procs = [];
    const BATCH = 64;
    for (let i = 0; i < pids.length; i += BATCH) {
      const chunk = await Promise.all(pids.slice(i, i + BATCH).map(p => this.readProc(p, { cmdline: false }).catch(() => null)));
      for (const p of chunk) if (p) procs.push(p);
    }
    const nowSec = this.now() / 1000;
    for (const p of procs) {
      const started = core.startEpochSec(p.starttime, boot);
      p.ageSec = started === null ? null : Math.max(0, Math.floor(nowSec - started));
      p.startedAt = started === null ? null : new Date(started * 1000).toISOString();
    }
    // Ancestors of this app must never be signaled.
    const byPid = new Map(procs.map(p => [p.pid, p]));
    const ancestors = [];
    let cur = byPid.get(this.selfPid);
    let guard = 0;
    while (cur && cur.ppid > 1 && guard++ < 64) { ancestors.push(cur.ppid); cur = byPid.get(cur.ppid); }
    const { zombies, orphans, total } = core.classify(procs, { ownUid: this.ownUid, selfPid: this.selfPid, selfAncestors: ancestors });
    // Command lines are only displayed for orphans; read them lazily.
    await Promise.all(orphans.map(async o => {
      const full = await this.readProc(o.pid).catch(() => null);
      if (full && full.starttime === o.starttime) o.cmdline = full.cmdline;
    }));
    for (const z of zombies) z.explanation = core.explainZombie(z);
    for (const o of orphans) o.explanation = core.explainOrphan(o);
    const ports = await this.candidatePorts(zombies.concat(orphans));
    const stale = await this.scanStaleFiles(byPid, boot);
    const staleFiles = stale.files;
    return {
      generatedAt: new Date(this.now()).toISOString(),
      total, zombies, orphans, ports, staleFiles,
      staleFilesTruncated: stale.truncated,
      staleFilesTotal: stale.totalCandidates,
      staleFilesLimit: stale.limit,
      ownUid: this.ownUid,
      counts: {
        zombies: zombies.length,
        zombiesOwn: zombies.filter(z => z.ownUid).length,
        orphans: orphans.length,
        orphansOwnActionable: orphans.filter(o => o.ownUid && !o.critical && !o.isSelf && !o.isAncestor).length,
        staleFiles: staleFiles.filter(f => f.stale).length,
        candidatePorts: ports.length,
      },
    };
  }

  async candidatePorts(candidates) {
    if (!candidates.length) return [];
    const sockets = [];
    for (const proto of ['tcp', 'tcp6', 'udp', 'udp6']) {
      try {
        const text = await fsp.readFile(path.join(this.procRoot, 'net', proto), 'utf8');
        for (const s of core.parseNetFile(text, proto)) sockets.push(s);
      } catch { /* protocol not present */ }
    }
    if (!sockets.length) return [];
    const byInode = new Map(sockets.map(s => [s.inode, s]));
    const out = [];
    for (const cand of candidates) {
      let fds = [];
      try { fds = await fsp.readdir(path.join(this.procRoot, String(cand.pid), 'fd')); }
      catch { continue; } // other users' processes, or zombie with no fds
      for (const fd of fds) {
        let link = '';
        try { link = await fsp.readlink(path.join(this.procRoot, String(cand.pid), 'fd', fd)); }
        catch { continue; }
        const m = link.match(/^socket:\[(\d+)\]$/);
        if (!m) continue;
        const sock = byInode.get(m[1]);
        if (sock) out.push({ proto: sock.proto, address: core.decodeAddress(sock.addressHex, sock.proto), port: sock.port, pid: cand.pid, comm: cand.comm, kind: cand.state === 'Z' ? 'zombie' : 'orphan' });
      }
    }
    return out.sort((a, b) => a.port - b.port);
  }

  defaultUserDirs() {
    if (this.userDirs) return this.userDirs;
    const home = process.env.HOME || '';
    const dirs = [];
    if (process.env.XDG_RUNTIME_DIR) dirs.push(process.env.XDG_RUNTIME_DIR);
    if (home) dirs.push(path.join(home, '.cache'), path.join(home, '.local', 'run'));
    return dirs;
  }

  /* A scanned folder must be a real (non-symlink) folder whose real
     path is outside /proc, /sys, and /dev. A symlinked ~/.cache or a
     hostile XDG_RUNTIME_DIR must never redirect stale-file deletion. */
  async safeUserDir(dir) {
    if (typeof dir !== 'string' || !path.isAbsolute(dir)) return null;
    const resolved = path.resolve(dir);
    if (core.isForbiddenSystemPath(resolved)) return null;
    try {
      const lst = await fsp.lstat(resolved);
      if (!lst.isDirectory() || lst.isSymbolicLink()) return null;
      const real = await fsp.realpath(resolved);
      if (core.isForbiddenSystemPath(real)) return null;
      return real;
    } catch { return null; }
  }

  async scanStaleFiles(byPid, boot) {
    const results = [];
    const LIMIT = 500; // per scanned folder
    let totalCandidates = 0, truncated = false;
    for (const rawDir of this.defaultUserDirs()) {
      const dir = await this.safeUserDir(rawDir);
      if (!dir) continue;
      let names = [];
      try { names = await fsp.readdir(dir); } catch { continue; }
      // Filter first, cap second: slicing raw names first could sample
      // away every .pid/.lock file behind unrelated entries.
      const candidates = names.filter(n => /\.(pid|lock)$/i.test(n));
      totalCandidates += candidates.length;
      if (candidates.length > LIMIT) truncated = true;
      for (const name of candidates.slice(0, LIMIT)) {
        const full = path.join(dir, name);
        try {
          const lst = await fsp.lstat(full);
          if (!lst.isFile() || lst.isSymbolicLink()) continue;
          if (lst.uid !== this.ownUid) continue;
          if (lst.size > 4096) continue;
          const content = await fsp.readFile(full, 'utf8');
          const m = content.trim().match(/^(\d{1,7})\b/);
          const live = m ? (byPid.get(Number(m[1])) || null) : null;
          const assessed = core.assessPidFile(content, live, lst.mtimeMs / 1000, boot);
          results.push({ path: full, stale: assessed.stale, pid: assessed.pid, reason: assessed.reason, mtime: new Date(lst.mtimeMs).toISOString() });
        } catch { /* unreadable entries are skipped, never guessed */ }
      }
    }
    results.sort((a, b) => Number(b.stale) - Number(a.stale) || a.path.localeCompare(b.path));
    // The 500-per-folder cap is reported, never silent: counts derived
    // from `files` are lower bounds when truncated is true.
    return { files: results, truncated, totalCandidates, limit: LIMIT };
  }

  /* ---- Plan / confirm flow ------------------------------------------------
     createPlan validates against a FRESH scan and returns an exact preview
     plus a single-use token expiring in 60 seconds. executePlan re-verifies
     identity immediately before signaling. Other users' processes and
     critical processes fail closed: only a pkexec preview is produced. */

  prunePlans() {
    const t = this.now();
    for (const [token, plan] of this.plans) if (plan.expiresAt < t) this.plans.delete(token);
  }

  async createPlan(request) {
    this.prunePlans();
    const req = core.validateActionRequest(request);
    if (!req) return { ok: false, error: 'Invalid action request.' };
    const snap = await this.scan();

    if (req.action === 'remove-stale-file') {
      const file = snap.staleFiles.find(f => f.path === req.path);
      if (!file) return { ok: false, error: 'That file is no longer in the scanned user directories.' };
      if (!file.stale) return { ok: false, error: 'That file is not stale: ' + file.reason };
      return this.storePlan(req, {
        title: 'Remove stale PID/lock file',
        lines: ['Delete the file: ' + file.path, 'Why it is stale: ' + file.reason, 'Nothing else is deleted. The file is re-checked immediately before removal.'],
        danger: 'low',
      });
    }

    const zombie = snap.zombies.find(z => z.pid === req.pid && z.starttime === req.starttime);
    const orphan = snap.orphans.find(o => o.pid === req.pid && o.starttime === req.starttime);

    if (req.action === 'nudge-parent' || req.action === 'terminate-parent') {
      if (!zombie) return { ok: false, error: 'That zombie no longer exists (it may already have been reaped). Rescan to refresh.' };
      if (!core.isValidPid(zombie.ppid)) return { ok: false, error: 'The zombie has no valid parent PID to act on.' };
      const parent = await this.readProc(zombie.ppid);
      if (!parent) return { ok: false, error: 'The parent process no longer exists. Rescan: the zombie should have been reparented and reaped.' };
      req.parentPid = parent.pid;
      req.parentStarttime = parent.starttime;
      req.parentComm = parent.comm;
      if (parent.uid !== this.ownUid) {
        return { ok: true, previewOnly: true, preview: {
          title: 'Administrator action preview (not executed)',
          lines: [
            'The parent "' + parent.comm + '" (PID ' + parent.pid + ') belongs to UID ' + parent.uid + ', not to you (UID ' + this.ownUid + ').',
            'AntiZombieForge never signals other users\' processes.',
            'An administrator could review and run: pkexec kill -' + (req.action === 'nudge-parent' ? 'CHLD' : 'TERM') + ' ' + parent.pid,
            'Verify the PID and start time first; PIDs are reused.',
          ], danger: 'info',
        } };
      }
      if (req.action === 'nudge-parent') {
        return this.storePlan(req, {
          title: 'Send SIGCHLD nudge to the parent',
          lines: [
            'Send signal SIGCHLD to "' + parent.comm + '" (PID ' + parent.pid + '), the parent of zombie "' + zombie.comm + '" (PID ' + zombie.pid + ').',
            'SIGCHLD is the normal notification that a child exited. A correct parent responds by reaping the zombie, and the zombie entry disappears.',
            'This does not terminate anything. If the parent ignores SIGCHLD or never calls wait(), the zombie will remain; that is a bug in the parent program.',
            'The parent identity (PID + start time) is re-verified immediately before the signal.',
          ], danger: 'low',
        });
      }
      // terminate-parent: last resort
      if (core.isCritical(parent)) return { ok: false, error: 'The parent "' + parent.comm + '" is a critical system or session process and will never be terminated by AntiZombieForge. Use the SIGCHLD nudge instead.' };
      if (parent.pid === this.selfPid) return { ok: false, error: 'Refusing to terminate AntiZombieForge itself.' };
      return this.storePlan(req, {
        title: 'Terminate the parent (last resort)',
        lines: [
          'Send SIGTERM to "' + parent.comm + '" (PID ' + parent.pid + '), the parent of zombie "' + zombie.comm + '" (PID ' + zombie.pid + ').',
          'When the parent exits, the zombie is reparented to PID 1 (or the nearest subreaper), which reaps it immediately.',
          'Warning: this ends everything the parent was doing, including any other children and unsaved work in that program.',
          req.escalate ? 'If the parent is still alive after ' + (TERM_WAIT_MS / 1000) + ' seconds, SIGKILL will follow (you enabled escalation).' : 'No SIGKILL escalation: if the parent ignores SIGTERM, it keeps running and nothing more is sent.',
          'The parent identity (PID + start time + UID) is re-verified immediately before each signal.',
        ], danger: 'high',
      });
    }

    if (req.action === 'terminate-orphan') {
      if (zombie) return { ok: false, error: 'That process is a zombie: it has already exited and cannot be terminated. Act on its parent instead.' };
      if (!orphan) return { ok: false, error: 'That process is no longer listed as orphaned. Rescan to refresh.' };
      if (orphan.critical) return { ok: false, error: '"' + orphan.comm + '" is on the critical blocklist and will never be terminated by AntiZombieForge.' };
      if (orphan.isSelf || orphan.isAncestor) return { ok: false, error: 'Refusing to terminate AntiZombieForge or one of its own ancestors.' };
      if (orphan.uid !== this.ownUid) {
        return { ok: true, previewOnly: true, preview: {
          title: 'Administrator action preview (not executed)',
          lines: [
            '"' + orphan.comm + '" (PID ' + orphan.pid + ') belongs to UID ' + orphan.uid + ', not to you (UID ' + this.ownUid + ').',
            'AntiZombieForge never signals other users\' processes.',
            'An administrator could review and run: pkexec kill -TERM ' + orphan.pid,
            'Verify the PID and start time first; PIDs are reused.',
          ], danger: 'info',
        } };
      }
      return this.storePlan(req, {
        title: 'Terminate orphaned process',
        lines: [
          'Send SIGTERM to "' + orphan.comm + '" (PID ' + orphan.pid + ', age ' + core.fmtAge(orphan.ageSec) + ').',
          orphan.cmdline ? 'Command: ' + orphan.cmdline : 'Command line unavailable.',
          'Why it is listed: ' + orphan.orphanReason + '.',
          req.escalate ? 'If it is still alive after ' + (TERM_WAIT_MS / 1000) + ' seconds, SIGKILL will follow (you enabled escalation). SIGKILL prevents cleanup.' : 'No SIGKILL escalation: if it ignores SIGTERM, it keeps running and nothing more is sent.',
          'The process identity (PID + start time + UID) is re-verified immediately before each signal, so a reused PID is never signaled.',
        ], danger: 'medium',
      });
    }
    return { ok: false, error: 'Unknown action.' };
  }

  storePlan(req, preview) {
    const token = crypto.randomBytes(24).toString('hex');
    const plan = Object.assign({}, req, { token, expiresAt: this.now() + PLAN_TTL_MS, preview });
    this.plans.set(token, plan);
    return { ok: true, token, expiresInSec: PLAN_TTL_MS / 1000, preview };
  }

  cancelPlan(token) {
    if (typeof token !== 'string') return { ok: false };
    const had = this.plans.delete(token);
    if (had) this.logHistory('cancel', 'A planned action was cancelled before execution.');
    return { ok: had };
  }

  /* Re-read a process and confirm it is still exactly the planned instance. */
  async verifyIdentity(pid, starttime, expectUid) {
    const proc = await this.readProc(pid);
    if (!proc) return { ok: false, gone: true, error: 'PID ' + pid + ' no longer exists.' };
    if (proc.starttime !== starttime) return { ok: false, error: 'PID ' + pid + ' now belongs to a different process instance (start time changed; the PID was reused). Nothing was signaled.' };
    if (expectUid !== undefined && proc.uid !== expectUid) return { ok: false, error: 'PID ' + pid + ' changed owner. Nothing was signaled.' };
    return { ok: true, proc };
  }

  sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

  async executePlan(token) {
    this.prunePlans();
    if (typeof token !== 'string' || !/^[0-9a-f]{48}$/.test(token)) return { ok: false, error: 'Invalid plan token.' };
    const plan = this.plans.get(token);
    if (!plan) return { ok: false, error: 'This plan has expired or was already used. Create a new preview to continue.' };
    this.plans.delete(token); // single-use, whatever happens next

    try {
      if (plan.action === 'remove-stale-file') return await this.execRemoveStaleFile(plan);
      if (plan.action === 'nudge-parent') return await this.execNudge(plan);
      if (plan.action === 'terminate-orphan') return await this.execTerminate(plan, plan.pid, plan.starttime, 'orphan');
      if (plan.action === 'terminate-parent') return await this.execTerminate(plan, plan.parentPid, plan.parentStarttime, 'parent');
      return { ok: false, error: 'Unknown planned action.' };
    } catch (err) {
      const msg = 'Action failed: ' + core.sanitizeName(String(err && err.message || err), 200);
      this.logHistory('error', msg);
      return { ok: false, error: msg };
    }
  }

  async execNudge(plan) {
    const check = await this.verifyIdentity(plan.parentPid, plan.parentStarttime, this.ownUid);
    if (!check.ok) { this.logHistory('nudge', check.error); return { ok: false, error: check.error }; }
    this.signal(plan.parentPid, 'SIGCHLD');
    // Give the parent a brief moment to reap, then report honestly.
    await this.sleep(400);
    const zombieNow = await this.readProc(plan.pid);
    const reaped = !zombieNow || zombieNow.starttime !== plan.starttime || zombieNow.state !== 'Z';
    const detail = reaped
      ? 'SIGCHLD sent to parent PID ' + plan.parentPid + '; zombie PID ' + plan.pid + ' was reaped.'
      : 'SIGCHLD sent to parent PID ' + plan.parentPid + '; zombie PID ' + plan.pid + ' is still present. The parent may reap later, or it may be ignoring SIGCHLD / never calling wait().';
    this.logHistory('nudge', detail);
    return { ok: true, reaped, message: detail };
  }

  async execTerminate(plan, pid, starttime, role) {
    const check = await this.verifyIdentity(pid, starttime, this.ownUid);
    if (!check.ok) { this.logHistory('terminate', check.error); return { ok: false, error: check.error }; }
    if (core.isCritical(check.proc)) return { ok: false, error: '"' + check.proc.comm + '" is on the critical blocklist. Nothing was signaled.' };
    if (check.proc.state === 'Z') return { ok: false, error: 'PID ' + pid + ' is a zombie and cannot be terminated. Act on its parent instead.' };
    this.signal(pid, 'SIGTERM');
    const deadline = this.now() + TERM_WAIT_MS;
    let alive = true;
    while (this.now() < deadline) {
      await this.sleep(150);
      const now = await this.readProc(pid);
      if (!now || now.starttime !== starttime || now.state === 'Z') { alive = false; break; }
    }
    if (!alive) {
      const detail = 'SIGTERM sent to ' + role + ' "' + check.proc.comm + '" (PID ' + pid + '); it exited.';
      this.logHistory('terminate', detail);
      return { ok: true, message: detail };
    }
    if (!plan.escalate) {
      const detail = 'SIGTERM sent to ' + role + ' PID ' + pid + ', but it is still running after ' + (TERM_WAIT_MS / 1000) + ' seconds. No SIGKILL was sent because escalation was not enabled.';
      this.logHistory('terminate', detail);
      return { ok: true, stillRunning: true, message: detail };
    }
    const recheck = await this.verifyIdentity(pid, starttime, this.ownUid);
    if (!recheck.ok) { this.logHistory('terminate', recheck.error); return { ok: false, error: recheck.error }; }
    this.signal(pid, 'SIGKILL');
    await this.sleep(300);
    const after = await this.readProc(pid);
    const gone = !after || after.starttime !== starttime || after.state === 'Z';
    const detail = gone
      ? 'SIGTERM then SIGKILL sent to ' + role + ' "' + check.proc.comm + '" (PID ' + pid + '); it exited.'
      : 'SIGKILL sent to ' + role + ' PID ' + pid + ', but it is still present (it may be in uninterruptible disk wait).';
    this.logHistory('terminate', detail);
    return { ok: true, stillRunning: !gone, message: detail };
  }

  async execRemoveStaleFile(plan) {
    // Re-verify from scratch: same path, regular file, own UID, still stale.
    const boot = await this.bootTime();
    let lst;
    try { lst = await fsp.lstat(plan.path); } catch { return { ok: false, error: 'The file no longer exists.' }; }
    if (!lst.isFile() || lst.isSymbolicLink()) return { ok: false, error: 'The path is no longer a regular file. Nothing was deleted.' };
    if (lst.uid !== this.ownUid) return { ok: false, error: 'The file no longer belongs to you. Nothing was deleted.' };
    if (!/\.(pid|lock)$/i.test(path.basename(plan.path))) {
      return { ok: false, error: 'Only .pid or .lock files can be removed. Nothing was deleted.' };
    }
    // Resolve ".." and realpath the parent before the containment check,
    // so neither traversal nor a symlinked folder can escape the roots.
    const resolvedPath = path.resolve(plan.path);
    if (core.isForbiddenSystemPath(resolvedPath)) {
      return { ok: false, error: 'Refusing to delete inside a system folder. Nothing was deleted.' };
    }
    let realParent = null;
    try { realParent = await fsp.realpath(path.dirname(resolvedPath)); } catch {}
    const safeDirs = [];
    for (const d of this.defaultUserDirs()) {
      const safe = await this.safeUserDir(d);
      if (safe) safeDirs.push(safe);
    }
    if (!realParent || !safeDirs.includes(realParent)) {
      return { ok: false, error: 'The file is outside the scanned user directories. Nothing was deleted.' };
    }
    const content = await fsp.readFile(plan.path, 'utf8');
    const m = content.trim().match(/^(\d{1,7})\b/);
    const live = m ? await this.readProc(Number(m[1])) : null;
    const assessed = core.assessPidFile(content, live, lst.mtimeMs / 1000, boot);
    if (!assessed.stale) return { ok: false, error: 'The file is no longer stale: ' + assessed.reason + ' Nothing was deleted.' };
    await fsp.unlink(resolvedPath);
    let stillThere = true;
    try { await fsp.lstat(resolvedPath); } catch { stillThere = false; }
    if (stillThere) return { ok: false, error: 'Delete verification failed: the file is still present.' };
    const detail = 'Removed stale file ' + resolvedPath + ' (' + assessed.reason + ')';
    this.logHistory('remove-file', detail);
    return { ok: true, message: detail };
  }

  buildReport(snap) {
    return {
      app: 'AntiZombieForge', version: '1.0.2', author: 'A.R.J',
      generatedAt: snap.generatedAt, total: snap.total, ownUid: snap.ownUid,
      zombies: snap.zombies, orphans: snap.orphans, ports: snap.ports,
      staleFiles: snap.staleFiles,
      staleFilesTruncated: !!snap.staleFilesTruncated,
      staleFilesTotal: snap.staleFilesTotal != null ? snap.staleFilesTotal : snap.staleFiles.length,
      staleFilesLimit: snap.staleFilesLimit || 500,
      history: this.history.slice(-50),
      historyTotal: this.history.length,
      historyDropped: this.historyDropped,
      historyLimit: 50,
      historyTruncated: this.history.length > 50 || this.historyDropped > 0,
    };
  }
}

module.exports = { Engine, PLAN_TTL_MS, TERM_WAIT_MS };
