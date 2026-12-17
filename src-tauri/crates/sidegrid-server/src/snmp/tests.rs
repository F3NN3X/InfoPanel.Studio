// The SNMP client against the test agent (agent.rs): v2c and every SNMPv3 security setup, the subtree rules, the limits, the
// error texts, engine discovery and the time window. And, ignored unless asked for, the same reads against a real net-snmp agent.

use super::agent::{self, sample_mib, State, User};
use super::usm::{AuthProtocol, PrivProtocol};
use super::*;
use serde_json::json;

fn oids(list: &[&str]) -> Vec<Vec<u32>> {
    list.iter().map(|s| sidegrid_package::snmp::parse(s).unwrap()).collect()
}

fn call(args: serde_json::Value, allowed: &[Vec<u32>]) -> Call {
    call_of(&args, allowed).unwrap()
}

fn quick() -> serde_json::Value {
    json!({ "timeout": 1000, "retries": 0 })
}

fn with(mut a: serde_json::Value, b: serde_json::Value) -> serde_json::Value {
    for (k, v) in b.as_object().unwrap() {
        a[k] = v.clone();
    }
    a
}

const ALLOWED: [&str; 3] = ["1.3.6.1.2.1.1", "1.3.6.1.2.1.2.2.1", "1.3.6.1.2.1.31.1.1"];

#[tokio::test]
async fn v2c_reads_inside_the_subtrees_and_drops_the_rest() {
    let (addr, st) = agent::spawn(State::new(sample_mib(), "s3cret-community", vec![])).await;
    let creds = Credentials::Community(b"s3cret-community".to_vec());
    let allowed = oids(&ALLOWED);
    let secrets = vec![b"s3cret-community".to_vec()];

    let got = run(
        addr,
        &creds,
        &call(json!({ "op": "get", "oids": ["1.3.6.1.2.1.1.5.0", "1.3.6.1.2.1.1.3.0", "1.3.6.1.2.1.1.9.0"] }), &allowed),
        &allowed,
        &secrets,
    )
    .await
    .unwrap();
    assert_eq!(
        got,
        json!([
            { "oid": "1.3.6.1.2.1.1.5.0", "type": "string", "value": "nas", "hex": "6e6173" },
            { "oid": "1.3.6.1.2.1.1.3.0", "type": "timeticks", "value": 123456 },
            { "oid": "1.3.6.1.2.1.1.9.0", "type": "noSuchInstance", "value": null },
        ])
    );

    // next past the system group lands outside the subtrees: endOfMibView in its place, under the OID asked for
    let system = oids(&["1.3.6.1.2.1.1"]);
    let next =
        run(addr, &creds, &call(json!({ "op": "next", "oids": ["1.3.6.1.2.1.1.6.0", "1.3.6.1.2.1.1.1"] }), &system), &system, &secrets)
            .await
            .unwrap();
    assert_eq!(next[0], json!({ "oid": "1.3.6.1.2.1.1.6.0", "type": "endOfMibView", "value": null }), "{next}");
    assert_eq!(next[1]["oid"], "1.3.6.1.2.1.1.1.0");

    // a bulk that runs past the interfaces table drops what's outside (ifDescr's neighbour 10.7 isn't allowed)
    let bulk = run(
        addr,
        &creds,
        &call(json!({ "op": "bulk", "oids": ["1.3.6.1.2.1.2.2.1.2"], "maxRepetitions": 6 }), &allowed),
        &allowed,
        &secrets,
    )
    .await
    .unwrap();
    let names: Vec<&str> = bulk.as_array().unwrap().iter().map(|v| v["oid"].as_str().unwrap()).collect();
    assert_eq!(names, ["1.3.6.1.2.1.2.2.1.2.1", "1.3.6.1.2.1.2.2.1.2.2", "1.3.6.1.2.1.2.2.1.6.2", "1.3.6.1.2.1.31.1.1.1.6.2"]);
    assert_eq!(
        bulk[2],
        json!({ "oid": "1.3.6.1.2.1.2.2.1.6.2", "type": "string", "value": null, "hex": "001132abcdef" }),
        "a MAC isn't UTF-8"
    );
    assert_eq!(bulk[3], json!({ "oid": "1.3.6.1.2.1.31.1.1.1.6.2", "type": "counter64", "value": "18446744073709551000" }));

    // a walk stays in its subtree, in order
    let walk = run(addr, &creds, &call(json!({ "op": "walk", "oids": "1.3.6.1.2.1.1" }), &allowed), &allowed, &secrets).await.unwrap();
    assert_eq!(walk.as_array().unwrap().len(), 6);
    assert_eq!(walk[1], json!({ "oid": "1.3.6.1.2.1.1.2.0", "type": "oid", "value": "1.3.6.1.4.1.8072.3.2.10" }));
    let limited =
        run(addr, &creds, &call(json!({ "op": "walk", "oids": "1.3.6.1.2.1.1", "limit": 2 }), &allowed), &allowed, &secrets).await.unwrap();
    assert_eq!(limited.as_array().unwrap().len(), 2);

    // only reads went out
    let seen = st.lock().unwrap().seen.clone();
    assert!(
        !seen.is_empty()
            && seen.iter().all(|(v, k)| *v == 1 && matches!(k, Some(ber::Kind::Get | ber::Kind::GetNext | ber::Kind::GetBulk))),
        "{seen:?}"
    );
}

