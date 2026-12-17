// One SNMP exchange over UDP: a read request out, its answer back, with the try timeout and retries the caller asked for. v2c
// sends the community; v3 discovers the agent's engine (an empty-engine request the agent answers with a Report), localizes the
// user's keys to it, signs and encrypts as the security level says, checks the answer's MAC before reading it, and keeps the
// agent's clock (boots and time) in step, again once when the agent reports the message outside its time window.
//
// The socket is connected to the agent's address, so the OS drops datagrams from anywhere else; an answer must carry the
// request's own IDs, and anything that doesn't decode is ignored. Answers are read up to MAX_DATAGRAM bytes.

use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use super::ber::{self, Header, Kind, Pdu, Usm, V3Data, Value};
use super::usm::{AuthProtocol, PrivProtocol};

/// The largest datagram read, and the size the app says it takes (RFC 3412 msgMaxSize).
pub const MAX_DATAGRAM: usize = 65_507;

/// Who the app is to the agent.
#[derive(Clone, Debug)]
pub enum Credentials {
    /// A v2c community.
    Community(Vec<u8>),
    /// An SNMPv3 user: its name, and the auth and privacy protocols with their passphrases (as its security level says).
    Usm { user: Vec<u8>, auth: Option<(AuthProtocol, Vec<u8>)>, privacy: Option<(PrivProtocol, Vec<u8>)> },
}

/// What to ask: a read only.
#[derive(Clone, Debug)]
pub enum Ask {
    Get(Vec<Vec<u32>>),
    Next(Vec<Vec<u32>>),
    Bulk { oids: Vec<Vec<u32>>, non_repeaters: u32, max_repetitions: u32 },
}

#[derive(Clone, Copy, Debug)]
pub struct Tries {
    /// How long to wait for each try's answer.
    pub timeout: Duration,
    /// Tries after the first.
    pub retries: u32,
}

/// An agent's engine as discovered, its clock as last heard, and the keys localized to it.
#[derive(Clone)]
struct Engine {
    id: Vec<u8>,
    boots: i64,
    time: i64,
    heard: Instant,
    /// The keys for one user's passphrases on this engine: (which passphrases, as a hash), auth key, privacy key.
    keys: Option<([u8; 32], Vec<u8>, Vec<u8>)>,
}

impl Engine {
    fn time_now(&self) -> i64 {
        (self.time + self.heard.elapsed().as_secs() as i64).min(i64::from(i32::MAX))
    }
}

fn engines() -> &'static Mutex<HashMap<String, Engine>> {
    static ENGINES: OnceLock<Mutex<HashMap<String, Engine>>> = OnceLock::new();
    ENGINES.get_or_init(|| Mutex::new(HashMap::new()))
}

/// A random 31-bit ID (request and message IDs are positive here, as most agents expect).
fn random_id() -> i32 {
    let mut b = [0u8; 4];
    let _ = getrandom::fill(&mut b);
    (u32::from_be_bytes(b) & 0x7FFF_FFFF).max(1) as i32
}

/// The privacy salt: a counter starting at a random value, never the same twice in this run.
fn salt() -> u64 {
    static SALT: OnceLock<AtomicU64> = OnceLock::new();
    SALT.get_or_init(|| {
        let mut b = [0u8; 8];
        let _ = getrandom::fill(&mut b);
        AtomicU64::new(u64::from_be_bytes(b))
    })
    .fetch_add(1, Ordering::SeqCst)
}

fn pdu_of(ask: &Ask, request_id: i32) -> Pdu {
    let binds = |oids: &[Vec<u32>]| oids.iter().map(|o| (o.clone(), Value::Null)).collect();
    match ask {
        Ask::Get(o) => Pdu { kind: Kind::Get, request_id, error_status: 0, error_index: 0, varbinds: binds(o) },
        Ask::Next(o) => Pdu { kind: Kind::GetNext, request_id, error_status: 0, error_index: 0, varbinds: binds(o) },
        Ask::Bulk { oids, non_repeaters, max_repetitions } => Pdu {
            kind: Kind::GetBulk,
            request_id,
            error_status: i64::from(*non_repeaters),
            error_index: i64::from(*max_repetitions),
            varbinds: binds(oids),
        },
    }
}

