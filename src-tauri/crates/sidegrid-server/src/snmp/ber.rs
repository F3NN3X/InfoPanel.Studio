// SNMP's wire format (RFC 3416, RFC 3412, RFC 3414): the BER subset an SNMP message uses, and the v2c and v3 messages built on it.
// Only what a reader needs: GetRequest, GetNextRequest and GetBulkRequest go out; Response and Report come back. There is no
// SetRequest here at all, so the app can't send one. Decoding is strict and bounded: single-byte tags, definite lengths of at
// most four bytes that fit what is left, integers that fit their type, OIDs of at most 128 arcs below 2^32.

use std::ops::Range;

pub const INTEGER: u8 = 0x02;
pub const OCTET_STRING: u8 = 0x04;
pub const NULL: u8 = 0x05;
pub const OBJECT_ID: u8 = 0x06;
pub const SEQUENCE: u8 = 0x30;
pub const IP_ADDRESS: u8 = 0x40;
pub const COUNTER32: u8 = 0x41;
pub const GAUGE32: u8 = 0x42;
pub const TIMETICKS: u8 = 0x43;
pub const OPAQUE: u8 = 0x44;
pub const COUNTER64: u8 = 0x46;
pub const NO_SUCH_OBJECT: u8 = 0x80;
pub const NO_SUCH_INSTANCE: u8 = 0x81;
pub const END_OF_MIB_VIEW: u8 = 0x82;

/// A variable's value.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Value {
    Integer(i64),
    OctetString(Vec<u8>),
    Null,
    Oid(Vec<u32>),
    IpAddress([u8; 4]),
    Counter32(u32),
    Gauge32(u32),
    TimeTicks(u32),
    Opaque(Vec<u8>),
    Counter64(u64),
    NoSuchObject,
    NoSuchInstance,
    EndOfMibView,
}

/// A PDU's kind. Requests are only ever reads.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Get,
    GetNext,
    GetBulk,
    Response,
    Report,
}

impl Kind {
    fn tag(self) -> u8 {
        match self {
            Kind::Get => 0xA0,
            Kind::GetNext => 0xA1,
            Kind::Response => 0xA2,
            Kind::GetBulk => 0xA5,
            Kind::Report => 0xA8,
        }
    }

    fn of(tag: u8) -> Option<Kind> {
        Some(match tag {
            0xA0 => Kind::Get,
            0xA1 => Kind::GetNext,
            0xA2 => Kind::Response,
            0xA5 => Kind::GetBulk,
            0xA8 => Kind::Report,
            _ => return None,
        })
    }
}

/// A PDU. For GetBulk, `error_status` is non-repeaters and `error_index` max-repetitions (RFC 3416 4.2.3).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Pdu {
    pub kind: Kind,
    pub request_id: i32,
    pub error_status: i64,
    pub error_index: i64,
    pub varbinds: Vec<(Vec<u32>, Value)>,
}

// --- encoding ---

fn length(n: usize, out: &mut Vec<u8>) {
    if n < 0x80 {
        out.push(n as u8);
    } else {
        let bytes = (n as u32).to_be_bytes();
        let skip = bytes.iter().take_while(|b| **b == 0).count();
        out.push(0x80 | (4 - skip) as u8);
        out.extend_from_slice(&bytes[skip..]);
    }
}

/// How many bytes a TLV's tag and length take for `n` bytes of content.
pub fn header_len(n: usize) -> usize {
    let mut v = Vec::new();
    length(n, &mut v);
    1 + v.len()
}

pub fn tlv(tag: u8, content: &[u8]) -> Vec<u8> {
    let mut out = vec![tag];
    length(content.len(), &mut out);
    out.extend_from_slice(content);
    out
}

/// A signed integer in its fewest two's-complement bytes.
pub fn int(tag: u8, n: i64) -> Vec<u8> {
    let bytes = n.to_be_bytes();
    let mut start = 0;
    while start < 7 && ((bytes[start] == 0 && bytes[start + 1] & 0x80 == 0) || (bytes[start] == 0xFF && bytes[start + 1] & 0x80 != 0)) {
        start += 1;
    }
    tlv(tag, &bytes[start..])
}

