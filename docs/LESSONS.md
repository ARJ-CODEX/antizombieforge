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
