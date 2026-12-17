// SNMP for package connectors (docs/package-format.md, SNMP): a widget whose `sources.protocol` is `snmp` reads agents (switches,
// routers, UPSes, NAS boxes) with `connector.snmp.get/next/bulk/walk`. Its connections are `host[:port]` agents over UDP; the
// server holds the community or the SNMPv3 user's passphrases (sealed like every credential, connections.rs) and adds them itself,
// and the connector gets only the values, each `{ oid, type, value, hex? }`.
//
// - Reads only: GetRequest, GetNextRequest, GetBulkRequest (ber.rs has no SetRequest at all). v2c and v3; not v1.
// - Every OID asked for must lie in the manifest's `snmp.oids` (by whole arcs); values past them, which next and bulk can reach,
//   are dropped (next keeps an `endOfMibView` in their place).
// - Limits: a try waits `timeout` (1–10 s, 2 s by default) and is sent again `retries` times (0–2, 1 by default); get and next
//   take 1–64 OIDs; bulk up to 50 repetitions; a walk stops after `limit` values (500 by default, 2000 at most) or 20 s; an answer
//   is read up to one datagram (client.rs MAX_DATAGRAM) and a call's values up to ANSWER_MAX bytes as JSON.
// - A value that repeats the community or a passphrase has it masked with `*`.
//
// usm.rs has the SNMPv3 crypto, client.rs the exchange, agent.rs an agent the tests run.

pub mod agent;
pub mod ber;
pub mod client;
pub mod usm;

use std::net::SocketAddr;
use std::time::{Duration, Instant};

use serde_json::{json, Value as Json};

use ber::Value;
pub use client::{Ask, Credentials, Tries};

/// The default SNMP port.
pub const PORT: u16 = 161;
const WALK_FOR: Duration = Duration::from_secs(20);
const WALK_DEFAULT: usize = 500;
const WALK_MAX: usize = 2000;
const OIDS_MAX: usize = 64;
const REPETITIONS_MAX: u32 = 50;
const ANSWER_MAX: usize = 4 * 1024 * 1024;
/// The fewest bytes of a secret that are masked in values (a shorter one would mask ordinary text).
const MASK_MIN: usize = 4;

pub fn oid_text(arcs: &[u32]) -> String {
    sidegrid_package::snmp::text(arcs)
}

/// An SNMP address as the user types it: `host` or `host:port` (an IPv6 host in brackets when it has a port), port 161 when
/// left out. The host and port, or why not.
pub fn parse_address(text: &str) -> Result<(String, u16), String> {
    let t = text.trim();
    let t = t.strip_prefix("snmp://").unwrap_or(t).trim_end_matches('/');
    let wrong = || "the address is host or host:port, such as 192.168.1.20 or nas.local:161".to_string();
    if t.is_empty() || t.len() > 255 || t.contains(['/', '@', '?', '#', ' ']) {
        return Err(wrong());
    }
    let (host, port) = if let Some(rest) = t.strip_prefix('[') {
        let (h, after) = rest.split_once(']').ok_or_else(wrong)?;
        let port = match after.strip_prefix(':') {
            Some(p) => Some(p),
            None if after.is_empty() => None,
            None => return Err(wrong()),
        };
        h.parse::<std::net::Ipv6Addr>().map_err(|_| wrong())?;
        (format!("[{h}]"), port)
    } else if t.matches(':').count() > 1 {
        // a bare IPv6 address (no port)
        t.parse::<std::net::Ipv6Addr>().map_err(|_| wrong())?;
        (format!("[{t}]"), None)
    } else {
        let (h, p) = t.split_once(':').map_or((t, None), |(h, p)| (h, Some(p)));
        let ok = !h.is_empty() && h.len() <= 253 && h.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-' || b == b'_');
        if !ok {
            return Err(wrong());
        }
        (h.to_ascii_lowercase(), p)
    };
    let port = match port {
        None => PORT,
        Some(p) => p.parse::<u16>().ok().filter(|p| *p > 0).ok_or_else(wrong)?,
    };
    Ok((host, port))
}

/// The agent's socket address: the host looked up now (its first address).
pub async fn resolve(host: &str, port: u16) -> Result<SocketAddr, String> {
    let bare = host.trim_start_matches('[').trim_end_matches(']');
    if let Ok(ip) = bare.parse::<std::net::IpAddr>() {
        return Ok(SocketAddr::new(ip, port));
    }
    let found = tokio::time::timeout(Duration::from_secs(5), tokio::net::lookup_host((bare, port)))
        .await
        .map_err(|_| format!("looking up {bare} timed out"))?
        .map_err(|_| format!("{bare} doesn't resolve to an address"))?;
    let all: Vec<SocketAddr> = found.collect();
    all.iter().find(|a| a.is_ipv4()).or(all.first()).copied().ok_or_else(|| format!("{bare} doesn't resolve to an address"))
}

/// Which read a connector asked for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Op {
    Get,
    Next,
    Bulk,
    Walk,
}