/// An unsigned integer (Counter32, Gauge32, TimeTicks, Counter64): a leading zero when its top bit is set.
pub fn uint(tag: u8, n: u64) -> Vec<u8> {
    let bytes = n.to_be_bytes();
    let skip = bytes.iter().take_while(|b| **b == 0).count().min(7);
    let mut content = Vec::with_capacity(9);
    if bytes[skip] & 0x80 != 0 {
        content.push(0);
    }
    content.extend_from_slice(&bytes[skip..]);
    tlv(tag, &content)
}

pub fn oid(arcs: &[u32]) -> Vec<u8> {
    let mut content = Vec::new();
    let mut push = |mut n: u64| {
        let mut tmp = [0u8; 10];
        let mut i = tmp.len();
        loop {
            i -= 1;
            tmp[i] = (n & 0x7F) as u8 | if i == tmp.len() - 1 { 0 } else { 0x80 };
            n >>= 7;
            if n == 0 {
                break;
            }
        }
        content.extend_from_slice(&tmp[i..]);
    };
    match arcs {
        [] => {}
        [a] => push(u64::from(*a) * 40),
        [a, b, rest @ ..] => {
            push(u64::from(*a) * 40 + u64::from(*b));
            for r in rest {
                push(u64::from(*r));
            }
        }
    }
    tlv(OBJECT_ID, &content)
}

pub fn value(v: &Value) -> Vec<u8> {
    match v {
        Value::Integer(n) => int(INTEGER, *n),
        Value::OctetString(b) => tlv(OCTET_STRING, b),
        Value::Null => tlv(NULL, &[]),
        Value::Oid(a) => oid(a),
        Value::IpAddress(a) => tlv(IP_ADDRESS, a),
        Value::Counter32(n) => uint(COUNTER32, u64::from(*n)),
        Value::Gauge32(n) => uint(GAUGE32, u64::from(*n)),
        Value::TimeTicks(n) => uint(TIMETICKS, u64::from(*n)),
        Value::Opaque(b) => tlv(OPAQUE, b),
        Value::Counter64(n) => uint(COUNTER64, *n),
        Value::NoSuchObject => tlv(NO_SUCH_OBJECT, &[]),
        Value::NoSuchInstance => tlv(NO_SUCH_INSTANCE, &[]),
        Value::EndOfMibView => tlv(END_OF_MIB_VIEW, &[]),
    }
}

pub fn pdu(p: &Pdu) -> Vec<u8> {
    let mut binds = Vec::new();
    for (name, v) in &p.varbinds {
        let mut one = oid(name);
        one.extend(value(v));
        binds.extend(tlv(SEQUENCE, &one));
    }
    let mut content = int(INTEGER, i64::from(p.request_id));
    content.extend(int(INTEGER, p.error_status));
    content.extend(int(INTEGER, p.error_index));
    content.extend(tlv(SEQUENCE, &binds));
    tlv(p.kind.tag(), &content)
}

/// A v2c message: version 1, the community, the PDU.
pub fn v2c(community: &[u8], p: &Pdu) -> Vec<u8> {
    let mut content = int(INTEGER, 1);
    content.extend(tlv(OCTET_STRING, community));
    content.extend(pdu(p));
    tlv(SEQUENCE, &content)
}

/// A scoped PDU (RFC 3412): the context engine ID and name, then the PDU.
pub fn scoped(context_engine: &[u8], context_name: &[u8], p: &Pdu) -> Vec<u8> {
    let mut content = tlv(OCTET_STRING, context_engine);
    content.extend(tlv(OCTET_STRING, context_name));
    content.extend(pdu(p));
    tlv(SEQUENCE, &content)
}

/// The USM security parameters (RFC 3414 2.4).
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Usm {
    pub engine_id: Vec<u8>,
    pub boots: i64,
    pub time: i64,
    pub user: Vec<u8>,
    pub auth: Vec<u8>,
    pub privacy: Vec<u8>,
}

pub const FLAG_AUTH: u8 = 0x01;
pub const FLAG_PRIV: u8 = 0x02;
pub const FLAG_REPORTABLE: u8 = 0x04;

/// A v3 message's header (msgGlobalData).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Header {
    pub msg_id: i32,
    pub max_size: i32,
    pub flags: u8,
}

