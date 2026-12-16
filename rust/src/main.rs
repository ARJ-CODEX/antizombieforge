// AntiZombieForge /proc stat parser benchmark core by A.R.J.
// Reads stat lines on stdin, parses pid/comm/state/ppid/session/starttime
// with the same rules as core.js, prints a checksum. Used only to measure
// whether a Rust core would beat the JavaScript implementation.
use std::io::{self, BufRead};

fn parse_stat(text: &str) -> Option<(u64, u64, u64)> {
    let open = text.find('(')?;
    let close = text.rfind(')')?;
    if close <= open {
        return None;
    }
    let pid: u64 = text[..open].trim().parse().ok()?;
    let rest: Vec<&str> = text[close + 2..].split_whitespace().collect();
    if rest.len() < 22 {
        return None;
    }
    let _state = rest[0];
    let ppid: u64 = rest[1].parse().ok()?;
    let _session: u64 = rest[3].parse().ok()?;
    let starttime: u64 = rest[19].parse().ok()?;
    Some((pid, ppid, starttime))
}

fn main() {
    let stdin = io::stdin();
    let mut checksum: u64 = 0;
    let mut count: u64 = 0;
    for line in stdin.lock().lines() {
        let line = match line {
            Ok(l) => l,
            Err(_) => break,
        };
        if let Some((pid, ppid, starttime)) = parse_stat(&line) {
            checksum = checksum
                .wrapping_add(pid)
                .wrapping_add(ppid.wrapping_mul(31))
                .wrapping_add(starttime);
            count += 1;
        }
    }
    println!("{} {}", count, checksum);
}
