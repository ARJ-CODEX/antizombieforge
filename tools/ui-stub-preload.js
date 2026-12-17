'use strict';
/* AntiZombieForge UI smoke stub by A.R.J. Fixture data only; not packaged. */
const { contextBridge } = require('electron');
const zombie = {
  pid: 4101, comm: 'deadworker', state: 'Z', ppid: 4100, parentName: 'supervisor',
  parentState: 'S', uid: 1000, ownUid: true, parentCritical: false, critical: false,
  ageSec: 3725, startedAt: new Date(Date.now() - 3725000).toISOString(), starttime: '123456',
  explanation: ['"deadworker" (PID 4101) has already exited. It is a zombie and it cannot be killed directly.',
    'Its parent is "supervisor" (PID 4100). The zombie disappears when the parent reaps it.'],
};
const orphan = {
  pid: 4202, comm: 'leftover-server', state: 'S', ppid: 1, parentName: 'systemd',
  parentState: 'S', uid: 1000, ownUid: true, critical: false, isSelf: false, isAncestor: false,
  orphanReason: 'Reparented to PID 1 (its original parent exited)',
  ageSec: 86400, startedAt: new Date(Date.now() - 86400000).toISOString(), starttime: '654321',
  cmdline: 'leftover-server --port 8080 --config /home/user/.config/leftover/server.conf',
  explanation: ['"leftover-server" (PID 4202) is still running, but reparented to PID 1.'],
};
contextBridge.exposeInMainWorld('antiZombieForge', {
  scan: async () => ({
    generatedAt: new Date().toISOString(), total: 214, ownUid: 1000,
    zombies: [zombie], orphans: [orphan],
    ports: [{ proto: 'tcp', address: '127.0.0.1', port: 8080, pid: 4202, comm: 'leftover-server', kind: 'orphan' }],
    staleFiles: [{ path: '/run/user/1000/old-worker.pid', stale: true, pid: 3999, reason: 'Recorded PID 3999 does not exist.', mtime: new Date().toISOString() }],
    staleFilesTruncated: false, staleFilesTotal: 1, staleFilesLimit: 500,
    counts: { zombies: 1, zombiesOwn: 1, orphans: 1, orphansOwnActionable: 1, staleFiles: 1, candidatePorts: 1 },
  }),
  plan: async () => ({ ok: true, token: 'a'.repeat(48), expiresInSec: 60, preview: { title: 'Send SIGCHLD nudge to the parent', lines: ['Send signal SIGCHLD to "supervisor" (PID 4100).'], danger: 'low' } }),
  execute: async () => ({ ok: true, message: 'SIGCHLD sent (fixture).' }),
  cancel: async () => ({ ok: true }),
  history: async () => ({ items: [{ at: new Date().toISOString(), kind: 'start', detail: 'AntiZombieForge started.' }], total: 1, limit: 100, truncated: false, dropped: 0 }),
  settingsGet: async () => ({ watchSec: 10, reducedMotion: false, ownOnly: true, showAllOrphans: false }),
  settingsSet: async s => s,
  exportReport: async () => ({ ok: false, canceled: true }),
  openGithub: async () => {},
});
