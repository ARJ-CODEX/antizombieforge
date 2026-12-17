# Lessons — AntiZombieForge

By A.R.J. Recorded during the 1.0.0 build; reuse in later apps.

## Process safety

- **A zombie cannot be killed, and the UI must say so first.** The honest
  explanation (parent must reap; killing the parent reparents to PID 1) is
  the product's core value, not a footnote. Every action targets the parent
  or a live orphan, never the zombie itself.
- **PID + starttime + UID is the identity, not the PID alone.** Plans are
  created from a fresh scan, expire in 60 seconds, are single-use, and the
  identity is re-verified immediately before each signal (including before
  SIGKILL escalation). The fixture test that swaps starttime between plan
  and execute proves a reused PID is never signaled.
- **Fail closed for other users and critical processes.** A `pkexec` command
  preview for an administrator is honest and safe; silently elevating or
  signaling session services is not. The blocklist covers init, display,
  audio, network, and login services by exact name and prefix, plus the app
  itself and its ancestors.
- **Escalation is opt-in and delayed.** SIGTERM first, a real 3-second wait,
  SIGKILL only if the user enabled it in the preview. State D (uninterruptible
  disk wait) is explained instead of promised away.

## Parsing /proc

- `comm` in `/proc/<pid>/stat` may contain spaces and parentheses: split on
  the first `(` and the last `)`, never on whitespace alone.
- Hostile process names are a real input class: strip control/escape
  characters in the core and render with `textContent` only (no `innerHTML`
  anywhere in the renderer; a static test enforces this).
- Read lazily: command lines only for orphan candidates, fd listings only
  for candidates when mapping listening ports. Full-table cmdline reads
  dominated scan I/O for data that is never displayed.
- Ages come from `btime` in `/proc/stat` plus starttime ticks at 100 Hz;
  document the assumption instead of hiding it.

## Testing

- Fixture `/proc` trees with an injected signal function cover plan expiry,
  cancellation, PID reuse, blocklist, other-user preview, hostile names,
  and stale-file re-checks without ever signaling a real process.
- Real fixtures are still essential: a Python parent that blocks SIGCHLD and
  forks an exiting child produces a genuine zombie; double-fork produces a
  genuine orphan reparented to PID 1. Node's `child_process` cannot make a
  zombie because libuv reaps automatically — use a raw fork fixture.
- The SIGCHLD/reap path can be staged deterministically: block SIGCHLD in
  the parent, nudge, then unblock and watch the handler reap.
- Tests must not assume the developer's UID: derive the "own UID" from
  `process.getuid()` so the suite passes as root in a container and as a
  normal desktop user.

## Performance / Rust

- Bulk parse speed is the wrong metric when the real workload is ~100
  processes: helper spawn overhead (7–32 ms measured) dwarfs the ~1 ms of
  JavaScript parsing it would replace. Measure end-to-end, ship Rust only
  when the whole operation gets faster. See `RUST_ASSESSMENT.md`.
- Benchmarks on a shared-CPU build machine vary ~2× between runs; report
  ranges from repeated runs, not a single best number.

## Packaging / icons

- Launcher icon inset ~12.5% per side (frame ≈75% of canvas) survives
  circle/squircle/rounded masks at 96/64/48/32 px; maskable variant uses
  ~19% inset. Verify with a contact sheet, transparent corners, and a
  zero-white-pixel check.
- At 32 px, antialiasing leaves faint alpha outside the frame; measure the
  inset on thresholded alpha (>128) or the check false-fails.
- Keep `TMPDIR` on disk for electron-builder when `/tmp` is a small tmpfs.

- **CSS `display:flex` silently overrides the `hidden` attribute.** The drawer
  and modal backdrop were visually present while `element.hidden === true`,
  and property-based smoke checks passed. Always ship
  `[hidden]{display:none !important}` and assert *computed* style in GUI
  smoke tests. Screenshots under Xvfb can lag one frame; wait before capture
  and inspect the images, not just the assertions.

## Back/close law (2026-12-17, 1.0.1)

- Root window close previously exited silently. The main process now intercepts `close` (`preventDefault`), asks the renderer for unsaved/running state via `window.__arjCloseState()`, merges main-process state, and shows a native Stay/Exit dialog with Stay as default/cancel. At-risk state for AntiZombieForge: a scan or cleanup action that is still running.
- Cleanup (child processes, timers, auto-revert/restore where applicable) runs only after Exit is confirmed; a second close attempt while the dialog is open is ignored, and a renderer that does not answer within 1.5 s still gets the plain Stay/Exit prompt.
- Lesson: never let `before-quit` cleanup double as the exit prompt — by then the window is already gone and the user had no choice. Prompt first, clean up second.

