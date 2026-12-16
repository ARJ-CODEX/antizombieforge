/* AntiZombieForge benchmark by A.R.J: JS core.parseStat vs Rust parser on
   identical input, plus end-to-end /proc scan timing (the real workload). */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const core = require('../core.js');
const { Engine } = require('../engine.js');
const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');

function statLine(i) {
  const rest = ['S', 1, i, i, 0, -1, 4194560, 100, 0, 0, 0, 10, 5, 0, 0, 20, 0, 1, 0, String(100000 + i), 1000000, 500];
  return `${1000 + (i % 50000)} (worker-${i % 997}) ${rest.join(' ')} 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0`;
}
const N = 200000;
const lines = Array.from({ length: N }, (_, i) => statLine(i));
const input = lines.join('\n') + '\n';

// JS pure parse (best of 3)
let jsBest = Infinity, jsChecksum = 0;
for (let run = 0; run < 3; run++) {
  const t0 = process.hrtime.bigint();
  let sum = 0;
  for (const line of lines) {
    const p = core.parseStat(line);
    if (p) sum += p.pid + p.ppid * 31 + Number(p.starttime);
  }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  jsBest = Math.min(jsBest, ms);
  jsChecksum = sum;
}
console.log(`JS parseStat: ${N} lines in ${jsBest.toFixed(1)} ms (${Math.round(N / (jsBest / 1000)).toLocaleString('en-US')} lines/sec), checksum ${jsChecksum}`);

// Rust pure parse incl. process spawn + stdin transfer (best of 3)
const bin = path.join(root, 'rust', 'target', 'release', 'antizombieforge-procstat');
if (fs.existsSync(bin)) {
  let rustBest = Infinity, rustOut = '';
  for (let run = 0; run < 3; run++) {
    const t0 = process.hrtime.bigint();
    const r = spawnSync(bin, [], { input, encoding: 'utf8', maxBuffer: 1024 * 1024 });
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    rustBest = Math.min(rustBest, ms);
    rustOut = r.stdout.trim();
  }
  console.log(`Rust parser (incl. spawn + stdin): ${N} lines in ${rustBest.toFixed(1)} ms (${Math.round(N / (rustBest / 1000)).toLocaleString('en-US')} lines/sec), output ${rustOut}`);
  // Spawn overhead alone
  let spawnBest = Infinity;
  for (let run = 0; run < 5; run++) {
    const t0 = process.hrtime.bigint();
    spawnSync(bin, [], { input: '', encoding: 'utf8' });
    spawnBest = Math.min(spawnBest, Number(process.hrtime.bigint() - t0) / 1e6);
  }
  console.log(`Rust helper spawn overhead alone: ${spawnBest.toFixed(2)} ms`);
} else {
  console.log('Rust binary not built; run: cargo build --release --manifest-path rust/Cargo.toml');
}

// End-to-end real /proc scan (best of 5)
const engine = new Engine({});
let scanBest = Infinity, total = 0;
for (let run = 0; run < 5; run++) {
  const t0 = process.hrtime.bigint();
  const snap = await engine.scan();
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  scanBest = Math.min(scanBest, ms);
  total = snap.total;
}
console.log(`End-to-end JS scan of real /proc: ${total} processes in ${scanBest.toFixed(1)} ms (best of 5)`);