/// A v3 message with the USM, `data` being the scoped PDU's TLV or the encrypted PDU's OCTET STRING TLV. Also the byte range of
/// the authentication parameters' value, which the sender fills with the MAC of the whole message.
pub fn v3(h: Header, usm: &Usm, data: &[u8]) -> (Vec<u8>, Range<usize>) {
    let mut global = int(INTEGER, i64::from(h.msg_id));
    global.extend(int(INTEGER, i64::from(h.max_size)));
    global.extend(tlv(OCTET_STRING, &[h.flags]));
    global.extend(int(INTEGER, 3));
    let global = tlv(SEQUENCE, &global);

    let mut sec = tlv(OCTET_STRING, &usm.engine_id);
    sec.extend(int(INTEGER, usm.boots));
    sec.extend(int(INTEGER, usm.time));
    sec.extend(tlv(OCTET_STRING, &usm.user));
    let auth_at = sec.len() + header_len(usm.auth.len());
    sec.extend(tlv(OCTET_STRING, &usm.auth));
    sec.extend(tlv(OCTET_STRING, &usm.privacy));
    let sec_seq = tlv(SEQUENCE, &sec);
    let sec_octets = tlv(OCTET_STRING, &sec_seq);

    let version = int(INTEGER, 3);
    let content_len = version.len() + global.len() + sec_octets.len() + data.len();
    let mut out = Vec::with_capacity(content_len + 6);
    out.push(SEQUENCE);
    length(content_len, &mut out);
    let start = out.len() + version.len() + global.len() + header_len(sec_seq.len()) + header_len(sec.len()) + auth_at;
    out.extend(version);
    out.extend(global);
    out.extend(sec_octets);
    out.extend_from_slice(data);
    (out, start..start + usm.auth.len())
}

// --- decoding ---

/// A cursor over a TLV's content.
pub struct Reader<'a> {
    bytes: &'a [u8],
    at: usize,
    /// Where `bytes` starts in the whole message, for ranges.
    base: usize,
}

type R<T> = Result<T, String>;

fn bad(what: &str) -> String {
    format!("the answer isn't valid SNMP ({what})")
}

impl<'a> Reader<'a> {
    pub fn new(bytes: &'a [u8]) -> Self {
        Reader { bytes, at: 0, base: 0 }
    }

    pub fn done(&self) -> bool {
        self.at >= self.bytes.len()
    }

    /// The next TLV: its tag, its content, and where that content sits in the whole message.
    pub fn tlv(&mut self) -> R<(u8, &'a [u8], Range<usize>)> {
        let b = self.bytes;
        let tag = *b.get(self.at).ok_or_else(|| bad("it ends early"))?;
        if tag & 0x1F == 0x1F {
            return Err(bad("a long tag"));
        }
        let first = *b.get(self.at + 1).ok_or_else(|| bad("it ends early"))?;
        let mut at = self.at + 2;
        let len = if first < 0x80 {
            usize::from(first)
        } else {
            let n = usize::from(first & 0x7F);
            if n == 0 || n > 4 {
                return Err(bad("an indefinite or huge length"));
            }
            let mut len = 0usize;
            for _ in 0..n {
                len = (len << 8) | usize::from(*b.get(at).ok_or_else(|| bad("it ends early"))?);
                at += 1;
            }
            len
        };
        let end = at.checked_add(len).filter(|e| *e <= b.len()).ok_or_else(|| bad("a length past its end"))?;
        self.at = end;
        Ok((tag, &b[at..end], self.base + at..self.base + end))
    }

    /// The next TLV, which must have `tag`, as a reader over its content.
    pub fn enter(&mut self, tag: u8) -> R<Reader<'a>> {
        let (t, content, range) = self.tlv()?;
        if t != tag {
            return Err(bad(&format!("tag {t:#04x} where {tag:#04x} belongs")));
        }
        Ok(Reader { bytes: content, at: 0, base: range.start })
    }

    pub fn octets(&mut self) -> R<(&'a [u8], Range<usize>)> {
        let (t, c, r) = self.tlv()?;
        if t != OCTET_STRING {
            return Err(bad("an octet string expected"));
        }
        Ok((c, r))
    }

    pub fn integer(&mut self) -> R<i64> {
        let (t, c, _) = self.tlv()?;
        if t != INTEGER {
            return Err(bad("an integer expected"));
        }
        signed(c)
    }
}

fn signed(c: &[u8]) -> R<i64> {
    if c.is_empty() || c.len() > 8 {
        return Err(bad("an integer's size"));
    }
    let mut n: i64 = if c[0] & 0x80 != 0 { -1 } else { 0 };
    for b in c {
        n = (n << 8) | i64::from(*b);
    }
    Ok(n)
}