#[tokio::test]
async fn a_value_that_repeats_the_secret_is_masked_and_a_wrong_community_times_out() {
    let mut mib = sample_mib();
    mib.insert(oids(&["1.3.6.1.2.1.1.4.0"])[0].clone(), ber::Value::OctetString(b"community is s3cret-community, ok".to_vec()));
    let (addr, _) = agent::spawn(State::new(mib, "s3cret-community", vec![])).await;
    let allowed = oids(&ALLOWED);
    let secrets = vec![b"s3cret-community".to_vec()];
    let creds = Credentials::Community(b"s3cret-community".to_vec());
    let got = run(addr, &creds, &call(json!({ "op": "get", "oids": "1.3.6.1.2.1.1.4.0" }), &allowed), &allowed, &secrets).await.unwrap();
    assert_eq!(got[0]["value"], "community is ****************, ok");
    assert!(!got.to_string().contains(&hex(b"s3cret-community")), "nor in the hex");

    let wrong = Credentials::Community(b"public".to_vec());
    let e = run(addr, &wrong, &call(with(json!({ "op": "get", "oids": "1.3.6.1.2.1.1.5.0" }), quick()), &allowed), &allowed, &[])
        .await
        .unwrap_err();
    assert!(e.starts_with("no answer from 127.0.0.1:") && e.contains("community"), "{e}");
}

#[tokio::test]
async fn a_walk_asks_for_less_when_the_answer_is_too_big() {
    let mut st = State::new(sample_mib(), "c0mmunity", vec![]);
    st.max_answer = 120;
    let (addr, _) = agent::spawn(st).await;
    let allowed = oids(&["1.3.6.1.2.1.1"]);
    let walk = run(
        addr,
        &Credentials::Community(b"c0mmunity".to_vec()),
        &call(json!({ "op": "walk", "oids": "1.3.6.1.2.1.1" }), &allowed),
        &allowed,
        &[],
    )
    .await
    .unwrap();
    assert_eq!(walk.as_array().unwrap().len(), 6, "{walk}");
    let e = run(
        addr,
        &Credentials::Community(b"c0mmunity".to_vec()),
        &call(json!({ "op": "bulk", "oids": "1.3.6.1.2.1.1", "maxRepetitions": 50 }), &allowed),
        &allowed,
        &[],
    )
    .await
    .unwrap_err();
    assert!(e.contains("too big"), "{e}");
}

fn users() -> Vec<User> {
    let u = |name: &str, auth: Option<(AuthProtocol, &str)>, privacy: Option<(PrivProtocol, &str)>| User {
        name: name.as_bytes().to_vec(),
        auth: auth.map(|(a, p)| (a, p.as_bytes().to_vec())),
        privacy: privacy.map(|(a, p)| (a, p.as_bytes().to_vec())),
    };
    vec![
        u("none", None, None),
        u("md5", Some((AuthProtocol::Md5, "md5-passphrase")), None),
        u("sha", Some((AuthProtocol::Sha1, "sha-passphrase")), None),
        u("sha224", Some((AuthProtocol::Sha224, "sha224-passphrase")), None),
        u("sha384", Some((AuthProtocol::Sha384, "sha384-passphrase")), None),
        u("sha-des", Some((AuthProtocol::Sha1, "sha-des-auth")), Some((PrivProtocol::Des, "sha-des-priv"))),
        u("md5-aes192", Some((AuthProtocol::Md5, "md5-aes-auth")), Some((PrivProtocol::Aes192, "md5-aes-priv"))),
        u("sha256-aes", Some((AuthProtocol::Sha256, "sha256-auth-pass")), Some((PrivProtocol::Aes128, "sha256-priv-pass"))),
        u("sha512-aes256", Some((AuthProtocol::Sha512, "sha512-auth-pass")), Some((PrivProtocol::Aes256, "sha512-priv-pass"))),
    ]
}