/// The error-status names of RFC 3416 3.
fn status_name(n: i64) -> String {
    let names = [
        "noError",
        "tooBig",
        "noSuchName",
        "badValue",
        "readOnly",
        "genErr",
        "noAccess",
        "wrongType",
        "wrongLength",
        "wrongEncoding",
        "wrongValue",
        "noCreation",
        "inconsistentValue",
        "resourceUnavailable",
        "commitFailed",
        "undoFailed",
        "authorizationError",
        "notWritable",
        "inconsistentName",
    ];
    usize::try_from(n).ok().and_then(|i| names.get(i)).map_or_else(|| format!("error {n}"), |s| s.to_string())
}

/// An agent's error answer, in plain words.
#[derive(Debug, PartialEq, Eq)]
pub enum Failure {
    /// tooBig: the caller may ask for less.
    TooBig,
    Other(String),
}

impl From<String> for Failure {
    fn from(s: String) -> Self {
        Failure::Other(s)
    }
}

impl Failure {
    pub fn text(self) -> String {
        match self {
            Failure::TooBig => "the answer is too big for the device to send: ask for fewer values".into(),
            Failure::Other(s) => s,
        }
    }
}

/// The answer's variables, or why there are none.
pub async fn exchange(addr: SocketAddr, creds: &Credentials, ask: &Ask, tries: Tries) -> Result<Vec<(Vec<u32>, Value)>, Failure> {
    let socket = tokio::net::UdpSocket::bind(if addr.is_ipv6() { "[::]:0" } else { "0.0.0.0:0" })
        .await
        .map_err(|e| format!("can't open a UDP socket: {e}"))?;
    socket.connect(addr).await.map_err(|e| format!("can't reach {addr}: {e}"))?;
    let request_id = random_id();
    let pdu = pdu_of(ask, request_id);
    let answer = match creds {
        Credentials::Community(c) => {
            let bytes = ber::v2c(c, &pdu);
            let got = send_and_wait(
                &socket,
                addr,
                tries,
                |_| bytes.clone(),
                |b| {
                    let (community, p) = ber::decode_v2c(b).ok()?;
                    (community == *c && p.request_id == request_id && p.kind == Kind::Response).then_some(p)
                },
            )
            .await
            .map_err(|e| {
                if e.starts_with("no answer") {
                    format!("{e} (check the address, the community, and that the device's SNMP v2c is on)")
                } else {
                    e
                }
            })?;
            got
        }
        Credentials::Usm { user, auth, privacy } => v3(&socket, addr, user, auth.as_ref(), privacy.as_ref(), &pdu, tries).await?,
    };
    if answer.error_status != 0 {
        if answer.error_status == 1 {
            return Err(Failure::TooBig);
        }
        let which = usize::try_from(answer.error_index - 1).ok().and_then(|i| pdu.varbinds.get(i)).map(|(o, _)| super::oid_text(o));
        return Err(Failure::Other(format!(
            "the device answered {}{}",
            status_name(answer.error_status),
            which.map(|o| format!(" for {o}")).unwrap_or_default()
        )));
    }
    Ok(answer.varbinds)
}

/// Sends what `make` builds for each try and waits for an answer `take` accepts. `make` gets the try's number.
async fn send_and_wait<T>(
    socket: &tokio::net::UdpSocket,
    addr: SocketAddr,
    tries: Tries,
    mut make: impl FnMut(u32) -> Vec<u8>,
    mut take: impl FnMut(&[u8]) -> Option<T>,
) -> Result<T, String> {
    let mut buf = vec![0u8; MAX_DATAGRAM + 1];
    for attempt in 0..=tries.retries {
        let bytes = make(attempt);
        socket.send(&bytes).await.map_err(|e| format!("can't send to {addr}: {e}"))?;
        let deadline = tokio::time::Instant::now() + tries.timeout;
        loop {
            let got = tokio::time::timeout_at(deadline, socket.recv(&mut buf)).await;
            let Ok(got) = got else { break };
            let Ok(n) = got else {
                // an ICMP port unreachable comes back as an error on a connected socket: the next try may still be heard
                break;
            };
            if n > MAX_DATAGRAM {
                continue;
            }
            if let Some(answer) = take(&buf[..n]) {
                return Ok(answer);
            }
        }
    }
    let secs = tries.timeout.as_secs_f64();
    Err(format!("no answer from {addr} in {} tries of {secs} s", tries.retries + 1))
}

