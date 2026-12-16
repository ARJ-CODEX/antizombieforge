# Rust Assessment — AntiZombieForge

By A.R.J. Standing rule: assess Rust first for every app; ship a Rust core only
when it is measurably faster end-to-end, with a JavaScript fallback.

## Candidate core

Parsing `/proc/<pid>/stat` lines (`core.parseStat` in JavaScript) is the only
pure, hot-path candidate. Everything else is filesystem I/O, classification of
a few hundred records, or UI.

## Method

- `rust/src/main.rs`: a small Rust parser with the same rules (first `(` /
  last `)` split, field indices, checksum) reading stat lines on stdin.
- `tools/bench.mjs`: identical generated input (200,000 stat lines) for both
  parsers, best of 3; Rust timing includes process spawn and stdin transfer,
  because that is how a helper would actually be invoked. Checksums matched
  exactly (`45206000000`), so both parsers did the same work.
- End-to-end: full `Engine.scan()` over the real `/proc` of the build
  machine, best of 5.

## Measured numbers (build machine, shared 1.5 vCPU; expect variance)

| Measurement | Result |
| --- | --- |
| JS `parseStat`, 200,000 lines | 2,188–3,593 ms (55,700–91,400 lines/sec) |
| Rust parser incl. spawn + stdin, 200,000 lines | 896–1,812 ms (110,400–223,100 lines/sec) |
| Rust helper spawn overhead alone | 6.9–31.6 ms |
| End-to-end JS scan, real `/proc` (66–92 processes) | 99–186 ms |

## Decision: do not ship the Rust helper

Rust parses roughly 2× faster in bulk, but the real workload is a scan of
tens to a few hundred processes, where parsing costs about 1 ms in
JavaScript. A Rust helper would add 7–32 ms of spawn overhead plus IPC to
save a fraction of that 1 ms, making every real scan slower. The scan time
that does exist is dominated by `/proc` file reads (stat/status per process,
candidate fd listings, stale-file directory checks), which a parser helper
does not change.

Optimizations applied to the JavaScript path instead: command lines are read
lazily only for orphan candidates, and name sanitization has a fast path for
clean names.

The Rust source and benchmark remain in the repository (`rust/`,
`tools/bench.mjs`) so the decision can be re-measured if the workload ever
changes (for example, scanning tens of thousands of processes per second).
The shipped app is pure JavaScript with no helper processes, which also
supports the guarantee that AntiZombieForge itself leaves no zombies or
orphans behind.