fn creds_of(u: &User) -> Credentials {
    Credentials::Usm { user: u.name.clone(), auth: u.auth.clone(), privacy: u.privacy.clone() }
}

#[tokio::test]
async fn v3_reads_with_every_security_level_and_protocol() {
    let (addr, st) = agent::spawn(State::new(sample_mib(), "unused-community", users())).await;
    let allowed = oids(&ALLOWED);
    for u in users() {
        let got = run(addr, &creds_of(&u), &call(json!({ "op": "get", "oids": ["1.3.6.1.2.1.1.5.0"] }), &allowed), &allowed, &[])
            .await
            .unwrap_or_else(|e| panic!("{}: {e}", String::from_utf8_lossy(&u.name)));
        assert_eq!(got[0]["value"], "nas", "{}", String::from_utf8_lossy(&u.name));
        let walk =
            run(addr, &creds_of(&u), &call(json!({ "op": "walk", "oids": "1.3.6.1.2.1.2.2.1.2" }), &allowed), &allowed, &[]).await.unwrap();
        assert_eq!(walk.as_array().unwrap().len(), 2);
    }
    let seen = st.lock().unwrap().seen.clone();
    assert!(seen.iter().all(|(v, k)| *v == 3 && k.is_none_or(|k| matches!(k, ber::Kind::Get | ber::Kind::GetNext | ber::Kind::GetBulk))));
    let system = super::system(addr, &creds_of(&users()[8]), &[]).await.unwrap();
    assert_eq!(system["name"], "nas");
    assert_eq!(system["descr"], "TerraMaster TOS 6 (Linux 6.1)");
}

#[tokio::test]
async fn v3_says_what_is_wrong_in_plain_words() {
    let (addr, _) = agent::spawn(State::new(sample_mib(), "x-community", users())).await;
    let allowed = oids(&ALLOWED);
    let get = call(with(json!({ "op": "get", "oids": "1.3.6.1.2.1.1.5.0" }), quick()), &allowed);
    let mut wrong_auth = users()[7].clone();
    wrong_auth.auth = Some((AuthProtocol::Sha256, b"not-the-passphrase".to_vec()));
    let e = run(addr, &creds_of(&wrong_auth), &get, &allowed, &[]).await.unwrap_err();
    assert!(e.contains("refused the authentication"), "{e}");
    let mut wrong_protocol = users()[7].clone();
    wrong_protocol.auth = Some((AuthProtocol::Sha1, b"sha256-auth-pass".to_vec()));
    let e = run(addr, &creds_of(&wrong_protocol), &get, &allowed, &[]).await.unwrap_err();
    assert!(e.contains("refused the authentication"), "{e}");
    let mut unknown = users()[1].clone();
    unknown.name = b"mallory".to_vec();
    let e = run(addr, &creds_of(&unknown), &get, &allowed, &[]).await.unwrap_err();
    assert_eq!(e, "the device has no SNMPv3 user mallory");
    let mut lower = users()[7].clone();
    lower.privacy = None;
    let e = run(addr, &creds_of(&lower), &get, &allowed, &[]).await.unwrap_err();
    assert!(e.contains("security level"), "{e}");
}

#[tokio::test]
async fn v3_keeps_in_step_with_the_agents_clock_and_engine() {
    let (addr, st) = agent::spawn(State::new(sample_mib(), "x-community", users())).await;
    let allowed = oids(&ALLOWED);
    let u = creds_of(&users()[7]);
    let get = call(json!({ "op": "get", "oids": "1.3.6.1.2.1.1.5.0" }), &allowed);
    run(addr, &u, &get, &allowed, &[]).await.unwrap();
    // the agent's clock jumps: its authenticated report puts the client back in its window
    st.lock().unwrap().skew = 600;
    assert_eq!(run(addr, &u, &get, &allowed, &[]).await.unwrap()[0]["value"], "nas");
    // the agent restarts as another engine: the client discovers it again
    {
        let mut s = st.lock().unwrap();
        s.engine_id = vec![0x80, 0, 0, 0, 9, 9, 9, 9];
        s.boots = 6;
    }
    assert_eq!(run(addr, &u, &get, &allowed, &[]).await.unwrap()[0]["value"], "nas");
    // a device that is off: the tries run out
    st.lock().unwrap().silent = true;
    let e = run(addr, &u, &call(with(json!({ "op": "get", "oids": "1.3.6.1.2.1.1.5.0" }), quick()), &allowed), &allowed, &[])
        .await
        .unwrap_err();
    assert!(e.starts_with("no answer"), "{e}");
}

