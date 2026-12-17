// An SNMP agent for the tests (this module's and tests/routes_snmp.rs): a MIB in memory answered over UDP on 127.0.0.1, for v2c
// with a community and for v3 with USM users, as RFC 3414 has an agent do it: engine discovery by Report, the time window, the
// MAC checked, privacy. It shares the codec and the crypto with the client, so it proves only that both sides agree; a real
// agent (net-snmp's snmpd) is checked by the ignored `snmp_live` test.

use std::collections::BTreeMap;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::Instant;

use super::ber::{self, Header, Kind, Pdu, Usm, V3Data, Value};
use super::usm::{AuthProtocol, PrivProtocol};

#[derive(Clone)]
pub struct User {
    pub name: Vec<u8>,
    pub auth: Option<(AuthProtocol, Vec<u8>)>,
    pub privacy: Option<(PrivProtocol, Vec<u8>)>,
}

/// What the agent is, and what the tests may change while it runs.
pub struct State {
    pub mib: BTreeMap<Vec<u32>, Value>,
    pub community: Vec<u8>,
    pub users: Vec<User>,
    pub engine_id: Vec<u8>,
    pub boots: i64,
    /// Seconds added to the agent's clock (to move it out of a client's time window).
    pub skew: i64,
    /// The most bytes an answer may take before it is tooBig.
    pub max_answer: usize,
    /// Every request's PDU kind as it came, and its version (1 for v2c, 3 for v3): what the tests check the client sent.
    pub seen: Vec<(i64, Option<Kind>)>,
    /// Answers nothing while set (a device that is off).
    pub silent: bool,
    started: Instant,
}

impl State {
    pub fn new(mib: BTreeMap<Vec<u32>, Value>, community: &str, users: Vec<User>) -> Self {
        State {
            mib,
            community: community.as_bytes().to_vec(),
            users,
            engine_id: vec![0x80, 0x00, 0x1F, 0x88, 0x80, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88],
            boots: 5,
            skew: 0,
            max_answer: 1400,
            seen: Vec::new(),
            silent: false,
            started: Instant::now(),
        }
    }

    fn time(&self) -> i64 {
        self.started.elapsed().as_secs() as i64 + 1000 + self.skew
    }

    fn next_after(&self, oid: &[u32]) -> (Vec<u32>, Value) {
        use std::ops::Bound::{Excluded, Unbounded};
        self.mib
            .range::<Vec<u32>, _>((Excluded(oid.to_vec()), Unbounded))
            .next()
            .map_or_else(|| (oid.to_vec(), Value::EndOfMibView), |(k, v)| (k.clone(), v.clone()))
    }

    /// The Response to a read.
    fn answer(&self, p: &Pdu) -> Pdu {
        let mut out = Pdu { kind: Kind::Response, request_id: p.request_id, error_status: 0, error_index: 0, varbinds: vec![] };
        match p.kind {
            Kind::Get => {
                for (o, _) in &p.varbinds {
                    out.varbinds.push((o.clone(), self.mib.get(o).cloned().unwrap_or(Value::NoSuchInstance)));
                }
            }
            Kind::GetNext => out.varbinds = p.varbinds.iter().map(|(o, _)| self.next_after(o)).collect(),
            Kind::GetBulk => {
                let n = (p.error_status.max(0) as usize).min(p.varbinds.len());
                let reps = p.error_index.max(0) as usize;
                for (o, _) in &p.varbinds[..n] {
                    out.varbinds.push(self.next_after(o));
                }
                let mut cursors: Vec<Vec<u32>> = p.varbinds[n..].iter().map(|(o, _)| o.clone()).collect();
                'reps: for _ in 0..reps {
                    let mut ended = true;
                    for c in cursors.iter_mut() {
                        let (o, v) = self.next_after(c);
                        ended &= v == Value::EndOfMibView;
                        *c = o.clone();
                        out.varbinds.push((o, v));
                    }
                    if ended || cursors.is_empty() {
                        break 'reps;
                    }
                }
            }
            _ => {}
        }
        if ber::pdu(&out).len() > self.max_answer {
            return Pdu { error_status: 1, error_index: 0, varbinds: p.varbinds.clone(), ..out };
        }
        out
    }
}

const COUNTER: &[u32] = &[1, 3, 6, 1, 6, 3, 15, 1, 1];

