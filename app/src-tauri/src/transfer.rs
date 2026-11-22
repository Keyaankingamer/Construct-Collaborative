// Faster project downloads (owner round 13, D73).
//
// 1. Delta: a guest tells the host which versions of the project it already has (its cache); the
//    host sends only the bytes that changed against one of them (rsync-style block matching: a
//    rolling checksum finds runs the old version already contains). The guest rebuilds the file and
//    its editor checks the SHA-256, falling back to a full download if anything is off.
// 2. Cache: guests keep the last few project files they received, so a version they already have
//    (a rejoin, a reconnect after an addon restart) opens without downloading anything.
// 3. Bulk endpoint: the editor page can't use Tauri's fast IPC (Construct's CSP blocks it, so the
//    slow postMessage fallback runs: ~100-150 ms per MB plus base64). Construct's CSP does allow
//    fetch() to http://localhost, so the project file moves between the editor and the app through
//    a loopback-only HTTP endpoint guarded by a random per-run token (58 MB: ~21 s → well under 1 s).

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

// ------------------------------------------------------------------------------------------
// Delta encoding
// ------------------------------------------------------------------------------------------

const BLOCK: usize = 2048;
const TABLE_BITS: u32 = 20;
const MAGIC: &[u8; 4] = b"CCD1";

#[inline]
fn weak(a: u32, b: u32) -> u32 {
    (a & 0xffff) | (b << 16)
}

fn checksum(data: &[u8]) -> (u32, u32) {
    let (mut a, mut b) = (0u32, 0u32);
    let n = data.len() as u32;
    for (i, &x) in data.iter().enumerate() {
        a = a.wrapping_add(x as u32);
        b = b.wrapping_add((n - i as u32).wrapping_mul(x as u32));
    }
    (a, b)
}

#[inline]
fn slot(w: u32) -> usize {
    (w.wrapping_mul(0x9E37_79B1) >> (32 - TABLE_BITS)) as usize
}

/// Bytes that turn `base` into `target`: copies from `base` and literal runs.
pub fn encode(base: &[u8], target: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(64 * 1024);
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&(target.len() as u64).to_le_bytes());
    // block start offsets in base by checksum (one candidate per slot; offset + 1, 0 = empty)
    let mut table = vec![0u32; 1 << TABLE_BITS];
    if base.len() >= BLOCK {
        let mut off = 0;
        while off + BLOCK <= base.len() {
            let (a, b) = checksum(&base[off..off + BLOCK]);
            let s = slot(weak(a, b));
            if table[s] == 0 {
                table[s] = off as u32 + 1;
            }
            off += BLOCK;
        }
    }
    let lit = |out: &mut Vec<u8>, bytes: &[u8]| {
        if bytes.is_empty() {
            return;
        }
        out.push(b'L');
        out.extend_from_slice(&(bytes.len() as u64).to_le_bytes());
        out.extend_from_slice(bytes);
    };
    let mut start = 0; // first byte not yet emitted
    let mut i = 0;
    let mut sums: Option<(u32, u32)> = None;
    while i + BLOCK <= target.len() && base.len() >= BLOCK {
        let (a, b) = match sums {
            Some(s) => s,
            None => checksum(&target[i..i + BLOCK]),
        };
        let cand = table[slot(weak(a, b))];
        if cand != 0 {
            let off = cand as usize - 1;
            if base[off..off + BLOCK] == target[i..i + BLOCK] {
                // extend the match forwards as far as it goes
                let mut len = BLOCK;
                while off + len < base.len() && i + len < target.len() && base[off + len] == target[i + len] {
                    len += 1;
                }
                // and backwards over not-yet-emitted bytes
                let mut back = 0;
                while back < i - start && back < off && base[off - back - 1] == target[i - back - 1] {
                    back += 1;
                }
                lit(&mut out, &target[start..i - back]);
                out.push(b'C');
                out.extend_from_slice(&((off - back) as u64).to_le_bytes());
                out.extend_from_slice(&((len + back) as u64).to_le_bytes());
                i += len;
                start = i;
                sums = None;
                continue;
            }
        }
        // roll the window one byte forwards
        if i + BLOCK < target.len() {
            let old = target[i] as u32;
            let new = target[i + BLOCK] as u32;
            let a2 = a.wrapping_sub(old).wrapping_add(new);
            let b2 = b.wrapping_sub((BLOCK as u32).wrapping_mul(old)).wrapping_add(a2);
            sums = Some((a2, b2));
        }
        i += 1;
    }
    lit(&mut out, &target[start..]);
    out
}

