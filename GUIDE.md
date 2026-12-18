# AntiZombieForge User Guide

By A.R.J. Version 1.0.2, for Linux (Ubuntu and compatible distributions).

## What a zombie really is

A zombie (defunct) process has already exited. The kernel keeps only a small table entry — its PID and exit status — until the parent process collects that status with `wait()` or `waitpid()`. This is called reaping.

A zombie uses no CPU, essentially no memory, and holds no open files, ports, or locks. **It cannot be killed**: there is no running program left to receive a signal. Tools that promise to "kill zombies" directly are misleading you.

The zombie disappears in exactly two ways:

1. Its parent reaps it.
2. Its parent exits, and the zombie is reparented to PID 1 (or the nearest subreaper), which reaps it immediately.

## Setup

- **AppImage:** `chmod +x AntiZombieForge-1.0.2-linux-x86_64.AppImage`, then run it. No installation or administrator rights are needed.
- **Debian/Ubuntu:** `sudo apt install ./AntiZombieForge-1.0.2-linux-amd64.deb`, then launch AntiZombieForge from your applications menu.
- Builds are unsigned. Verify the download with `sha256sum -c SHA256SUMS` before running it.
- The app works fully offline and never asks for your password.

## The safe cleanup order

1. **SIGCHLD nudge** — AntiZombieForge sends the parent the standard "a child exited" signal. A correct parent responds by reaping. This terminates nothing and is always the first step.
2. **Wait and rescan** — many parents reap on their next loop iteration, so a zombie seen for a few seconds is often harmless.
3. **Terminate the parent (last resort)** — only when you know the parent program is disposable. This ends everything the parent was doing, including its other children and unsaved work.

If a zombie returns again and again, the parent program has a bug (it forks children but never waits). The durable fix is in that program, not in repeated cleanup.

## Views

- **Overview** — counts, the honest explanation, next steps, and report export (`.txt` / `.json`).
- **Zombies** — every defunct process with parent name/state, age, owner, a plain-English explanation, and the safe actions above.
- **Orphans** — processes reparented to PID 1 or missing their session leader. Many daemons detach on purpose; terminate only leftovers you recognize. Termination sends SIGTERM first; SIGKILL escalation is optional, off by default, and only sent after a 3-second wait.
- **Ports & stale files** — listening TCP/UDP sockets held by zombie/orphan candidates (a true zombie holds no sockets, so these almost always belong to orphans), plus `.pid`/`.lock` files in your runtime directory and user cache/run folders. A file is stale when its recorded PID no longer exists or now belongs to a process that started after the file was written.
- **Watch & history** — bounded watch polling (5/10/30/60 seconds, no overlapping scans, pauses while the window is hidden) with an alert when a new zombie appears, plus the local history log (most recent 200 entries).
- **Guide** — this guide, inside the app.
- **Support & Pro** — free-version scope and planned Pro edition. No checkout exists in this build.
- **Settings** — watch interval, reduced motion, showing only your processes, and showing critical-service orphans.

## Safety rules

- Every action shows an exact preview first and needs your confirmation. The confirmation uses a single-use plan token that expires after 60 seconds; cancelling or letting it expire means nothing is sent.
- Immediately before any signal, the target identity is re-verified: PID, process start time, and owner UID. If the PID was reused by a different process, nothing is signaled.
- Only your own processes can be signaled. For other users' processes the app fails closed and only shows a preview of the privileged command an administrator could review and run with `pkexec`.
- Critical system and session processes (init, the display server, audio, network, login, and similar services) are on a blocklist and are never terminated. AntiZombieForge also refuses to signal itself or its own ancestors.
- Stale PID/lock files are removed only when the recorded PID is gone or was reused, the file is a regular file you own in a scanned user directory, and it is re-checked immediately before deletion.

## Data safety and privacy

- AntiZombieForge reads `/proc` locally, stores only settings and a capped history log in its app data folder, and makes no network connections.
- Exports are generated from a fresh scan in the main process and written only where you choose in the save dialog.
- The app spawns no helper processes of its own, so closing it leaves no zombies or orphans behind.

## Troubleshooting

- **Zombie remains after a nudge:** the parent is ignoring SIGCHLD or never calls `wait()`. Restarting or updating the parent program is the real fix; terminating the parent is the last resort.
- **Process still running after SIGTERM:** it may be ignoring the signal or waiting on uninterruptible disk I/O (state D). SIGKILL cannot interrupt state D either; the kernel finishes the I/O first.
- **A process you expect is missing:** it may belong to another user (turn off "Show only my processes" in Settings), or it exited between scans. Rescan to refresh.
- **Permission limits are expected** for other users' process details; the app shows what the kernel allows.
- **Many orphans listed:** normal on a desktop — session services detach on purpose. Enable "Show all orphans" only when you want to see critical services too; they remain protected either way.

## Platform notes

- Linux only, x86_64 AppImage and `.deb` builds. Process data comes from `/proc`; ages use the kernel boot time and a 100 Hz clock-tick assumption, standard on x86_64 and arm64.
- In containers, PID 1 may not be a full init; orphan reparenting then goes to the nearest subreaper, which the app reports as-is.

## Closing the app

Closing AntiZombieForge always asks first: choose Stay to keep using the app, or Exit to close it. If something could be lost or interrupted — for example a scan or cleanup action that is still running — the dialog says exactly what will happen before you decide. Stay is the safe default. Cleanup runs only after you confirm Exit, so no helper processes, timers, or half-finished operations are left behind. Moving between views inside the app stays immediate unless unsaved data or a running operation would be affected.
