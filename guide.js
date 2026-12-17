'use strict';
/* AntiZombieForge in-app guide by A.R.J. */
window.AZF_GUIDE = [
  { title: 'What a zombie really is', body: [
    'A zombie (defunct) process has already exited. The kernel keeps only a small table entry — its PID and exit status — until the parent process collects that status with wait() or waitpid(). This is called reaping.',
    'A zombie uses no CPU, essentially no memory, and holds no open files, ports, or locks. It cannot be killed: there is no running program left to receive a signal. Tools that promise to "kill zombies" directly are misleading you.',
    'The zombie disappears in exactly two ways: its parent reaps it, or its parent exits and the zombie is reparented to PID 1 (or the nearest subreaper), which reaps it immediately.',
  ] },
  { title: 'The safe cleanup order', body: [
    '1. SIGCHLD nudge: AntiZombieForge can send the parent the standard "a child exited" signal. A correct parent responds by reaping. This terminates nothing and is always the first step.',
    '2. Wait and rescan: many parents reap on their next loop iteration, so a zombie seen for a few seconds is often harmless.',
    '3. Terminate the parent (last resort): only when you know the parent program is disposable. This ends everything the parent was doing, including its other children and unsaved work.',
    'If a zombie returns again and again, the parent program has a bug (it forks children but never waits). The durable fix is in that program, not in repeated cleanup.',
  ] },
  { title: 'Orphaned processes', body: [
    'An orphan is still running, but its original parent exited, so it was reparented to PID 1, or its session leader is gone. Many daemons detach on purpose, so an orphan is not automatically a problem.',
    'A leftover worker from a crashed or closed program, however, can hold ports, files, and memory indefinitely. Check its command line, age, and listening ports before terminating it.',
    'Termination sends SIGTERM first, which asks the process to shut down cleanly. SIGKILL escalation is optional, off by default, and only sent after a wait, because it prevents cleanup.',
  ] },
  { title: 'Safety rules in this app', body: [
    'Every action shows an exact preview first and needs your confirmation. The confirmation uses a single-use plan token that expires after 60 seconds.',
    'Immediately before any signal, the target identity is re-verified: PID, process start time, and owner UID. If the PID was reused by a different process, nothing is signaled.',
    'Only your own processes can be signaled. For other users\' processes the app fails closed and only shows a preview of the privileged command an administrator could review and run with pkexec.',
    'Critical system and session processes (init, the display server, audio, network, login, and similar services) are on a blocklist and are never terminated. AntiZombieForge also refuses to signal itself or its own ancestors.',
    'Stale PID/lock files are only removed when the recorded PID is gone or was reused, the file is a regular file you own in a scanned user directory, and it is re-checked immediately before deletion.',
  ] },
  { title: 'Watch mode and history', body: [
    'Watch mode rescans at a bounded interval (5, 10, 30, or 60 seconds), never overlaps scans, and pauses while the window is hidden. When a new zombie appears, an alert is shown and recorded.',
    'History is stored locally in the app data folder, capped at the most recent 200 entries. Nothing leaves this computer; the app works fully offline.',
  ] },
  { title: 'Ports and stale files', body: [
    'The Ports view lists listening TCP/UDP sockets held by zombie or orphan candidates. A true zombie holds no sockets, so a port listed here almost always belongs to an orphaned worker.',
    'Stale-file checks cover your runtime directory and common user cache/run folders, looking at .pid and .lock files only. A file is stale when its recorded PID no longer exists or now belongs to a process that started after the file was written.',
  ] },
  { title: 'Troubleshooting', body: [
    'Zombie remains after a nudge: the parent is ignoring SIGCHLD or never calls wait(). Restarting or updating the parent program is the real fix; terminating the parent is the last resort.',
    'Process still running after SIGTERM: it may be ignoring the signal or waiting on uninterruptible disk I/O (state D). SIGKILL cannot interrupt state D either; the kernel finishes the I/O first.',
    'A process you expect is missing: it may belong to another user (enable "show other users" in Settings to see counts), or it exited between scans. Rescan to refresh.',
    'Permission errors are expected for other users\' process details; the app shows what the kernel allows and never asks for your password.',
  ] },
  { title: 'Data safety and privacy', body: [
    'AntiZombieForge reads /proc locally, stores only settings and a capped history log in its app data folder, and makes no network connections.',
    'Exports are generated from a fresh scan in the main process and written only where you choose in the save dialog.',
    'The app spawns no helper processes of its own, so closing it leaves no zombies or orphans behind.',
  ] },
  { title: 'Closing the app', body: [
    'Closing AntiZombieForge always asks first: choose Stay to keep using the app, or Exit to close it. If something could be lost or interrupted — for example a scan or cleanup action that is still running — the dialog says exactly what will happen before you decide. Stay is the safe default. Cleanup runs only after you confirm Exit, so no helper processes, timers, or half-finished operations are left behind. Moving between views inside the app stays immediate unless unsaved data or a running operation would be affected.',
  ] },
];