/// Starts the agent on a free port of 127.0.0.1: its address, and its state to look at or change.
pub async fn spawn(state: State) -> (SocketAddr, Arc<Mutex<State>>) {
    let socket = tokio::net::UdpSocket::bind("127.0.0.1:0").await.expect("a UDP port");
    let addr = socket.local_addr().expect("its address");
    let state = Arc::new(Mutex::new(state));
    let shared = Arc::clone(&state);
    tokio::spawn(async move {
        let mut buf = vec![0u8; 65_536];
        let mut salt: u64 = 0x5A17;
        loop {
            let Ok((n, from)) = socket.recv_from(&mut buf).await else { break };
            let reply = {
                let mut st = shared.lock().unwrap_or_else(|e| e.into_inner());
                salt += 1;
                handle(&mut st, &buf[..n], salt)
            };
            if let Some(r) = reply {
                let _ = socket.send_to(&r, from).await;
            }
        }
    });
    (addr, state)
}

fn handle(st: &mut State, bytes: &[u8], salt: u64) -> Option<Vec<u8>> {
    let version = ber::version_of(bytes).ok()?;
    if version == 1 {
        let tag = request_tag(bytes);
        st.seen.push((1, tag));
        let (community, pdu) = ber::decode_v2c(bytes).ok()?;
        if st.silent || community != st.community {
            return None;
        }
        return Some(ber::v2c(&community, &st.answer(&pdu)));
    }
    if version != 3 {
        st.seen.push((version, None));
        return None;
    }
    let m = ber::decode_v3(bytes).ok()?;
    if st.silent {
        return None;
    }
    let report = |st: &State, counter: u32, user: &User, authed: bool, request_id: i32| {
        let p = Pdu {
            kind: Kind::Report,
            request_id,
            error_status: 0,
            error_index: 0,
            varbinds: vec![([COUNTER, &[counter, 0]].concat(), Value::Counter32(1))],
        };
        reply(st, m.header.msg_id, user, authed, false, &p, salt)
    };
    let nobody = User { name: m.usm.user.clone(), auth: None, privacy: None };
    // discovery: no engine ID named
    if m.usm.engine_id.is_empty() {
        st.seen.push((3, None));
        return Some(report(st, 4, &nobody, false, request_id_of(&m).unwrap_or(0)));
    }
    let Some(user) = st.users.iter().find(|u| u.name == m.usm.user).cloned() else {
        st.seen.push((3, None));
        return Some(report(st, 3, &nobody, false, 0));
    };
    let wants_auth = m.header.flags & ber::FLAG_AUTH != 0;
    let wants_priv = m.header.flags & ber::FLAG_PRIV != 0;
    if wants_auth != user.auth.is_some() || wants_priv != user.privacy.is_some() {
        st.seen.push((3, None));
        return Some(report(st, 1, &nobody, false, 0));
    }
    if m.usm.engine_id != st.engine_id {
        st.seen.push((3, None));
        return Some(report(st, 4, &nobody, false, 0));
    }
    if let Some((proto, pass)) = &user.auth {
        let key = proto.localized(pass, &st.engine_id);
        let mut zeroed = bytes.to_vec();
        zeroed[m.auth_range.clone()].fill(0);
        if proto.mac(&key, &zeroed) != m.usm.auth {
            st.seen.push((3, None));
            return Some(report(st, 5, &nobody, false, 0));
        }
        // the time window (RFC 3414 3.2 step 7): the same boots, within 150 s
        if m.usm.boots != st.boots || (m.usm.time - st.time()).abs() > 150 {
            st.seen.push((3, None));
            return Some(report(st, 2, &user, true, 0));
        }
    }
    let plain = match (&m.data, &user.privacy, &user.auth) {
        (V3Data::Plain(p), None, _) => p.clone(),
        (V3Data::Encrypted(enc), Some((pp, pass)), Some((ap, _))) => {
            let key = pp.key(*ap, &ap.localized(pass, &st.engine_id));
            match pp.decrypt(&key, m.usm.boots as u32, m.usm.time as u32, &m.usm.privacy, enc) {
                Ok(p) => p,
                Err(_) => return Some(report(st, 6, &nobody, false, 0)),
            }
        }
        _ => return None,
    };
    let Ok((_, _, pdu)) = ber::decode_scoped(&plain) else {
        st.seen.push((3, request_tag_scoped(&plain)));
        return Some(report(st, 6, &nobody, false, 0));
    };
    st.seen.push((3, Some(pdu.kind)));
    let answer = st.answer(&pdu);
    Some(reply(st, m.header.msg_id, &user, wants_auth, wants_priv, &answer, salt))
}

