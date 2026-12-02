// "Sign in through Steam": OpenID 2.0, which tells us the account and nothing else (no key, no token). The server builds the
// redirect with `return_to` on its own loopback address and a one-time state, Steam sends the browser back to
// /api/steam/callback with a signed assertion, and the assertion is trusted only after Steam itself confirms it
// (`openid.mode=check_authentication`, answered `is_valid:true`). Anyone can forge the query a browser arrives with; only that
// answer, for a state we issued and have not seen used, makes its `claimed_id` the account.

use super::steamid;

const NS: &str = "http://specs.openid.net/auth/2.0";
const IDENTIFIER_SELECT: &str = "http://specs.openid.net/auth/2.0/identifier_select";
/// The claimed id Steam asserts: this, then the SteamID64.
pub const CLAIMED_ID_PREFIX: &str = "https://steamcommunity.com/openid/id/";
/// How long a sign-in may take.
pub const PENDING_MS: i64 = 10 * 60 * 1000;

/// A sign-in under way: the state the callback must carry, where Steam sends the browser back to, and until when.
#[derive(Debug, Clone)]
pub struct Pending {
    pub state: String,
    pub return_to: String,
    pub expires_at: i64,
}

/// The address the browser opens: Steam's OpenID endpoint asked for any account (`identifier_select`), back to `return_to`.
pub fn auth_url(endpoint: &url::Url, return_to: &str, realm: &str) -> url::Url {
    let mut url = endpoint.clone();
    url.query_pairs_mut()
        .append_pair("openid.ns", NS)
        .append_pair("openid.mode", "checkid_setup")
        .append_pair("openid.return_to", return_to)
        .append_pair("openid.realm", realm)
        .append_pair("openid.identity", IDENTIFIER_SELECT)
        .append_pair("openid.claimed_id", IDENTIFIER_SELECT);
    url
}

/// The SteamID64 a claimed id names (`https://steamcommunity.com/openid/id/<17 digits>`, nothing after), or None.
pub fn steam_id_of(claimed_id: &str) -> Option<String> {
    let id = claimed_id.strip_prefix(CLAIMED_ID_PREFIX)?;
    steamid::is_steam_id64(id).then(|| id.to_string())
}

/// Why an assertion is refused before Steam is asked.
#[derive(Debug, PartialEq)]
pub enum Refused {
    /// Not the answer to a sign-in we asked for (wrong mode, another return address, another endpoint, no account).
    NotOurs,
    /// The user cancelled on Steam's page.
    Cancelled,
}

/// The fields Steam's signature must cover (`openid.signed`): an unsigned one could be swapped after Steam signed the rest.
const MUST_SIGN: [&str; 6] = ["op_endpoint", "claimed_id", "identity", "return_to", "response_nonce", "assoc_handle"];

/// The account of an assertion's `openid.*` parameters, once they are checked to answer the sign-in `pending` asked for:
/// mode `id_res`, our `return_to`, Steam's endpoint, a claimed id that is a Steam account and the same as the identity, each
/// `openid.*` key once, and `MUST_SIGN` all signed. The caller must still have Steam confirm it (`verification_form`,
/// `is_valid`).
pub fn assertion_account(params: &[(String, String)], pending: &Pending, endpoint: &str) -> Result<String, Refused> {
    let mut keys: Vec<&str> = params.iter().map(|(k, _)| k.as_str()).filter(|k| k.starts_with("openid.")).collect();
    keys.sort_unstable();
    if keys.windows(2).any(|w| w[0] == w[1]) {
        return Err(Refused::NotOurs);
    }
    let get = |name: &str| params.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str());
    match get("openid.mode") {
        Some("id_res") => {}
        Some("cancel") => return Err(Refused::Cancelled),
        _ => return Err(Refused::NotOurs),
    }
    if get("openid.ns") != Some(NS)
        || get("openid.return_to") != Some(pending.return_to.as_str())
        || get("openid.op_endpoint") != Some(endpoint)
    {
        return Err(Refused::NotOurs);
    }
    let signed: Vec<&str> = get("openid.signed").unwrap_or("").split(',').collect();
    if !MUST_SIGN.iter().all(|field| signed.contains(field)) {
        return Err(Refused::NotOurs);
    }
    let claimed = get("openid.claimed_id").ok_or(Refused::NotOurs)?;
    if get("openid.identity") != Some(claimed) {
        return Err(Refused::NotOurs);
    }
    steam_id_of(claimed).ok_or(Refused::NotOurs)
}

/// The form that asks Steam whether it made this assertion: every `openid.*` parameter as received, the mode changed to
/// `check_authentication`.
pub fn verification_form(params: &[(String, String)]) -> Vec<(String, String)> {
    params
        .iter()
        .filter(|(k, _)| k.starts_with("openid."))
        .map(|(k, v)| if k == "openid.mode" { (k.clone(), "check_authentication".to_string()) } else { (k.clone(), v.clone()) })
        .collect()
}

/// Whether Steam's key-value answer to `check_authentication` says the assertion is its own (`is_valid:true`).
pub fn is_valid(answer: &str) -> bool {
    answer.lines().any(|line| line.trim_end_matches('\r') == "is_valid:true")
}

#[cfg(test)]
mod tests {
    use super::*;

    const ENDPOINT: &str = "https://steamcommunity.com/openid/login";

    fn pending() -> Pending {
        Pending { state: "s1".into(), return_to: "http://127.0.0.1:3922/api/steam/callback?state=s1".into(), expires_at: i64::MAX }
    }

