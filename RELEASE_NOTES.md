# AntiZombieForge 1.0.2 — Release Notes

Release date: December 18, 2026
Owner and author: A.R.J

Scrollability fix: the navigation drawer now scrolls vertically
(`overflow-y: auto`), so all drawer items and the drawer footer stay
reachable in short windows and at larger font sizes. Found in the
December 18, 2026 scrollability audit. No other behaviour changes.

Testing: the automated test suite passed 40/40 (npm test). Real Ubuntu desktop and real hardware
verification of this build remain untested; do not treat the automated
results as real-device proof.

Assets: `AntiZombieForge-1.0.2-linux-x86_64.AppImage`, `AntiZombieForge-1.0.2-linux-amd64.deb`, and `SHA256SUMS`. Builds are
**unsigned**; verify the checksums before running. Existing settings
and user data are preserved.

---

# AntiZombieForge 1.0.1 — Release Notes

Release date: December 17, 2026
Owner and author: A.R.J

Back/close law update: closing the window now asks Stay/Exit first (Stay is the default), with stronger wording naming anything unsaved or still running (a scan or cleanup action that is still running). Cleanup runs only after Exit is confirmed, so no zombie or orphaned processes are left behind. Internal navigation stays immediate unless unsaved data or a running operation would be affected.

Assets: `AntiZombieForge-1.0.1-linux-x86_64.AppImage`, `AntiZombieForge-1.0.1-linux-amd64.deb`, and `SHA256SUMS`. Builds are **unsigned**; verify the checksums before running. Existing settings and user data are preserved.

Hardening from the similar-bugs audit: history writes are serialized so entries cannot overwrite each other; stale-file scanning/deletion refuses symlinked or system folders and verifies deletion; scans requested during a scan are queued instead of dropped; report export refuses system folders.
Export now also refuses a symlinked report file pointing into a system folder, history saving recovers after a failed write, and the stale-file scan cannot miss PID/lock files behind many unrelated entries.
---

# AntiZombieForge 1.0.0 — Release Notes

By A.R.J. First release, for Linux x86_64.

## What it does

AntiZombieForge finds zombie (defunct) processes and orphaned workers on Linux, explains each one in plain English — including the honest fact that a zombie has already exited and cannot be killed directly — and cleans up only through safe, previewed, confirmed actions.

## Highlights

- Zombie scan from `/proc` with parent name/state, age, owner, and parent analysis.
- Orphan scan (reparented to PID 1 or session leader gone), own-UID flagged.
- Safe actions with exact preview, confirmation, and single-use expiring plan tokens: SIGCHLD nudge to a zombie's parent, terminate your own orphan (SIGTERM, optional SIGKILL after a wait), terminate a zombie's parent as a last resort, remove a re-checked stale PID/lock file.
- PID-reuse guard: PID + start time + owner UID re-verified immediately before every signal.
- Critical-process blocklist; other users' processes fail closed with an administrator `pkexec` preview only.
- Listening ports held by candidates; stale `.pid`/`.lock` checks in user directories.
- Bounded watch mode with new-zombie alerts; local history; `.txt`/`.json` report export.
- Sandboxed renderer, validated IPC, no shell, fully offline, no helper processes of its own.

## Assets

- `AntiZombieForge-1.0.0-linux-x86_64.AppImage`
- `AntiZombieForge-1.0.0-linux-amd64.deb`
- `SHA256SUMS` — verify with `sha256sum -c SHA256SUMS`

Builds are **unsigned**. Verify the checksums before running.

## Known limits

- Linux x86_64 only in this release.
- Other users' processes can be viewed (as far as the kernel allows) but never signaled; an administrator command preview is shown instead.
- A parent that ignores SIGCHLD and never calls `wait()` keeps its zombie until the parent exits; no tool can change that from outside.
- Ages assume a 100 Hz kernel clock tick, standard on x86_64/arm64.
- No Pro checkout in this build; the Support & Pro view is informational only.