/// Rebuild the target from `base` and a delta; None if the delta is malformed.
pub fn decode(base: &[u8], delta: &[u8]) -> Option<Vec<u8>> {
    if delta.len() < 12 || &delta[..4] != MAGIC {
        return None;
    }
    let total = u64::from_le_bytes(delta[4..12].try_into().ok()?) as usize;
    if total > 2 * 1024 * 1024 * 1024 {
        return None;
    }
    let mut out = Vec::with_capacity(total);
    let mut p = 12;
    let u64_at = |p: usize| -> Option<usize> { Some(u64::from_le_bytes(delta.get(p..p + 8)?.try_into().ok()?) as usize) };
    while p < delta.len() {
        match delta[p] {
            b'C' => {
                let off = u64_at(p + 1)?;
                let len = u64_at(p + 9)?;
                out.extend_from_slice(base.get(off..off.checked_add(len)?)?);
                p += 17;
            }
            b'L' => {
                let len = u64_at(p + 1)?;
                out.extend_from_slice(delta.get(p + 9..(p + 9).checked_add(len)?)?);
                p += 9 + len;
            }
            _ => return None,
        }
        if out.len() > total {
            return None;
        }
    }
    (out.len() == total).then_some(out)
}

// ------------------------------------------------------------------------------------------
// What the host serves: the current project, earlier versions (delta bases) and computed deltas
// ------------------------------------------------------------------------------------------

#[derive(Clone)]
pub struct Version {
    pub hash: String,
    pub bytes: Arc<Vec<u8>>,
}

/// What a guest downloads: the whole file, or a delta against a version it has.
#[derive(Clone)]
pub struct Payload {
    pub bytes: Arc<Vec<u8>>,
    pub base: Option<String>,
    pub full: u64,
}

#[derive(Default)]
pub struct Versions {
    pub current: Option<Version>,
    /// earlier versions, oldest first (delta bases)
    pub older: Vec<Version>,
    deltas: HashMap<(String, String), Arc<Vec<u8>>>,
}

const KEEP_OLDER: usize = 3;

pub fn is_hash(h: &str) -> bool {
    h.len() == 64 && h.bytes().all(|c| c.is_ascii_hexdigit())
}

impl Versions {
    pub fn set_current(&mut self, v: Version) {
        if let Some(old) = self.current.take() {
            if old.hash != v.hash {
                self.older.retain(|o| o.hash != old.hash && o.hash != v.hash);
                self.older.push(old);
                while self.older.len() > KEEP_OLDER {
                    self.older.remove(0);
                }
            }
        }
        let keep: Vec<String> = self.older.iter().map(|o| o.hash.clone()).chain([v.hash.clone()]).collect();
        self.deltas.retain(|(b, t), _| keep.contains(b) && *t == v.hash);
        self.current = Some(v);
    }

    /// The payload for a guest that wants `want` and has the versions in `have` (newest first).
    /// A delta only when it is clearly smaller than the file.
    pub fn payload(&mut self, want: &str, have: &[String]) -> Option<Payload> {
        let cur = self.current.clone().filter(|c| c.hash == want)?;
        let full = cur.bytes.len() as u64;
        for h in have {
            let base = if *h == cur.hash { Some(cur.clone()) } else { self.older.iter().find(|o| o.hash == *h).cloned() };
            let Some(base) = base else { continue };
            // A base much smaller than the file can't save much (most of it is new): not worth
            // computing (58 MB against a 160 KB first version took seconds, live test).
            if (base.bytes.len() as u64) < full / 2 {
                continue;
            }
            let key = (base.hash.clone(), cur.hash.clone());
            let delta = match self.deltas.get(&key) {
                Some(d) => d.clone(),
                None => {
                    let d = Arc::new(encode(&base.bytes, &cur.bytes));
                    self.deltas.insert(key, d.clone());
                    d
                }
            };
            if (delta.len() as u64) < full * 9 / 10 {
                return Some(Payload { bytes: delta, base: Some(base.hash), full });
            }
        }
        Some(Payload { bytes: cur.bytes, base: None, full })
    }
}

// ------------------------------------------------------------------------------------------
// Guest cache: the last few project files received (named by SHA-256)
// ------------------------------------------------------------------------------------------

const CACHE_KEEP: usize = 3;

pub fn cache_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("project-cache")
}

/// Cached hashes, newest first.
pub fn cached(dir: &Path) -> Vec<String> {
    let Ok(rd) = std::fs::read_dir(dir) else { return Vec::new() };
    let mut v: Vec<(std::time::SystemTime, String)> = rd
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            let hash = name.strip_suffix(".c3p")?.to_string();
            is_hash(&hash).then(|| (e.metadata().and_then(|m| m.modified()).unwrap_or(std::time::UNIX_EPOCH), hash))
        })
        .collect();
    v.sort_by(|a, b| b.0.cmp(&a.0));
    v.into_iter().map(|(_, h)| h).collect()
}

