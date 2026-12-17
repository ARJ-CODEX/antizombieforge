# AntiZombieForge

FORGE brand. Owner and author: A.R.J. Official GitHub: https://github.com/ARJ-CODEX — repository: https://github.com/ARJ-CODEX/antizombieforge

**Zombie and orphaned process cleanup for Linux — honestly.** By A.R.J.

AntiZombieForge finds zombie (defunct) processes and orphaned workers on Linux, explains each one in plain English, and cleans up only through safe, previewed, confirmed actions.

## The honest part

A zombie process has **already exited**. It cannot be killed directly — there is no running program left to receive a signal. It disappears when its parent reaps it (calls `wait()`/`waitpid()`), or when the parent exits and the zombie is reparented to PID 1 (or the nearest subreaper), which reaps it immediately. AntiZombieForge never pretends otherwise.

## Features

- **Zombie scan** — reads `/proc` directly: PID, parent PID/name/state, age, owner. Each zombie gets a plain-English parent analysis.
- **Orphan scan** — processes reparented to PID 1 or missing their session leader, with your own processes flagged.
- **Safe actions only** — every action shows an exact preview and requires confirmation through a single-use plan token that expires after 60 seconds:
  - SIGCHLD nudge to a zombie's parent (terminates nothing).
  - Terminate your own orphaned process (SIGTERM, optional SIGKILL escalation after a wait).
  - Terminate a zombie's parent as a last resort, with clear warnings.
  - Remove a stale PID/lock file after re-checking it.
- **PID-reuse guard** — target identity (PID + process start time + owner UID) is re-verified immediately before every signal. A reused PID is never signaled.
- **Critical blocklist** — init, display server, audio, network, login, and similar system/session processes are never terminated. The app also refuses to signal itself or its ancestors.
- **Other users fail closed** — AntiZombieForge never signals another user's process. It only shows a preview of the privileged command an administrator could review and run with `pkexec`.
- **Ports & stale files** — listening TCP/UDP sockets held by candidates; `.pid`/`.lock` files in your runtime and user cache/run directories checked for staleness (dead or reused PID).
- **Watch mode** — bounded polling (5/10/30/60 seconds), no overlapping scans, pauses while hidden, alerts when a new zombie appears.
- **History & export** — local capped history log; report export as `.txt` or `.json` from a fresh scan.
- **Offline & private** — no network connections, no helper processes of its own, so closing the app leaves no zombies or orphans behind. Sandboxed renderer, validated IPC, no shell anywhere.

## Install

Download from the release assets:

- **AppImage** — make it executable and run it: `chmod +x AntiZombieForge-1.0.1-linux-x86_64.AppImage && ./AntiZombieForge-1.0.1-linux-x86_64.AppImage`
- **Debian/Ubuntu package** — `sudo apt install ./AntiZombieForge-1.0.1-linux-amd64.deb`

Builds are unsigned; verify downloads against `SHA256SUMS` with `sha256sum -c SHA256SUMS`.

## Usage

1. Open **Zombies**. For each one, try the SIGCHLD nudge to its parent first.
2. Open **Orphans**. Terminate only leftovers you recognize as your own.
3. Check **Ports & stale files** for anything a leftover worker is holding.
4. Turn on **Watch** to be alerted when a new zombie appears.

See [GUIDE.md](GUIDE.md) for the complete user guide.

## Development

```bash
npm test        # unit + fixture /proc tests (no real process is signaled)
npm run simulate # real zombie/orphan fixtures, cleaned up afterwards
npm run bench   # JS vs Rust parser benchmark
npm start       # run in development
npm run dist:linux # build AppImage + deb
```

## License

Proprietary A.R.J license. See [LICENSE](LICENSE). Copyright (c) A.R.J. All rights reserved.

## Download

AntiZombieForge 1.0.1 for Linux x86-64 (AppImage and `.deb`, unsigned) is published by
A.R.J at https://github.com/ARJ-CODEX/antizombieforge/releases — download the
`AntiZombieForge-1.0.1-linux-x86_64.AppImage` or `AntiZombieForge-1.0.1-linux-amd64.deb` asset
and verify it against the release `SHA256SUMS` file before running.

## Closing the app

Closing the AntiZombieForge window always asks first: choose **Stay** to keep using
the app, or **Exit** to close it. Stay is the safe default. If unsaved data
or a running operation could be affected, the dialog says exactly what will
happen before you decide, and cleanup runs only after you confirm Exit, so
no helper processes or timers are left behind.