fn unsigned(c: &[u8], max: u64) -> R<u64> {
    if c.is_empty() || c.len() > 9 || c[0] & 0x80 != 0 || (c.len() == 9 && c[0] != 0) {
        return Err(bad("an unsigned integer's size"));
    }
    let n = c.iter().fold(0u128, |n, b| (n << 8) | u128::from(*b));
    u64::try_from(n).ok().filter(|n| *n <= max).ok_or_else(|| bad("an unsigned integer too large"))
}

pub fn decode_oid(c: &[u8]) -> R<Vec<u32>> {
    if c.is_empty() {
        return Err(bad("an empty OID"));
    }
    let mut subs = Vec::new();
    let mut n: u64 = 0;
    let mut started = false;
    for (i, b) in c.iter().enumerate() {
        if !started && *b == 0x80 {
            return Err(bad("an OID arc with a leading zero"));
        }
        started = true;
        n = (n << 7) | u64::from(b & 0x7F);
        if n > u64::from(u32::MAX) + 80 {
            return Err(bad("an OID arc too large"));
        }
        if b & 0x80 == 0 {
            subs.push(n);
            n = 0;
            started = false;
        } else if i == c.len() - 1 {
            return Err(bad("an OID that ends mid-arc"));
        }
    }
    let first = subs[0];
    let (a, b) = if first < 40 {
        (0, first)
    } else if first < 80 {
        (1, first - 40)
    } else {
        (2, first - 80)
    };
    let mut arcs = vec![a as u32, u32::try_from(b).map_err(|_| bad("an OID arc too large"))?];
    for s in &subs[1..] {
        arcs.push(u32::try_from(*s).map_err(|_| bad("an OID arc too large"))?);
    }
    if arcs.len() > 128 {
        return Err(bad("an OID of more than 128 arcs"));
    }
    Ok(arcs)
}

fn decode_value(tag: u8, c: &[u8]) -> R<Value> {
    let empty = |v: Value| if c.is_empty() { Ok(v) } else { Err(bad("content where there should be none")) };
    Ok(match tag {
        INTEGER => Value::Integer(signed(c)?),
        OCTET_STRING => Value::OctetString(c.to_vec()),
        NULL => empty(Value::Null)?,
        OBJECT_ID => Value::Oid(decode_oid(c)?),
        IP_ADDRESS => Value::IpAddress(c.try_into().map_err(|_| bad("an IP address of other than 4 bytes"))?),
        COUNTER32 => Value::Counter32(unsigned(c, u64::from(u32::MAX))? as u32),
        GAUGE32 => Value::Gauge32(unsigned(c, u64::from(u32::MAX))? as u32),
        TIMETICKS => Value::TimeTicks(unsigned(c, u64::from(u32::MAX))? as u32),
        OPAQUE => Value::Opaque(c.to_vec()),
        COUNTER64 => Value::Counter64(unsigned(c, u64::MAX)?),
        NO_SUCH_OBJECT => empty(Value::NoSuchObject)?,
        NO_SUCH_INSTANCE => empty(Value::NoSuchInstance)?,
        END_OF_MIB_VIEW => empty(Value::EndOfMibView)?,
        t => return Err(bad(&format!("a value of type {t:#04x}"))),
    })
}

pub fn decode_pdu(r: &mut Reader) -> R<Pdu> {
    let (tag, content, range) = r.tlv()?;
    let kind = Kind::of(tag).ok_or_else(|| bad(&format!("a PDU of type {tag:#04x}")))?;
    let mut p = Reader { bytes: content, at: 0, base: range.start };
    let request_id = i32::try_from(p.integer()?).map_err(|_| bad("a request ID"))?;
    let error_status = p.integer()?;
    let error_index = p.integer()?;
    let mut binds = p.enter(SEQUENCE)?;
    let mut varbinds = Vec::new();
    while !binds.done() {
        let mut one = binds.enter(SEQUENCE)?;
        let (t, c, _) = one.tlv()?;
        if t != OBJECT_ID {
            return Err(bad("a variable without its OID"));
        }
        let name = decode_oid(c)?;
        let (t, c, _) = one.tlv()?;
        varbinds.push((name, decode_value(t, c)?));
        if varbinds.len() > 10_000 {
            return Err(bad("too many variables"));
        }
    }
    Ok(Pdu { kind, request_id, error_status, error_index, varbinds })
}