    fn assertion(claimed: &str) -> Vec<(String, String)> {
        [
            ("openid.ns", NS),
            ("openid.mode", "id_res"),
            ("openid.op_endpoint", ENDPOINT),
            ("openid.claimed_id", claimed),
            ("openid.identity", claimed),
            ("openid.return_to", "http://127.0.0.1:3922/api/steam/callback?state=s1"),
            ("openid.response_nonce", "2026-12-02T10:00:00Zabc"),
            ("openid.assoc_handle", "1234567890"),
            ("openid.signed", "signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle"),
            ("openid.sig", "c2lnbmF0dXJl"),
            ("state", "s1"),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect()
    }

    #[test]
    fn the_redirect_asks_for_any_account_back_to_our_loopback_address() {
        let url = auth_url(&ENDPOINT.parse().unwrap(), "http://127.0.0.1:3922/api/steam/callback?state=s1", "http://127.0.0.1:3922/");
        let q: Vec<(String, String)> = url.query_pairs().into_owned().collect();
        assert!(q.contains(&("openid.mode".into(), "checkid_setup".into())));
        assert!(q.contains(&("openid.return_to".into(), "http://127.0.0.1:3922/api/steam/callback?state=s1".into())));
        assert!(q.contains(&("openid.claimed_id".into(), IDENTIFIER_SELECT.into())));
        assert_eq!(url.host_str(), Some("steamcommunity.com"));
    }

    #[test]
    fn reads_the_account_from_a_claimed_id_and_nothing_else() {
        assert_eq!(steam_id_of("https://steamcommunity.com/openid/id/76561197960287930").as_deref(), Some("76561197960287930"));
        for bad in [
            "https://steamcommunity.com/openid/id/76561197960287930/",
            "http://steamcommunity.com/openid/id/76561197960287930",
            "https://steamcommunity.com.evil.example/openid/id/76561197960287930",
            "https://steamcommunity.com/openid/id/123",
            "https://steamcommunity.com/openid/id/76561197960287930?x",
        ] {
            assert_eq!(steam_id_of(bad), None, "{bad}");
        }
    }

    #[test]
    fn an_assertion_for_another_sign_in_is_refused_before_steam_is_asked() {
        let claimed = "https://steamcommunity.com/openid/id/76561197960287930";
        assert_eq!(assertion_account(&assertion(claimed), &pending(), ENDPOINT).as_deref(), Ok("76561197960287930"));
        let with = |key: &str, value: &str| {
            let mut a = assertion(claimed);
            a.iter_mut().filter(|(k, _)| k == key).for_each(|(_, v)| *v = value.to_string());
            assertion_account(&a, &pending(), ENDPOINT)
        };
        assert_eq!(with("openid.return_to", "http://evil.example/api/steam/callback?state=s1"), Err(Refused::NotOurs));
        assert_eq!(with("openid.op_endpoint", "https://evil.example/openid/login"), Err(Refused::NotOurs));
        assert_eq!(with("openid.identity", "https://steamcommunity.com/openid/id/76561197960287931"), Err(Refused::NotOurs));
        assert_eq!(with("openid.mode", "cancel"), Err(Refused::Cancelled));
        assert_eq!(with("openid.mode", "check_authentication"), Err(Refused::NotOurs));
        assert_eq!(assertion_account(&assertion("https://evil.example/id/1"), &pending(), ENDPOINT), Err(Refused::NotOurs));
    }

    #[test]
    fn an_assertion_with_a_key_twice_or_a_field_left_unsigned_is_refused() {
        let claimed = "https://steamcommunity.com/openid/id/76561197960287930";
        // a second claimed id after the one Steam signed
        let mut twice = assertion(claimed);
        twice.push(("openid.claimed_id".into(), "https://steamcommunity.com/openid/id/76561197960287931".into()));
        assert_eq!(assertion_account(&twice, &pending(), ENDPOINT), Err(Refused::NotOurs));
        // our own `state` twice is not an `openid.*` key
        let mut state = assertion(claimed);
        state.push(("state".into(), "s1".into()));
        assert_eq!(assertion_account(&state, &pending(), ENDPOINT).as_deref(), Ok("76561197960287930"));
        let all = "signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle";
        for field in MUST_SIGN {
            let mut a = assertion(claimed);
            let without: Vec<&str> = all.split(',').filter(|f| *f != field).collect();
            a.iter_mut().filter(|(k, _)| k == "openid.signed").for_each(|(_, v)| *v = without.join(","));
            assert_eq!(assertion_account(&a, &pending(), ENDPOINT), Err(Refused::NotOurs), "{field} unsigned");
        }
        let mut none = assertion(claimed);
        none.retain(|(k, _)| k != "openid.signed");
        assert_eq!(assertion_account(&none, &pending(), ENDPOINT), Err(Refused::NotOurs));
    }

    #[test]
    fn steam_is_asked_with_the_assertion_as_received_and_only_is_valid_true_counts() {
        let form = verification_form(&assertion("https://steamcommunity.com/openid/id/76561197960287930"));
        assert!(form.contains(&("openid.mode".into(), "check_authentication".into())));
        assert!(form.contains(&("openid.sig".into(), "c2lnbmF0dXJl".into())));
        assert!(!form.iter().any(|(k, _)| k == "state"), "our own state is not Steam's");
        assert!(is_valid("ns:http://specs.openid.net/auth/2.0\nis_valid:true\n"));
        assert!(is_valid("ns:http://specs.openid.net/auth/2.0\r\nis_valid:true\r\n"));
        for no in ["ns:http://specs.openid.net/auth/2.0\nis_valid:false\n", "is_valid:true-ish", "", "<html>is_valid:true</html>"] {
            assert!(!is_valid(no), "{no}");
        }
    }
}