pub fn cache_read(dir: &Path, hash: &str) -> Option<Vec<u8>> {
    if !is_hash(hash) {
        return None;
    }
    std::fs::read(dir.join(format!("{hash}.c3p"))).ok()
}

/// Store a received project and drop the oldest beyond the limit. Best effort.
pub fn cache_write(dir: &Path, hash: &str, bytes: &[u8]) {
    if !is_hash(hash) || std::fs::create_dir_all(dir).is_err() {
        return;
    }
    let tmp = dir.join(format!("{hash}.part"));
    if std::fs::write(&tmp, bytes).is_err() || std::fs::rename(&tmp, dir.join(format!("{hash}.c3p"))).is_err() {
        let _ = std::fs::remove_file(&tmp);
        return;
    }
    for old in cached(dir).into_iter().skip(CACHE_KEEP) {
        let _ = std::fs::remove_file(dir.join(format!("{old}.c3p")));
    }
}

/// A finished download: a full file, or a delta to rebuild from the cached base. Returns the
/// project file, cached for next time. None if the base is missing or the delta is malformed (the
/// editor then asks for the full file).
pub fn finish(dir: &Path, hash: &str, base: Option<&str>, payload: Vec<u8>) -> Option<Vec<u8>> {
    let bytes = match base {
        None => payload,
        Some(b) => decode(&cache_read(dir, b)?, &payload)?,
    };
    cache_write(dir, hash, &bytes);
    Some(bytes)
}

// ------------------------------------------------------------------------------------------
// Loopback HTTP endpoint for the editor page
// ------------------------------------------------------------------------------------------

/// Random token from the OS-seeded hasher keys (no extra crate).
pub fn token() -> String {
    use std::hash::{BuildHasher, Hasher};
    let mut s = String::new();
    for i in 0..4u64 {
        let mut h = std::collections::hash_map::RandomState::new().build_hasher();
        h.write_u64(i ^ std::process::id() as u64);
        h.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0));
        s.push_str(&format!("{:016x}", h.finish()));
    }
    s
}

pub struct Bulk {
    pub token: String,
    /// host: a finished upload from the editor (hash, bytes)
    pub on_put: Box<dyn Fn(String, Vec<u8>) + Send + Sync>,
    /// guest: a downloaded project waiting to be opened
    pub take: Box<dyn Fn(&str) -> Option<Vec<u8>> + Send + Sync>,
}

const ALLOWED_ORIGIN: &str = "https://editor.construct.net";
const MAX_UPLOAD: usize = 1024 * 1024 * 1024;

/// Serve the endpoint on localhost (both 127.0.0.1 and ::1, same port). Returns the port.
pub async fn serve(bulk: Arc<Bulk>) -> Option<u16> {
    let v4 = TcpListener::bind(("127.0.0.1", 0)).await.ok()?;
    let port = v4.local_addr().ok()?.port();
    let v6 = TcpListener::bind(("::1", port)).await.ok();
    for l in [Some(v4), v6].into_iter().flatten() {
        let bulk = bulk.clone();
        tauri::async_runtime::spawn(async move {
            while let Ok((s, _)) = l.accept().await {
                let bulk = bulk.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = handle(s, &bulk).await;
                });
            }
        });
    }
    Some(port)
}