/// A v2c message: its community and PDU.
pub fn decode_v2c(bytes: &[u8]) -> R<(Vec<u8>, Pdu)> {
    let mut top = Reader::new(bytes);
    let mut m = top.enter(SEQUENCE)?;
    if m.integer()? != 1 {
        return Err(bad("not SNMP v2c"));
    }
    let (community, _) = m.octets()?;
    let pdu = decode_pdu(&mut m)?;
    Ok((community.to_vec(), pdu))
}

/// A v3 message as it came, before any check: the header, the USM parameters, where the MAC sits, and the data (a scoped PDU's
/// bytes, or the encrypted PDU's).
#[derive(Debug)]
pub struct V3 {
    pub header: Header,
    pub usm: Usm,
    pub auth_range: Range<usize>,
    pub data: V3Data,
}

#[derive(Debug)]
pub enum V3Data {
    /// The scoped PDU's TLV.
    Plain(Vec<u8>),
    /// The encrypted scoped PDU.
    Encrypted(Vec<u8>),
}

/// The SNMP version a message says it is (0 for v1, 1 for v2c, 3 for v3).
pub fn version_of(bytes: &[u8]) -> R<i64> {
    Reader::new(bytes).enter(SEQUENCE)?.integer()
}

pub fn decode_v3(bytes: &[u8]) -> R<V3> {
    let mut top = Reader::new(bytes);
    let mut m = top.enter(SEQUENCE)?;
    if m.integer()? != 3 {
        return Err(bad("not SNMPv3"));
    }
    let mut g = m.enter(SEQUENCE)?;
    let msg_id = i32::try_from(g.integer()?).map_err(|_| bad("a message ID"))?;
    let max_size = i32::try_from(g.integer()?).map_err(|_| bad("a maximum size"))?;
    let (flags, _) = g.octets()?;
    let flags = *flags.first().filter(|_| flags.len() == 1).ok_or_else(|| bad("the flags"))?;
    if g.integer()? != 3 {
        return Err(bad("a security model other than USM"));
    }
    let (_, sec_range) = m.octets()?;
    let mut sec_outer = Reader { bytes: &bytes[sec_range.clone()], at: 0, base: sec_range.start };
    let mut s = sec_outer.enter(SEQUENCE)?;
    let (engine_id, _) = s.octets()?;
    let boots = s.integer()?;
    let time = s.integer()?;
    let (user, _) = s.octets()?;
    let (auth, auth_range) = s.octets()?;
    let (privacy, _) = s.octets()?;
    let usm = Usm { engine_id: engine_id.to_vec(), boots, time, user: user.to_vec(), auth: auth.to_vec(), privacy: privacy.to_vec() };
    let begin = m.base + m.at;
    let (tag, content, range) = m.tlv()?;
    let data = match tag {
        SEQUENCE => V3Data::Plain(bytes[begin..range.end].to_vec()),
        OCTET_STRING => V3Data::Encrypted(content.to_vec()),
        _ => return Err(bad("the message's data")),
    };
    Ok(V3 { header: Header { msg_id, max_size, flags }, usm, auth_range, data })
}

