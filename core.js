'use strict';
/* AntiZombieForge core by A.R.J. Pure parsing, classification, validation,
   and explanation logic. No I/O, no signals: fully unit-testable. */

const MAX_PID = 4194304;
const STATES = { R: 'Running', S: 'Sleeping', D: 'Disk wait (uninterruptible)', Z: 'Zombie (defunct)', T: 'Stopped', t: 'Tracing stop', X: 'Dead', x: 'Dead', K: 'Wakekill', W: 'Waking', P: 'Parked', I: 'Idle' };

/* Critical system/session processes that AntiZombieForge will never signal,
   even when they belong to the current user. Matched on the sanitized
   kernel command name (comm), exact or by prefix. */
const CRITICAL_EXACT = new Set([
  'systemd', 'init', 'kthreadd', 'dbus-daemon', 'dbus-broker', 'gnome-shell',
  'kwin_wayland', 'kwin_x11', 'Xorg', 'Xwayland', 'pipewire', 'wireplumber',
  'pulseaudio', 'NetworkManager', 'sshd', 'login', 'gdm', 'gdm3', 'sddm',
  'lightdm', 'polkitd', 'accounts-daemon', 'udisksd', 'upowerd', 'cron',
  'rsyslogd', 'systemd-journal', 'systemd-udevd', 'systemd-logind',
  'systemd-resolved', 'systemd-network', 'systemd-timesync', 'wpa_supplicant',
  'ModemManager', 'bluetoothd', 'avahi-daemon', 'cupsd', 'snapd', 'dockerd',
  'containerd', 'dbus-launch', 'gnome-session-b', 'gnome-session', 'plasmashell',
  'xfce4-session', 'mate-session', 'cinnamon', 'mutter', 'weston', 'sway',
  'hyprland', 'antizombieforge', 'AntiZombieForge',
]);
const CRITICAL_PREFIXES = ['systemd-', 'kworker', 'ksoftirqd', 'migration/', 'rcu_', 'watchdog/', 'cpuhp/', 'irq/', 'pool_workqueue'];

function sanitizeName(raw, max = 64) {
  if (typeof raw !== 'string') return '';
  // Strip control characters (including ESC) so hostile comm/cmdline values
  // can never inject terminal escapes or markup. Renderer also uses textContent.
  const clean = (/[\u0000-\u001f\u007f-\u009f]|\s\s|^\s|\s$/.test(raw)
    ? raw.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim()
    : raw);
  return clean.length > max ? clean.slice(0, max - 1) + '…' : clean;
}

function isValidPid(pid) {
  return Number.isInteger(pid) && pid >= 2 && pid <= MAX_PID;
}
function isValidStarttime(v) {
  return typeof v === 'string' && /^[0-9]{1,20}$/.test(v);
}

/* Parse /proc/<pid>/stat. comm sits in parentheses and may itself contain
   spaces and parentheses, so split on the FIRST '(' and LAST ')'. */
function parseStat(text) {
  if (typeof text !== 'string' || text.length > 8192) return null;
  const open = text.indexOf('(');
  const close = text.lastIndexOf(')');
  if (open < 1 || close <= open) return null;
  const pid = Number(text.slice(0, open).trim());
  if (!Number.isInteger(pid) || pid < 1 || pid > MAX_PID) return null;
  const comm = text.slice(open + 1, close);
  const rest = text.slice(close + 2).trim().split(/\s+/);
  if (rest.length < 22) return null;
  const state = rest[0];
  if (!/^[A-Za-z]$/.test(state)) return null;
  const ppid = Number(rest[1]);
  const pgrp = Number(rest[2]);
  const session = Number(rest[3]);
  const ttyNr = Number(rest[4]);
  const starttime = rest[19]; // field 22 overall
  const rssPages = Number(rest[21]); // field 24
  if (![ppid, pgrp, session, ttyNr].every(Number.isInteger)) return null;
  if (!isValidStarttime(starttime)) return null;
  return { pid, comm: sanitizeName(comm), rawComm: comm, state, ppid, pgrp, session, ttyNr, starttime, rssPages: Number.isFinite(rssPages) ? rssPages : 0 };
}

function parseStatusUid(text) {
  if (typeof text !== 'string') return null;
  const m = text.match(/^Uid:\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)/m);
  if (!m) return null;
  return { real: Number(m[1]), effective: Number(m[2]) };
}

function parseBootTime(procStatText) {
  if (typeof procStatText !== 'string') return null;
  const m = procStatText.match(/^btime\s+(\d+)/m);
  return m ? Number(m[1]) : null;
}