#[test]
fn a_connectors_call_is_checked_against_its_subtrees_and_limits() {
    let allowed = oids(&["1.3.6.1.2.1.1", "1.3.6.1.4.1.2021"]);
    let c = call(
        json!({ "op": "bulk", "oids": ["1.3.6.1.2.1.1"], "maxRepetitions": 500, "nonRepeaters": 9, "timeout": 50, "retries": 7 }),
        &allowed,
    );
    assert_eq!((c.max_repetitions, c.non_repeaters, c.tries.timeout, c.tries.retries), (50, 1, Duration::from_millis(1000), 2));
    let w = call(json!({ "op": "walk", "oids": "1.3.6.1.4.1.2021.4", "limit": 99999 }), &allowed);
    assert_eq!((w.limit, w.tries.timeout, w.tries.retries), (2000, Duration::from_secs(2), 1));
    for (args, why) in [
        (json!({ "op": "set", "oids": "1.3.6.1.2.1.1.5.0" }), "get, next, bulk or walk"),
        (json!({ "op": "get", "oids": "1.3.6.1.2.1.2.2.1.2.1" }), "isn't inside the widget's snmp.oids"),
        (json!({ "op": "get", "oids": "1.3.6.1.2.1.10" }), "isn't inside"),
        (json!({ "op": "get", "oids": "1.3.6.1.2.1" }), "isn't inside"),
        (json!({ "op": "get", "oids": "sysName.0" }), "isn't a dotted OID"),
        (json!({ "op": "get", "oids": [] }), "1–64 OIDs"),
        (json!({ "op": "get", "oids": vec!["1.3.6.1.2.1.1.5.0"; 65] }), "1–64 OIDs"),
        (json!({ "op": "walk", "oids": ["1.3.6.1.2.1.1", "1.3.6.1.4.1.2021"] }), "one subtree"),
        (json!({ "op": "get" }), "name the OIDs"),
    ] {
        let e = call_of(&args, &allowed).unwrap_err();
        assert!(e.contains(why), "{args}: {e}");
    }
}

#[test]
fn addresses_are_host_and_port() {
    assert_eq!(parse_address("192.168.1.20").unwrap(), ("192.168.1.20".into(), 161));
    assert_eq!(parse_address(" NAS.local:1161 ").unwrap(), ("nas.local".into(), 1161));
    assert_eq!(parse_address("snmp://switch:162/").unwrap(), ("switch".into(), 162));
    assert_eq!(parse_address("[fe80::1]:161").unwrap(), ("[fe80::1]".into(), 161));
    assert_eq!(parse_address("fd00::5").unwrap(), ("[fd00::5]".into(), 161));
    for bad in ["", "http://nas", "nas:0", "nas:70000", "nas/x", "user@nas", "[nas]:161", "a b", "nas:"] {
        assert!(parse_address(bad).is_err(), "{bad}");
    }
}