async fn handle(mut s: tokio::net::TcpStream, bulk: &Bulk) -> std::io::Result<()> {
    // request head
    let mut buf = Vec::with_capacity(4096);
    let head_end = loop {
        let mut chunk = [0u8; 4096];
        let n = s.read(&mut chunk).await?;
        if n == 0 {
            return Ok(());
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(p) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break p + 4;
        }
        if buf.len() > 16 * 1024 {
            return Ok(());
        }
    };
    let head = String::from_utf8_lossy(&buf[..head_end]).to_string();
    let mut lines = head.split("\r\n");
    let mut first = lines.next().unwrap_or("").split(' ');
    let (method, path) = (first.next().unwrap_or(""), first.next().unwrap_or(""));
    let header = |name: &str| {
        head.split("\r\n").skip(1).find_map(|l| {
            let (k, v) = l.split_once(':')?;
            k.trim().eq_ignore_ascii_case(name).then(|| v.trim().to_string())
        })
    };
    let origin = header("origin").unwrap_or_default();
    let cors = if origin == ALLOWED_ORIGIN {
        format!("Access-Control-Allow-Origin: {ALLOWED_ORIGIN}\r\nAccess-Control-Allow-Private-Network: true\r\nAccess-Control-Allow-Methods: GET, PUT, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nVary: Origin\r\n")
    } else {
        String::new()
    };
    let reply = |status: &str, body: &[u8], extra: &str| {
        let mut r = format!("HTTP/1.1 {status}\r\n{cors}{extra}Content-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n", body.len()).into_bytes();
        r.extend_from_slice(body);
        r
    };
    if method == "OPTIONS" {
        return s.write_all(&reply("204 No Content", b"", "")).await;
    }
    // /<token>/put/<hash> and /<token>/take/<hash>
    let parts: Vec<&str> = path.trim_start_matches('/').split('/').collect();
    let ok_path = parts.len() == 3 && parts[0] == bulk.token && is_hash(parts[2]);
    if !ok_path || origin != ALLOWED_ORIGIN {
        return s.write_all(&reply("404 Not Found", b"", "")).await;
    }
    match (method, parts[1]) {
        ("PUT", "put") => {
            let len: usize = header("content-length").and_then(|v| v.parse().ok()).unwrap_or(0);
            if len == 0 || len > MAX_UPLOAD {
                return s.write_all(&reply("413 Payload Too Large", b"", "")).await;
            }
            let mut body = Vec::with_capacity(len);
            body.extend_from_slice(&buf[head_end..]);
            while body.len() < len {
                let mut chunk = vec![0u8; 256 * 1024];
                let n = s.read(&mut chunk).await?;
                if n == 0 {
                    return Ok(());
                }
                body.extend_from_slice(&chunk[..n]);
            }
            body.truncate(len);
            (bulk.on_put)(parts[2].to_string(), body);
            s.write_all(&reply("200 OK", b"ok", "Content-Type: text/plain\r\n")).await
        }
        ("GET", "take") => match (bulk.take)(parts[2]) {
            Some(bytes) => s.write_all(&reply("200 OK", &bytes, "Content-Type: application/octet-stream\r\n")).await,
            None => s.write_all(&reply("404 Not Found", b"", "")).await,
        },
        _ => s.write_all(&reply("405 Method Not Allowed", b"", "")).await,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rnd(n: usize, seed: u64) -> Vec<u8> {
        let mut x = seed;
        (0..n)
            .map(|_| {
                x ^= x << 13;
                x ^= x >> 7;
                x ^= x << 17;
                x as u8
            })
            .collect()
    }

    #[test]
    fn round_trips_and_shrinks_for_edits() {
        let base = rnd(3_000_000, 1);
        let mut target = base.clone();
        // an insertion, a deletion and an overwrite
        target.splice(100_000..100_000, rnd(5_000, 2));
        target.drain(1_500_000..1_510_000);
        for b in &mut target[2_000_000..2_000_100] {
            *b = 0;
        }
        target.extend_from_slice(&rnd(7_000, 3));
        let d = encode(&base, &target);
        assert_eq!(decode(&base, &d).unwrap(), target);
        assert!(d.len() < 40_000, "delta {} bytes", d.len());
    }

    #[test]
    fn unrelated_and_small_inputs() {
        for (a, b) in [(rnd(10_000, 4), rnd(12_345, 5)), (vec![], rnd(100, 6)), (rnd(100, 7), vec![]), (rnd(5000, 8), rnd(5000, 8))] {
            assert_eq!(decode(&a, &encode(&a, &b)).unwrap(), b);
        }
    }

    #[test]
    fn rejects_bad_deltas() {
        let base = rnd(10_000, 9);
        let mut d = encode(&base, &base);
        d.truncate(d.len() - 1);
        assert!(decode(&base, &d).is_none());
        assert!(decode(&base, b"nope").is_none());
        // a copy past the end of the base
        let mut bad = MAGIC.to_vec();
        bad.extend_from_slice(&10u64.to_le_bytes());
        bad.push(b'C');
        bad.extend_from_slice(&9_995u64.to_le_bytes());
        bad.extend_from_slice(&10u64.to_le_bytes());
        assert!(decode(&base, &bad).is_none());
    }

    #[test]
    fn versions_pick_a_delta_only_when_it_helps() {
        let v1 = Version { hash: "a".repeat(64), bytes: Arc::new(rnd(200_000, 10)) };
        let mut t = (*v1.bytes).clone();
        t[50_000] ^= 1;
        let v2 = Version { hash: "b".repeat(64), bytes: Arc::new(t) };
        let mut vs = Versions::default();
        vs.set_current(v1.clone());
        vs.set_current(v2.clone());
        let p = vs.payload(&v2.hash, &[v1.hash.clone()]).unwrap();
        assert_eq!(p.base.as_deref(), Some(v1.hash.as_str()));
        assert!(p.bytes.len() < 10_000);
        assert_eq!(decode(&v1.bytes, &p.bytes).unwrap(), *v2.bytes);
        let full = vs.payload(&v2.hash, &["c".repeat(64)]).unwrap();
        assert!(full.base.is_none() && full.bytes.len() == 200_000);
        assert!(vs.payload(&v1.hash, &[]).is_none()); // not the current version
    }
}