const UNKNOWN_ENGINE: &[u32] = &[1, 3, 6, 1, 6, 3, 15, 1, 1, 4, 0];
const NOT_IN_TIME: &[u32] = &[1, 3, 6, 1, 6, 3, 15, 1, 1, 2, 0];

/// What a Report's counter means, in plain words (RFC 3414 usmStats, RFC 3412 snmpMPDStats).
fn report_text(oid: &[u32], user: &[u8]) -> String {
    let user = String::from_utf8_lossy(user);
    match oid {
        [1, 3, 6, 1, 6, 3, 15, 1, 1, 1, 0] => format!("the device doesn't allow that security level for the user {user}"),
        [1, 3, 6, 1, 6, 3, 15, 1, 1, 2, 0] => "the device says the message is outside its time window".into(),
        [1, 3, 6, 1, 6, 3, 15, 1, 1, 3, 0] => format!("the device has no SNMPv3 user {user}"),
        [1, 3, 6, 1, 6, 3, 15, 1, 1, 4, 0] => "the device doesn't know the engine the request named".into(),
        [1, 3, 6, 1, 6, 3, 15, 1, 1, 5, 0] => "the device refused the authentication: check the passphrase and the protocol".into(),
        [1, 3, 6, 1, 6, 3, 15, 1, 1, 6, 0] => "the device couldn't decrypt the request: check the privacy passphrase and protocol".into(),
        o => format!("the device reported {}", super::oid_text(o)),
    }
}

/// What came back to a v3 request: the PDU, and whether it was authenticated (and the agent's clock it carried).
struct V3Answer {
    pdu: Pdu,
    authenticated: bool,
    usm: Usm,
}

/// A v3 exchange: discovery when the engine isn't known yet, then the request, resynchronized once if the agent says so.
async fn v3(
    socket: &tokio::net::UdpSocket,
    addr: SocketAddr,
    user: &[u8],
    auth: Option<&(AuthProtocol, Vec<u8>)>,
    privacy: Option<&(PrivProtocol, Vec<u8>)>,
    pdu: &Pdu,
    tries: Tries,
) -> Result<Pdu, Failure> {
    let key = format!("{addr}|{}", String::from_utf8_lossy(user));
    let mut rediscovered = false;
    let mut resynced = false;
    loop {
        let known = engines().lock().unwrap_or_else(|e| e.into_inner()).get(&key).cloned();
        let mut engine = match known {
            Some(e) => e,
            None => {
                let e = discover(socket, addr, tries).await?;
                rediscovered = true;
                e
            }
        };
        // the passphrases' keys, localized to this engine (once: it takes a megabyte of hashing per passphrase)
        let fingerprint: [u8; 32] = {
            let mut parts: Vec<u8> = Vec::new();
            for (tag, pass) in [
                (auth.map(|a| format!("{:?}", a.0)), auth.map(|a| a.1.as_slice())),
                (privacy.map(|p| format!("{:?}", p.0)), privacy.map(|p| p.1.as_slice())),
            ] {
                parts.extend(tag.unwrap_or_default().as_bytes());
                parts.push(0);
                parts.extend(pass.unwrap_or_default());
                parts.push(0);
            }
            parts.extend(&engine.id);
            sha2::Sha256::digest(&parts).into()
        };
        let (auth_key, priv_key) = match &engine.keys {
            Some((f, a, p)) if *f == fingerprint => (a.clone(), p.clone()),
            _ => {
                let a = auth.map(|(proto, pass)| proto.localized(pass, &engine.id)).unwrap_or_default();
                let p = match (auth, privacy) {
                    (Some((ap, _)), Some((pp, pass))) => pp.key(*ap, &ap.localized(pass, &engine.id)),
                    _ => Vec::new(),
                };
                engine.keys = Some((fingerprint, a.clone(), p.clone()));
                (a, p)
            }
        };
        engines().lock().unwrap_or_else(|e| e.into_inner()).insert(key.clone(), engine.clone());

        let answer = v3_once(socket, addr, user, auth, privacy, &auth_key, &priv_key, &engine, pdu, tries).await?;
        if answer.pdu.kind == Kind::Response {
            if answer.authenticated {
                let mut map = engines().lock().unwrap_or_else(|e| e.into_inner());
                if let Some(e) = map.get_mut(&key) {
                    (e.boots, e.time, e.heard) = (answer.usm.boots, answer.usm.time, Instant::now());
                }
            }
            return Ok(answer.pdu);
        }
        // a Report: why the agent didn't answer
        let counter = answer.pdu.varbinds.first().map(|(o, _)| o.clone()).unwrap_or_default();
        if counter == NOT_IN_TIME && answer.authenticated && !resynced {
            // the agent's clock, from an authenticated report: try again once, in its time window
            resynced = true;
            let mut map = engines().lock().unwrap_or_else(|e| e.into_inner());
            if let Some(e) = map.get_mut(&key) {
                (e.boots, e.time, e.heard) = (answer.usm.boots, answer.usm.time, Instant::now());
            }
            continue;
        }
        if (counter == UNKNOWN_ENGINE || counter == NOT_IN_TIME) && !rediscovered {
            // the agent restarted with another engine ID, or its clock moved: discover it again, once
            engines().lock().unwrap_or_else(|e| e.into_inner()).remove(&key);
            continue;
        }
        return Err(Failure::Other(report_text(&counter, user)));
    }
}