/// A connector's SNMP call, checked: what to read, how long to try, and the limits it asked for within the app's.
#[derive(Clone, Debug)]
pub struct Call {
    pub op: Op,
    pub oids: Vec<Vec<u32>>,
    pub tries: Tries,
    pub non_repeaters: u32,
    pub max_repetitions: u32,
    pub limit: usize,
}

/// A connector's arguments (`{ op, oids, timeout?, retries?, nonRepeaters?, maxRepetitions?, limit? }`) as a call, every OID
/// inside `allowed`; or why not, in plain words.
pub fn call_of(args: &Json, allowed: &[Vec<u32>]) -> Result<Call, String> {
    let op = match args.get("op").and_then(Json::as_str) {
        Some("get") => Op::Get,
        Some("next") => Op::Next,
        Some("bulk") => Op::Bulk,
        Some("walk") => Op::Walk,
        _ => return Err("an SNMP read is get, next, bulk or walk".into()),
    };
    let texts: Vec<String> = match args.get("oids") {
        Some(Json::String(s)) => vec![s.clone()],
        Some(Json::Array(a)) => {
            a.iter().map(|x| x.as_str().map(str::to_string).ok_or("each OID is a dotted string")).collect::<Result<_, _>>()?
        }
        _ => return Err("name the OIDs to read, such as \"1.3.6.1.2.1.1.5.0\"".into()),
    };
    let most = if op == Op::Walk { 1 } else { OIDS_MAX };
    if texts.is_empty() || texts.len() > most {
        return Err(if op == Op::Walk { "a walk reads one subtree".into() } else { format!("a read takes 1–{OIDS_MAX} OIDs") });
    }
    let mut oids = Vec::new();
    for t in &texts {
        let arcs =
            sidegrid_package::snmp::parse(t).ok_or_else(|| format!("{} isn't a dotted OID", t.chars().take(80).collect::<String>()))?;
        if !sidegrid_package::snmp::allowed(&arcs, allowed) {
            return Err(format!("{t} isn't inside the widget's snmp.oids"));
        }
        oids.push(arcs);
    }
    let num = |k: &str| args.get(k).and_then(Json::as_f64).filter(|n| n.is_finite());
    let timeout = Duration::from_millis(num("timeout").map_or(2000.0, |n| n.clamp(1000.0, 10_000.0)) as u64);
    let retries = num("retries").map_or(1.0, |n| n.clamp(0.0, 2.0)) as u32;
    let non_repeaters = num("nonRepeaters").map_or(0.0, |n| n.clamp(0.0, oids.len() as f64)) as u32;
    let max_repetitions = num("maxRepetitions").map_or(10.0, |n| n.clamp(1.0, f64::from(REPETITIONS_MAX))) as u32;
    let limit = num("limit").map_or(WALK_DEFAULT as f64, |n| n.clamp(1.0, WALK_MAX as f64)) as usize;
    Ok(Call { op, oids, tries: Tries { timeout, retries }, non_repeaters, max_repetitions, limit })
}

