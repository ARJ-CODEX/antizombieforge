# Changelog

## 1.0.2 — December 18, 2026

- Scrollability fix: the navigation drawer now scrolls vertically (`overflow-y: auto`), so all drawer items and the drawer footer stay reachable in short windows and at larger font sizes. Found in the December 18, 2026 scrollability audit.
- Native Linux AppImage and `.deb` rebuilt, unsigned, with SHA256SUMS. Existing settings and user data are preserved.

## 1.0.1 — December 17, 2026

- Back/close law: closing the window now asks Stay/Exit first (Stay is the default), with stronger wording naming anything unsaved or still running (a scan or cleanup action that is still running). Cleanup runs only after Exit is confirmed, leaving no zombie or orphaned processes.
- Internal navigation stays immediate unless unsaved data or a running operation would be affected.
- Guide updated in the app and in GUIDE.md. Native Linux AppImage and `.deb` rebuilt, unsigned, with SHA256SUMS.

- Hardening from the similar-bugs audit: history writes are serialized so entries cannot overwrite each other; stale-file scanning/deletion refuses symlinked or system folders and verifies deletion; scans requested during a scan are queued instead of dropped; report export refuses system folders.
- Export now also refuses a symlinked report file pointing into a system folder, history saving recovers after a failed write, and the stale-file scan cannot miss PID/lock files behind many unrelated entries.

## 1.0.0 — December 16, 2026

Initial release by A.R.J.