/// Engine discovery (RFC 3414 4): an unauthenticated request with no engine ID, which the agent answers with a Report that
/// carries its engine ID, boots and time.
async fn discover(socket: &tokio::net::UdpSocket, addr: SocketAddr, tries: Tries) -> Result<Engine, String> {
    let request_id = random_id();
    let probe = Pdu { kind: Kind::Get, request_id, error_status: 0, error_index: 0, varbinds: vec![] };
    let data = ber::scoped(&[], &[], &probe);
    let ids = std::sync::Mutex::new(Vec::<i32>::new());
    let usm = Usm::default();
    let got = send_and_wait(
        socket,
        addr,
        tries,
        |_| {
            let msg_id = random_id();
            ids.lock().unwrap_or_else(|e| e.into_inner()).push(msg_id);
            ber::v3(Header { msg_id, max_size: MAX_DATAGRAM as i32, flags: ber::FLAG_REPORTABLE }, &usm, &data).0
        },
        |b| {
            let m = ber::decode_v3(b).ok()?;
            if !ids.lock().unwrap_or_else(|e| e.into_inner()).contains(&m.header.msg_id) {
                return None;
            }
            let V3Data::Plain(plain) = &m.data else { return None };
            let (_, _, p) = ber::decode_scoped(plain).ok()?;
            (p.kind == Kind::Report && !m.usm.engine_id.is_empty() && m.usm.engine_id.len() <= 32).then_some(m.usm)
        },
    )
    .await
    .map_err(|e| if e.starts_with("no answer") { format!("{e} (check the address, and that the device's SNMPv3 is on)") } else { e })?;
    Ok(Engine { id: got.engine_id, boots: got.boots, time: got.time, heard: Instant::now(), keys: None })
}

#[allow(clippy::too_many_arguments)]
async fn v3_once(
    socket: &tokio::net::UdpSocket,
    addr: SocketAddr,
    user: &[u8],
    auth: Option<&(AuthProtocol, Vec<u8>)>,
    privacy: Option<&(PrivProtocol, Vec<u8>)>,
    auth_key: &[u8],
    priv_key: &[u8],
    engine: &Engine,
    pdu: &Pdu,
    tries: Tries,
) -> Result<V3Answer, String> {
    let scoped = ber::scoped(&engine.id, &[], pdu);
    let mut flags = ber::FLAG_REPORTABLE;
    if auth.is_some() {
        flags |= ber::FLAG_AUTH;
    }
    let privacy = privacy.filter(|_| auth.is_some());
    if privacy.is_some() {
        flags |= ber::FLAG_PRIV;
    }
    v3_exchange(socket, addr, user, auth, privacy, auth_key, priv_key, engine, &scoped, flags, pdu.request_id, tries).await
}