/* starttime is in clock ticks since boot; USER_HZ is 100 on Linux x86_64/arm64. */
function startEpochSec(starttime, bootTimeSec, hz = 100) {
  if (!isValidStarttime(starttime) || !Number.isFinite(bootTimeSec)) return null;
  return bootTimeSec + Number(starttime) / hz;
}

function isCritical(proc) {
  if (!proc) return true;
  if (proc.pid <= 2) return true;
  const name = proc.comm || '';
  if (CRITICAL_EXACT.has(name)) return true;
  return CRITICAL_PREFIXES.some(p => name.startsWith(p));
}

function stateLabel(state) { return STATES[state] || ('Unknown (' + state + ')'); }

/* Classify a full process table.
   procs: [{pid, comm, state, ppid, pgrp, session, starttime, uid, cmdline, ageSec}]
   opts: { ownUid, selfPid, selfAncestors:Set|Array } */
function classify(procs, opts = {}) {
  const ownUid = opts.ownUid;
  const selfPid = opts.selfPid || -1;
  const ancestors = new Set(opts.selfAncestors || []);
  const byPid = new Map(procs.map(p => [p.pid, p]));
  const zombies = [];
  const orphans = [];
  for (const p of procs) {
    const parent = byPid.get(p.ppid) || null;
    const enriched = Object.assign({}, p, {
      ownUid: ownUid !== undefined && p.uid === ownUid,
      critical: isCritical(p),
      parentName: parent ? parent.comm : (p.ppid === 0 ? '(kernel)' : '(not found)'),
      parentState: parent ? parent.state : null,
      parentUid: parent ? parent.uid : null,
      parentCritical: parent ? isCritical(parent) : true,
      isSelf: p.pid === selfPid,
      isAncestor: ancestors.has(p.pid),
    });
    if (p.state === 'Z') { zombies.push(enriched); continue; }
    if (p.pid === 1 || p.ppid === 0) continue; // init / kernel threads
    const reparentedToInit = p.ppid === 1;
    const sessionLeaderGone = p.session > 1 && p.session !== p.pid && !byPid.has(p.session);
    if (reparentedToInit || sessionLeaderGone) {
      enriched.orphanReason = reparentedToInit && sessionLeaderGone
        ? 'Reparented to PID 1 and its session leader is gone'
        : reparentedToInit ? 'Reparented to PID 1 (its original parent exited)'
        : 'Its session leader is gone';
      orphans.push(enriched);
    }
  }
  const byAge = (a, b) => (b.ageSec || 0) - (a.ageSec || 0) || a.pid - b.pid;
  zombies.sort(byAge);
  orphans.sort(byAge);
  return { zombies, orphans, total: procs.length };
}

function fmtAge(sec) {
  if (!Number.isFinite(sec) || sec < 0) return 'unknown';
  sec = Math.floor(sec);
  if (sec < 60) return sec + ' sec';
  const m = Math.floor(sec / 60);
  if (m < 60) return m + ' min ' + (sec % 60) + ' sec';
  const h = Math.floor(m / 60);
  if (h < 48) return h + ' hr ' + (m % 60) + ' min';
  return Math.floor(h / 24) + ' days ' + (h % 24) + ' hr';
}

function explainZombie(z) {
  const lines = [];
  lines.push('"' + z.comm + '" (PID ' + z.pid + ') has already exited. It is a zombie: only an entry in the process table remains so its parent can read its exit status. It uses no CPU and essentially no memory, holds no open files or ports, and it cannot be killed — sending it a signal does nothing, because there is no running program left to receive it.');
  if (z.parentState) {
    lines.push('Its parent is "' + z.parentName + '" (PID ' + z.ppid + ', state: ' + stateLabel(z.parentState) + '). The zombie disappears when the parent calls wait()/waitpid() to collect ("reap") the exit status, which well-behaved programs do promptly, often in a SIGCHLD handler.');
  } else {
    lines.push('Its parent (PID ' + z.ppid + ') was not found in the process table, which is unusual; a rescan may show it reparented to PID 1, whose init process reaps zombies automatically.');
  }
  lines.push('Safe options, in order: (1) send the parent a SIGCHLD nudge, which prompts a correct parent to reap; (2) wait — many parents reap on their next loop iteration; (3) as a last resort, terminating the parent makes the zombie reparent to PID 1 (or the nearest subreaper), which reaps it immediately — but that also ends everything else the parent was doing, so only do this when you know the parent is disposable.');
  if (!z.ownUid) lines.push('This zombie belongs to another user, so AntiZombieForge will not signal its parent directly. It can only show you a preview of the privileged command an administrator could run.');
  if (z.parentCritical) lines.push('The parent is a critical system or session process, so AntiZombieForge refuses to terminate it. A SIGCHLD nudge is the safe action here.');
  return lines;
}