/// A scoped PDU: its context engine ID and name, and the PDU. Padding after it (from DES) is ignored.
pub fn decode_scoped(bytes: &[u8]) -> R<(Vec<u8>, Vec<u8>, Pdu)> {
    let mut top = Reader::new(bytes);
    let mut s = top.enter(SEQUENCE)?;
    let (engine, _) = s.octets()?;
    let (name, _) = s.octets()?;
    let pdu = decode_pdu(&mut s)?;
    Ok((engine.to_vec(), name.to_vec(), pdu))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn integers_take_their_fewest_bytes_both_ways() {
        for (n, bytes) in [(0i64, vec![0u8]), (127, vec![0x7F]), (128, vec![0, 0x80]), (-1, vec![0xFF]), (-129, vec![0xFF, 0x7F])] {
            let enc = int(INTEGER, n);
            assert_eq!(&enc[2..], &bytes[..], "{n}");
            assert_eq!(signed(&enc[2..]).unwrap(), n);
        }
        let big = uint(COUNTER64, u64::MAX);
        assert_eq!(big[1], 9, "a leading zero keeps it unsigned");
        assert_eq!(decode_value(COUNTER64, &big[2..]).unwrap(), Value::Counter64(u64::MAX));
        assert!(decode_value(COUNTER32, &uint(COUNTER64, 1 << 32)[2..]).is_err(), "a Counter32 fits 32 bits");
        assert!(unsigned(&[0x80], u64::MAX).is_err(), "a negative unsigned value is refused");
    }

    #[test]
    fn oids_round_trip_including_large_arcs() {
        for o in [vec![1, 3, 6, 1, 2, 1, 1, 5, 0], vec![1, 3, 6, 1, 4, 1, u32::MAX], vec![2, 999, 3], vec![0, 0]] {
            let enc = oid(&o);
            assert_eq!(decode_oid(&enc[2..]).unwrap(), o);
        }
        assert_eq!(oid(&[1, 3, 6, 1]), [0x06, 0x03, 0x2B, 0x06, 0x01]);
        assert!(decode_oid(&[0x2B, 0x86]).is_err(), "it ends mid-arc");
        assert!(decode_oid(&[0x2B, 0x80, 0x01]).is_err(), "a leading zero in an arc");
        assert!(decode_oid(&[0x2B, 0x90, 0x80, 0x80, 0x80, 0x00]).is_err(), "an arc past 2^32");
    }

    #[test]
    fn a_v2c_message_round_trips_and_lengths_are_bounded() {
        let p = Pdu {
            kind: Kind::Response,
            request_id: -7,
            error_status: 0,
            error_index: 0,
            varbinds: vec![
                (vec![1, 3, 6, 1, 2, 1, 1, 5, 0], Value::OctetString(vec![b'x'; 300])),
                (vec![1, 3, 6, 1, 2, 1, 1, 3, 0], Value::TimeTicks(4_000_000_000)),
                (vec![1, 3, 6, 1, 2, 1, 4, 20, 1, 1], Value::IpAddress([10, 0, 0, 1])),
                (vec![1, 3, 6, 1, 2, 1, 1, 9], Value::EndOfMibView),
            ],
        };
        let bytes = v2c(b"public", &p);
        assert_eq!(decode_v2c(&bytes).unwrap(), (b"public".to_vec(), p));
        let mut cut = bytes.clone();
        cut.truncate(bytes.len() - 1);
        assert!(decode_v2c(&cut).is_err(), "a truncated message");
        assert!(Reader::new(&[0x30, 0x85, 1, 0, 0, 0, 0]).tlv().is_err(), "a five-byte length");
        assert!(Reader::new(&[0x30, 0x80]).tlv().is_err(), "an indefinite length");
        assert!(Reader::new(&[0x30, 0x84, 0xFF, 0xFF, 0xFF, 0xFF]).tlv().is_err(), "a length past the end");
        // a SetRequest (0xA3) is no PDU this reads
        let mut set = bytes.clone();
        let at = set.iter().position(|b| *b == 0xA2).unwrap();
        set[at] = 0xA3;
        assert!(decode_v2c(&set).is_err());
    }

    #[test]
    fn a_v3_message_says_where_its_mac_goes() {
        let usm = Usm {
            engine_id: vec![0x80, 0, 0x1F, 0x88, 4],
            boots: 3,
            time: 1234,
            user: b"nas".to_vec(),
            auth: vec![0; 12],
            privacy: vec![],
        };
        let p = Pdu {
            kind: Kind::Get,
            request_id: 9,
            error_status: 0,
            error_index: 0,
            varbinds: vec![(vec![1, 3, 6, 1, 2, 1, 1, 5, 0], Value::Null)],
        };
        let data = scoped(&usm.engine_id, b"", &p);
        let (mut bytes, range) = v3(Header { msg_id: 77, max_size: 65507, flags: FLAG_AUTH | FLAG_REPORTABLE }, &usm, &data);
        assert_eq!(range.len(), 12);
        bytes[range.clone()].copy_from_slice(&[0xAB; 12]);
        let m = decode_v3(&bytes).unwrap();
        assert_eq!(m.auth_range, range);
        assert_eq!(m.usm.auth, vec![0xAB; 12]);
        assert_eq!((m.header.msg_id, m.usm.boots, m.usm.time, m.usm.user.as_slice()), (77, 3, 1234, &b"nas"[..]));
        let V3Data::Plain(plain) = m.data else { panic!("plain data") };
        assert_eq!(decode_scoped(&plain).unwrap().2, p);
        assert_eq!(version_of(&bytes).unwrap(), 3);
    }
}