## Similar-bugs audit (2026-12-17, group 6)

- No child process is spawned, so the spawn-hang pattern is not applicable. The history journal, however, was written through one fixed tmp file from unserialized async calls: concurrent log entries could race and an older snapshot could overwrite a newer one. Fix: serialize history writes on a queue and use a unique tmp file per write.
- Stale-file scanning followed a symlinked scanned folder (for example a symlinked `~/.cache`) and the delete guard compared parent strings exactly, so traversal or a symlink could redirect deletion outside the intended roots. Fix: scanned folders must be real non-symlink folders whose real path is outside `/proc`, `/sys`, and `/dev`; delete re-resolves the path, realpaths the parent, re-checks containment and the `.pid`/`.lock` suffix, and verifies the file is gone afterwards. A symlinked cache folder is now skipped for stale-file scanning (fail-closed).
- Watch/manual scans requested while a scan was running were silently dropped. Fix: coalesce into one queued rescan that runs when the current scan finishes. Export paths refuse resolved/realpathed `/proc`, `/sys`, `/dev` and are read back in full.
- CSP `style-src 'self'` was audited: no inline `style=` attributes and no CSSOM width/transform exist; a static test locks this in without weakening the CSP. The test script now runs every `tests/*.test.mjs` file (the back-law suite was previously excluded).
- Re-audit (group 6, resumed): the export guard realpathed only the parent folder, so a symlinked final component into `/proc`, `/sys`, or `/dev` bypassed it; the final component is now realpathed too (dangling links refused), journal/settings tmp files are opened with `wx`, a failed history write can no longer poison the serialized journal queue and silently drop every later save, and the stale-file scan filters `.pid`/`.lock` before its cap so unrelated entries cannot sample them away.

## Visual overflow audit (2026-12-17, group 5)

- Hostile-content audit (every view + drawer + modal, 800x600/1024x768/1280x800, default and 22px root font, unbreakable 90-char tokens, long paths/env values, 15-digit numbers injected into every leaf text node) found the shared template had no global wrap/shrink layer: topbar actions, headings, card labels/values and buttons pushed the document 900-1400px wide, and `.card .value{word-break:keep-all}` let big numbers overflow their cards. Fix is an "Overflow law" CSS layer at the end of style.css: `overflow-wrap:anywhere` on body/controls, `min-width:0` on all elements so flex/grid children can shrink, flex-wrap on bars/rows, search/list min-widths capped at 100%, big numbers/timers wrap anywhere inside their card, icon buttons nowrap+ellipsis. Tables keep their horizontal scroll wrapper (allowed).
- `tools/ui-smoke.js` now permanently runs this audit (document overflow <=1px, element bboxes inside the viewport, leaf text fits its container with ellipsis/scroll wrappers allowed, big numbers/timers inside their card) so the law cannot regress silently. Failure screenshots from the audit live in `~/workspace/desktop-overflow-audit-2026-12-17-shots/<app>/`.
- Audit honesty: this is stub-data Electron rendering under xvfb, not a real desktop session; frame-budget smoke checks are load-sensitive under parallel workers (idle p95 83-100ms) and must be re-run on a quiet machine before being called a regression.
- This app's own template already wrapped most content (only document overflow from the topbar/nav under hostile labels); the same overflow layer closed it, and it was the first of the group to reach zero failures.

## Defect fixes (2026-12-17): focus and silent caps

- **Watch re-render destroyed focus.** Every watch scan rebuilt all card
  lists, dropping a focused action button and scroll position. Fix:
  signature guards in `renderList` skip unchanged rebuilds (age is signed
  by its displayed text, so a scan that changes nothing visible does not
  rebuild) and preserve focus/checked/scroll across changed ones.
- **Silent caps lied by omission.** The stale-file scan cap (500 per
  folder) now returns `staleFilesTruncated`/`staleFilesTotal`, the
  history IPC and report carry truncated flags, and journal-cap drops
  are counted (`historyDropped`) instead of vanishing. The UI and the
  exported report both show truncation notices; counts derived from a
  capped list are labelled lower bounds.
- This app spawns no child processes, so the setsid-grandchild lesson
  does not apply here; actions still signal only the identity-verified
  parent/orphan PID. Not verified on real Ubuntu hardware.