function explainOrphan(o) {
  const lines = [];
  lines.push('"' + o.comm + '" (PID ' + o.pid + ') is still running, but ' + o.orphanReason.charAt(0).toLowerCase() + o.orphanReason.slice(1) + '. Orphaned workers are not automatically a problem — many daemons deliberately detach this way — but a leftover worker from a crashed or closed program can hold ports, files, and memory indefinitely.');
  lines.push('Before terminating, check its command line, age (' + fmtAge(o.ageSec) + '), and any listening ports shown in this app. If it is a leftover of your own work, SIGTERM asks it to shut down cleanly; SIGKILL is only offered as an escalation after a wait, because it prevents cleanup.');
  if (o.critical) lines.push('This process is on the critical blocklist (system, display, audio, or network service), so AntiZombieForge will never terminate it.');
  if (!o.ownUid) lines.push('This process belongs to another user, so AntiZombieForge will not signal it. It can only show a preview of the privileged command an administrator could run.');
  return lines;
}

/* Parse /proc/net/{tcp,tcp6,udp,udp6}. Returns listening sockets only. */
function parseNetFile(text, proto) {
  const out = [];
  if (typeof text !== 'string') return out;
  for (const line of text.split('\n').slice(1)) {
    const f = line.trim().split(/\s+/);
    if (f.length < 10) continue;
    const local = f[1];
    const st = f[3];
    const inode = f[9];
    const colon = local.lastIndexOf(':');
    if (colon < 0) continue;
    const port = parseInt(local.slice(colon + 1), 16);
    if (!Number.isInteger(port) || port < 0 || port > 65535) continue;
    const isTcp = proto.startsWith('tcp');
    if (isTcp && st !== '0A') continue; // TCP_LISTEN
    if (!isTcp && st !== '07') continue; // UDP unconnected (listening-like)
    out.push({ proto, port, state: st, inode, addressHex: local.slice(0, colon) });
  }
  return out;
}

function decodeAddress(hex, proto) {
  try {
    if (proto.endsWith('6')) {
      if (/^0+$/.test(hex)) return '::';
      const bytes = [];
      for (let i = 0; i < 32; i += 2) bytes.push(parseInt(hex.slice(i, i + 2), 16));
      // /proc stores IPv6 as four little-endian 32-bit words.
      const fixed = [];
      for (let w = 0; w < 4; w++) for (let b = 3; b >= 0; b--) fixed.push(bytes[w * 4 + b]);
      const groups = [];
      for (let i = 0; i < 16; i += 2) groups.push(((fixed[i] << 8) | fixed[i + 1]).toString(16));
      return groups.join(':').replace(/(^|:)0(:0)+(:|$)/, '$1::$3').replace(/:::+/, '::');
    }
    const n = parseInt(hex, 16);
    return [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >> 24) & 255].join('.');
  } catch { return hex; }
}

/* Decide whether a pid file is stale. pidAliveIdentity: null if pid absent,
   else {starttime} of the live process. A file is stale when the recorded
   PID does not exist, or exists but is a different process instance than
   the file's mtime suggests it could be (started after file was written). */
function assessPidFile(content, live, fileMtimeSec, bootTimeSec) {
  const m = typeof content === 'string' ? content.trim().match(/^(\d{1,7})\b/) : null;
  if (!m) return { stale: false, pid: null, reason: 'No valid PID recorded in the file; left untouched.' };
  const pid = Number(m[1]);
  if (!isValidPid(pid) && pid !== 1) return { stale: false, pid, reason: 'Recorded PID is out of range; left untouched.' };
  if (!live) return { stale: true, pid, reason: 'Recorded PID ' + pid + ' does not exist.' };
  const started = startEpochSec(live.starttime, bootTimeSec);
  if (started !== null && Number.isFinite(fileMtimeSec) && started > fileMtimeSec + 2) {
    return { stale: true, pid, reason: 'PID ' + pid + ' now belongs to "' + live.comm + '", which started after this file was written (PID was reused).' };
  }
  return { stale: false, pid, reason: 'PID ' + pid + ' ("' + live.comm + '") is alive and matches this file.' };
}