/// Builds, sends and waits for one v3 request (with its retries), checking each answer's IDs, MAC and privacy.
#[allow(clippy::too_many_arguments)]
async fn v3_exchange(
    socket: &tokio::net::UdpSocket,
    addr: SocketAddr,
    user: &[u8],
    auth: Option<&(AuthProtocol, Vec<u8>)>,
    privacy: Option<&(PrivProtocol, Vec<u8>)>,
    auth_key: &[u8],
    priv_key: &[u8],
    engine: &Engine,
    scoped: &[u8],
    flags: u8,
    request_id: i32,
    tries: Tries,
) -> Result<V3Answer, String> {
    let ids = std::sync::Mutex::new(Vec::<i32>::new());
    let make = |_: u32| {
        let msg_id = random_id();
        ids.lock().unwrap_or_else(|e| e.into_inner()).push(msg_id);
        let boots = engine.boots.clamp(0, i64::from(i32::MAX));
        let time = engine.time_now();
        let (data, priv_params) = match privacy {
            Some((p, _)) => {
                let (enc, params) = p.encrypt(priv_key, boots as u32, time as u32, salt(), scoped);
                (ber::tlv(ber::OCTET_STRING, &enc), params)
            }
            None => (scoped.to_vec(), Vec::new()),
        };
        let usm = Usm {
            engine_id: engine.id.clone(),
            boots,
            time,
            user: user.to_vec(),
            auth: auth.map(|(a, _)| vec![0u8; a.mac_len()]).unwrap_or_default(),
            privacy: priv_params,
        };
        let (mut bytes, range) = ber::v3(Header { msg_id, max_size: MAX_DATAGRAM as i32, flags }, &usm, &data);
        if let Some((a, _)) = auth {
            let mac = a.mac(auth_key, &bytes);
            bytes[range].copy_from_slice(&mac);
        }
        bytes
    };
    let take = |b: &[u8]| -> Option<V3Answer> {
        let m = ber::decode_v3(b).ok()?;
        if !ids.lock().unwrap_or_else(|e| e.into_inner()).contains(&m.header.msg_id) {
            return None;
        }
        let authenticated = m.header.flags & ber::FLAG_AUTH != 0;
        if authenticated {
            // an answer that says it is authenticated must be, with this user's key on this engine
            let (proto, _) = auth?;
            if m.usm.engine_id != engine.id || m.usm.user != user || m.usm.auth.len() != proto.mac_len() {
                return None;
            }
            let mut zeroed = b.to_vec();
            zeroed[m.auth_range.clone()].fill(0);
            let mac = proto.mac(auth_key, &zeroed);
            if !constant_eq(&mac, &m.usm.auth) {
                return None;
            }
        }
        let plain = match &m.data {
            V3Data::Plain(p) => p.clone(),
            V3Data::Encrypted(enc) => {
                // only an authenticated answer is decrypted (RFC 3414 3.2 step 8 needs auth with privacy)
                let (p, _) = privacy.filter(|_| authenticated)?;
                let boots = u32::try_from(m.usm.boots).ok()?;
                let time = u32::try_from(m.usm.time).ok()?;
                p.decrypt(priv_key, boots, time, &m.usm.privacy, enc).ok()?
            }
        };
        let (_, _, pdu) = ber::decode_scoped(&plain).ok()?;
        match pdu.kind {
            // a Response must match the request and come at the request's security level
            Kind::Response if pdu.request_id == request_id && (authenticated || auth.is_none()) => {}
            // a Report may come unauthenticated (an unknown user, a wrong digest): it is only ever read as an error
            Kind::Report => {}
            _ => return None,
        }
        Some(V3Answer { pdu, authenticated, usm: m.usm })
    };
    send_and_wait(socket, addr, tries, make, take).await.map_err(|e| {
        if e.starts_with("no answer") {
            format!("{e} (check the address, the user and its passphrases)")
        } else {
            e
        }
    })
}

fn constant_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// Forgets what was learned of agents (for the tests, which run agents that restart).
#[cfg(test)]
pub fn forget_engines() {
    engines().lock().unwrap_or_else(|e| e.into_inner()).clear();
}

use sha2::Digest as _;