/// `secret` blanked with `*` wherever it appears in `bytes`.
fn mask(bytes: &[u8], secrets: &[Vec<u8>]) -> Vec<u8> {
    let mut out = bytes.to_vec();
    for s in secrets.iter().filter(|s| s.len() >= MASK_MIN) {
        let mut i = 0;
        while i + s.len() <= out.len() {
            if out[i..i + s.len()] == s[..] {
                out[i..i + s.len()].fill(b'*');
                i += s.len();
            } else {
                i += 1;
            }
        }
    }
    out
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// A variable as the connector gets it: `{ oid, type, value, hex? }`.
pub fn value_json(oid: &[u32], v: &Value, secrets: &[Vec<u8>]) -> Json {
    let o = oid_text(oid);
    let plain = |t: &str, value: Json| json!({ "oid": o, "type": t, "value": value });
    match v {
        Value::Integer(n) => plain("integer", json!(n)),
        Value::OctetString(b) => {
            let b = mask(b, secrets);
            json!({ "oid": o, "type": "string", "value": String::from_utf8(b.clone()).ok(), "hex": hex(&b) })
        }
        Value::Null => plain("null", Json::Null),
        Value::Oid(a) => plain("oid", json!(oid_text(a))),
        Value::IpAddress(a) => plain("ipaddress", json!(std::net::Ipv4Addr::from(*a).to_string())),
        Value::Counter32(n) => plain("counter32", json!(n)),
        Value::Gauge32(n) => plain("gauge32", json!(n)),
        Value::TimeTicks(n) => plain("timeticks", json!(n)),
        Value::Opaque(b) => json!({ "oid": o, "type": "opaque", "value": Json::Null, "hex": hex(&mask(b, secrets)) }),
        // a decimal string: a Counter64 can pass 2^53
        Value::Counter64(n) => plain("counter64", json!(n.to_string())),
        Value::NoSuchObject => plain("noSuchObject", Json::Null),
        Value::NoSuchInstance => plain("noSuchInstance", Json::Null),
        Value::EndOfMibView => plain("endOfMibView", Json::Null),
    }
}

async fn ask(addr: SocketAddr, creds: &Credentials, a: &Ask, tries: Tries) -> Result<Vec<(Vec<u32>, Value)>, client::Failure> {
    client::exchange(addr, creds, a, tries).await
}

/// A connector's call on the agent at `addr`: its values as JSON, those outside `allowed` dropped.
pub async fn run(addr: SocketAddr, creds: &Credentials, call: &Call, allowed: &[Vec<u32>], secrets: &[Vec<u8>]) -> Result<Json, String> {
    let inside = |o: &[u32]| sidegrid_package::snmp::allowed(o, allowed);
    let values: Vec<(Vec<u32>, Value)> = match call.op {
        Op::Get => {
            let got = ask(addr, creds, &Ask::Get(call.oids.clone()), call.tries).await.map_err(client::Failure::text)?;
            got.into_iter().filter(|(o, _)| inside(o)).collect()
        }
        Op::Next => {
            let got = ask(addr, creds, &Ask::Next(call.oids.clone()), call.tries).await.map_err(client::Failure::text)?;
            // a step past the subtrees keeps its place as endOfMibView, under the OID that was asked for
            got.into_iter()
                .enumerate()
                .map(|(i, (o, v))| if inside(&o) { (o, v) } else { (call.oids.get(i).cloned().unwrap_or_default(), Value::EndOfMibView) })
                .collect()
        }
        Op::Bulk => {
            let a = Ask::Bulk { oids: call.oids.clone(), non_repeaters: call.non_repeaters, max_repetitions: call.max_repetitions };
            let got = ask(addr, creds, &a, call.tries).await.map_err(client::Failure::text)?;
            got.into_iter().filter(|(o, _)| inside(o)).collect()
        }
        Op::Walk => walk(addr, creds, &call.oids[0], call.limit, call.tries).await?,
    };
    let list: Vec<Json> = values.iter().map(|(o, v)| value_json(o, v, secrets)).collect();
    let out = Json::Array(list);
    if out.to_string().len() > ANSWER_MAX {
        return Err("the answer is larger than 4 MiB: read less at a time".into());
    }
    Ok(out)
}

/// Every value under `root`, in order, by GetBulk: up to `limit` of them, or what came in WALK_FOR.
async fn walk(addr: SocketAddr, creds: &Credentials, root: &[u32], limit: usize, tries: Tries) -> Result<Vec<(Vec<u32>, Value)>, String> {
    let started = Instant::now();
    let mut out: Vec<(Vec<u32>, Value)> = Vec::new();
    let mut cursor = root.to_vec();
    let mut reps: u32 = 25;
    'walk: while out.len() < limit {
        let left = WALK_FOR.saturating_sub(started.elapsed());
        if left.is_zero() {
            break;
        }
        let max_repetitions = reps.min((limit - out.len()) as u32).max(1);
        let a = Ask::Bulk { oids: vec![cursor.clone()], non_repeaters: 0, max_repetitions };
        let got = match tokio::time::timeout(left, ask(addr, creds, &a, tries)).await {
            Err(_) => break,
            Ok(Err(client::Failure::TooBig)) if reps > 1 => {
                reps /= 2;
                continue;
            }
            Ok(Err(e)) if out.is_empty() => return Err(e.text()),
            // a later step failing ends the walk with what it read
            Ok(Err(_)) => break,
            Ok(Ok(g)) => g,
        };
        if got.is_empty() {
            break;
        }
        for (o, v) in got {
            // the end of the subtree, of the agent's view, or an agent that doesn't move forward
            if v == Value::EndOfMibView || !sidegrid_package::snmp::within(&o, root) || o <= cursor {
                break 'walk;
            }
            cursor = o.clone();
            out.push((o, v));
            if out.len() >= limit {
                break 'walk;
            }
        }
    }
    Ok(out)
}

/// The Test button: the agent's system group (sysDescr, sysObjectID, sysUpTime, sysContact, sysName, sysLocation).
pub async fn system(addr: SocketAddr, creds: &Credentials, secrets: &[Vec<u8>]) -> Result<Json, String> {
    let oids: Vec<Vec<u32>> = (1..=6).map(|i| vec![1, 3, 6, 1, 2, 1, 1, i, 0]).collect();
    let tries = Tries { timeout: Duration::from_secs(2), retries: 1 };
    let got = ask(addr, creds, &Ask::Get(oids), tries).await.map_err(client::Failure::text)?;
    let mut out = serde_json::Map::new();
    for (o, v) in &got {
        let name = match o.get(7) {
            Some(1) => "descr",
            Some(2) => "objectId",
            Some(3) => "uptime",
            Some(4) => "contact",
            Some(5) => "name",
            Some(6) => "location",
            _ => continue,
        };
        out.insert(name.into(), value_json(o, v, secrets)["value"].clone());
    }
    Ok(Json::Object(out))
}

#[cfg(test)]
mod tests;