fn request_id_of(m: &ber::V3) -> Option<i32> {
    match &m.data {
        V3Data::Plain(p) => ber::decode_scoped(p).ok().map(|(_, _, p)| p.request_id),
        V3Data::Encrypted(_) => None,
    }
}

/// The PDU tag of a v2c request, read raw (a tag the decoder refuses, such as SetRequest's, is recorded as None).
fn request_tag(bytes: &[u8]) -> Option<Kind> {
    ber::decode_v2c(bytes).ok().map(|(_, p)| p.kind)
}

fn request_tag_scoped(bytes: &[u8]) -> Option<Kind> {
    ber::decode_scoped(bytes).ok().map(|(_, _, p)| p.kind)
}

fn reply(st: &State, msg_id: i32, user: &User, auth: bool, privacy: bool, p: &Pdu, salt: u64) -> Vec<u8> {
    let scoped = ber::scoped(&st.engine_id, &[], p);
    let mut flags = 0;
    let (boots, time) = (st.boots, st.time());
    let (data, priv_params) = match (privacy, &user.privacy, &user.auth) {
        (true, Some((pp, pass)), Some((ap, _))) => {
            let key = pp.key(*ap, &ap.localized(pass, &st.engine_id));
            let (enc, params) = pp.encrypt(&key, boots as u32, time as u32, salt, &scoped);
            flags |= ber::FLAG_PRIV;
            (ber::tlv(ber::OCTET_STRING, &enc), params)
        }
        _ => (scoped, Vec::new()),
    };
    let auth_proto = user.auth.as_ref().filter(|_| auth);
    if auth_proto.is_some() {
        flags |= ber::FLAG_AUTH;
    }
    let usm = Usm {
        engine_id: st.engine_id.clone(),
        boots,
        time,
        user: user.name.clone(),
        auth: auth_proto.map(|(a, _)| vec![0; a.mac_len()]).unwrap_or_default(),
        privacy: priv_params,
    };
    let (mut bytes, range) = ber::v3(Header { msg_id, max_size: 65_507, flags }, &usm, &data);
    if let Some((a, pass)) = auth_proto {
        let mac = a.mac(&a.localized(pass, &st.engine_id), &bytes);
        bytes[range].copy_from_slice(&mac);
    }
    bytes
}

/// A small MIB: the system group, two interfaces and a 64-bit counter, and a subtree beside the system group.
pub fn sample_mib() -> BTreeMap<Vec<u32>, Value> {
    let o = |s: &str| sidegrid_package::snmp::parse(s).expect("an OID");
    let mut m = BTreeMap::new();
    m.insert(o("1.3.6.1.2.1.1.1.0"), Value::OctetString(b"TerraMaster TOS 6 (Linux 6.1)".to_vec()));
    m.insert(o("1.3.6.1.2.1.1.2.0"), Value::Oid(o("1.3.6.1.4.1.8072.3.2.10")));
    m.insert(o("1.3.6.1.2.1.1.3.0"), Value::TimeTicks(123_456));
    m.insert(o("1.3.6.1.2.1.1.4.0"), Value::OctetString(b"admin@example.com".to_vec()));
    m.insert(o("1.3.6.1.2.1.1.5.0"), Value::OctetString(b"nas".to_vec()));
    m.insert(o("1.3.6.1.2.1.1.6.0"), Value::OctetString(b"Closet".to_vec()));
    m.insert(o("1.3.6.1.2.1.2.2.1.2.1"), Value::OctetString(b"lo".to_vec()));
    m.insert(o("1.3.6.1.2.1.2.2.1.2.2"), Value::OctetString(b"eth0".to_vec()));
    m.insert(o("1.3.6.1.2.1.2.2.1.6.2"), Value::OctetString(vec![0x00, 0x11, 0x32, 0xAB, 0xCD, 0xEF]));
    m.insert(o("1.3.6.1.2.1.10.7.2.1.1.1"), Value::Integer(1));
    m.insert(o("1.3.6.1.2.1.25.1.1.0"), Value::TimeTicks(99));
    m.insert(o("1.3.6.1.2.1.31.1.1.1.6.2"), Value::Counter64(18_446_744_073_709_551_000));
    m.insert(o("1.3.6.1.4.1.2021.4.5.0"), Value::Integer(8_000_000));
    m.insert(o("1.3.6.1.4.1.2021.4.6.0"), Value::Integer(-3));
    m.insert(o("1.3.6.1.4.1.2021.10.1.3.1"), Value::OctetString(b"0.42".to_vec()));
    m
}