const ACTIONS = ['nudge-parent', 'terminate-orphan', 'terminate-parent', 'remove-stale-file'];
function validateActionRequest(input) {
  if (!input || typeof input !== 'object') return null;
  const { action, pid, starttime, escalate } = input;
  if (!ACTIONS.includes(action)) return null;
  if (action === 'remove-stale-file') {
    if (typeof input.path !== 'string' || input.path.length > 512 || input.path.includes('\0')) return null;
    return { action, path: input.path };
  }
  if (!isValidPid(pid) || !isValidStarttime(starttime)) return null;
  return { action, pid, starttime, escalate: escalate === true };
}

function validateSettings(input) {
  const s = (input && typeof input === 'object') ? input : {};
  const watchSec = [5, 10, 30, 60].includes(s.watchSec) ? s.watchSec : 10;
  return {
    watchSec,
    reducedMotion: s.reducedMotion === true,
    ownOnly: s.ownOnly !== false,
    showAllOrphans: s.showAllOrphans === true,
  };
}

function buildReportText(report) {
  const L = [];
  L.push('AntiZombieForge report by A.R.J');
  L.push('Generated: ' + report.generatedAt);
  L.push('Host processes scanned: ' + report.total);
  L.push('Zombies: ' + report.zombies.length + '   Orphaned processes: ' + report.orphans.length);
  L.push('');
  L.push('Note: a zombie has already exited and cannot be killed directly.');
  L.push('It disappears when its parent reaps it, or when the parent exits');
  L.push('and the zombie is reparented to PID 1, which reaps it.');
  L.push('');
  L.push('== Zombies ==');
  if (!report.zombies.length) L.push('(none)');
  for (const z of report.zombies) {
    L.push('PID ' + z.pid + '  ' + z.comm + '  parent ' + z.ppid + ' (' + z.parentName + ', ' + (z.parentState || '?') + ')  age ' + fmtAge(z.ageSec) + '  uid ' + z.uid);
  }
  L.push('');
  L.push('== Orphaned processes ==');
  if (!report.orphans.length) L.push('(none)');
  for (const o of report.orphans) {
    L.push('PID ' + o.pid + '  ' + o.comm + '  ' + o.orphanReason + '  age ' + fmtAge(o.ageSec) + '  uid ' + o.uid + (o.critical ? '  [critical: never signaled]' : ''));
    if (o.cmdline) L.push('    ' + o.cmdline);
  }
  L.push('');
  L.push('== Listening ports held by candidates ==');
  if (!report.ports.length) L.push('(none)');
  for (const p of report.ports) L.push(p.proto + ' ' + p.address + ':' + p.port + '  PID ' + p.pid + ' (' + p.comm + ')');
  L.push('');
  L.push('== Stale PID/lock files ==');
  if (report.staleFilesTruncated) L.push('(truncated: showing ' + report.staleFiles.length +
    ' of ' + report.staleFilesTotal + ' PID/lock files; scan capped at ' +
    report.staleFilesLimit + ' per folder, so more may exist)');
  if (!report.staleFiles.length) L.push('(none)');
  for (const f of report.staleFiles) L.push(f.path + '  —  ' + f.reason);
  L.push('');
  L.push('== Recent history ==');
  if (report.historyTruncated) L.push('(truncated: showing the most recent ' +
    report.history.length + ' of ' + report.historyTotal + ' retained entries' +
    (report.historyDropped ? ', plus ' + report.historyDropped + ' older entries dropped by the journal cap' : '') + ')');
  if (!report.history.length) L.push('(none)');
  for (const h of report.history) L.push(h.at + '  ' + h.kind + '  ' + h.detail);
  return L.join('\n') + '\n';
}

/* Resolve ".." lexically before deciding: a path that merely passes
   through a normal folder on its way into /proc, /sys, or /dev is still
   a system path. Callers additionally realpath the parent folder so a
   symlinked folder cannot smuggle the write into a system tree. */
function isForbiddenSystemPath(p) {
  if (typeof p !== 'string' || !p.startsWith('/')) return true;
  const parts = [];
  for (const seg of p.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop(); else parts.push(seg);
  }
  return ['proc', 'sys', 'dev'].includes(parts[0]);
}

module.exports = { isForbiddenSystemPath,
  MAX_PID, STATES, CRITICAL_EXACT, sanitizeName, isValidPid, isValidStarttime,
  parseStat, parseStatusUid, parseBootTime, startEpochSec, isCritical,
  stateLabel, classify, fmtAge, explainZombie, explainOrphan,
  parseNetFile, decodeAddress, assessPidFile, validateActionRequest,
  validateSettings, buildReportText,
};