/// A real agent (net-snmp's snmpd): `SIDEGRID_SNMP_TEST_HOST=host[:port]`, and `SIDEGRID_SNMP_TEST_ENV` naming a file of `KEY=value`
/// lines: `COMMUNITY`, and `USERS` (space-separated `name:AUTH:authpass:PRIV:privpass`, `-` for none), `SYSNAME` and `IFDESCR`
/// (the agent's own answers, from snmpget/snmpwalk, comma-separated). tools/packages/snmpd-test.sh sets one up in a container.
#[tokio::test]
#[ignore]
async fn snmp_live() {
    let host = std::env::var("SIDEGRID_SNMP_TEST_HOST").expect("SIDEGRID_SNMP_TEST_HOST=host[:port]");
    let env = std::fs::read_to_string(std::env::var("SIDEGRID_SNMP_TEST_ENV").expect("SIDEGRID_SNMP_TEST_ENV=<file>")).unwrap();
    let get = |k: &str| env.lines().find_map(|l| l.strip_prefix(&format!("{k}="))).map(|v| v.trim().trim_matches('"').to_string());
    let (h, port) = parse_address(&host).unwrap();
    let addr = resolve(&h, port).await.unwrap();
    let allowed = oids(&["1.3.6.1.2.1.1", "1.3.6.1.2.1.2.2.1.2"]);
    let sys_name = get("SYSNAME").expect("SYSNAME");
    let if_descr: Vec<String> = get("IFDESCR").unwrap_or_default().split(',').filter(|s| !s.is_empty()).map(str::to_string).collect();
    let mut setups: Vec<(String, Credentials)> = Vec::new();
    if let Some(c) = get("COMMUNITY") {
        setups.push(("v2c".into(), Credentials::Community(c.into_bytes())));
    }
    for spec in get("USERS").unwrap_or_default().split_whitespace() {
        let p: Vec<&str> = spec.split(':').collect();
        let auth = AuthProtocol::of(p[1]).map(|a| (a, p[2].as_bytes().to_vec()));
        let privacy = PrivProtocol::of(p[3]).map(|a| (a, p[4].as_bytes().to_vec()));
        setups.push((spec.split(':').next().unwrap().to_string(), Credentials::Usm { user: p[0].as_bytes().to_vec(), auth, privacy }));
    }
    assert!(!setups.is_empty());
    for (name, creds) in &setups {
        let sys = run(addr, creds, &call(json!({ "op": "get", "oids": "1.3.6.1.2.1.1.5.0" }), &allowed), &allowed, &[])
            .await
            .unwrap_or_else(|e| panic!("{name}: {e}"));
        assert_eq!(sys[0]["value"], sys_name.as_str(), "{name}");
        let walk = run(addr, creds, &call(json!({ "op": "walk", "oids": "1.3.6.1.2.1.2.2.1.2" }), &allowed), &allowed, &[]).await.unwrap();
        let got: Vec<String> = walk.as_array().unwrap().iter().map(|v| v["value"].as_str().unwrap_or("").to_string()).collect();
        if !if_descr.is_empty() {
            assert_eq!(got, if_descr, "{name}");
        }
        let system = super::system(addr, creds, &[]).await.unwrap();
        let next = run(addr, creds, &call(json!({ "op": "next", "oids": "1.3.6.1.2.1.1" }), &allowed), &allowed, &[]).await.unwrap();
        println!("{name}: sysName {sys_name}, {} interfaces, system {system}, next {}", got.len(), next[0]["oid"]);
    }
}

/// Walks a real agent's subtrees and prints each value as a JSON line, for a plugin author to see what a device exposes:
/// `SIDEGRID_SNMP_TEST_HOST`, `SIDEGRID_SNMP_TEST_ENV` (its `COMMUNITY`) and `SIDEGRID_SNMP_DUMP` (comma-separated subtrees). Reads only, one
/// walk at a time.
#[tokio::test]
#[ignore]
async fn snmp_dump() {
    let host = std::env::var("SIDEGRID_SNMP_TEST_HOST").expect("SIDEGRID_SNMP_TEST_HOST=host[:port]");
    let env = std::fs::read_to_string(std::env::var("SIDEGRID_SNMP_TEST_ENV").expect("SIDEGRID_SNMP_TEST_ENV=<file>")).unwrap();
    let community = env.lines().find_map(|l| l.strip_prefix("COMMUNITY=")).expect("COMMUNITY").trim().to_string();
    let (h, port) = parse_address(&host).unwrap();
    let addr = resolve(&h, port).await.unwrap();
    let creds = Credentials::Community(community.clone().into_bytes());
    for root in std::env::var("SIDEGRID_SNMP_DUMP").expect("SIDEGRID_SNMP_DUMP=<subtrees>").split(',') {
        // `next:<oid>` asks what follows an OID anywhere (to find what lies past a subtree)
        let (op, root) = root.strip_prefix("next:").map_or(("walk", root), |r| ("next", r));
        let allowed = if op == "next" { oids(&["1.3.6.1.4.1", "1.3.6.1.2.1", "1.3.6.1.6.3"]) } else { oids(&[root]) };
        let args = json!({ "op": op, "oids": root, "limit": 2000 });
        match run(addr, &creds, &call(args, &allowed), &allowed, &[community.clone().into_bytes()]).await {
            Ok(list) => list.as_array().unwrap().iter().for_each(|v| println!("{v}")),
            Err(e) => println!("{}", json!({ "walk": root, "error": e })),
        }
        tokio::time::sleep(Duration::from_millis(300)).await;
    }
}
