// The Steam connection: the `steam` section of integrations.json, beside `obs`, `calendar` and `streaming`. Two fields: the
// account (a SteamID64, not a secret: it is in every profile URL) and the user's Web API key, which is. The key is sealed with
// the vault (DPAPI on Windows, vault.rs) before it reaches the file, opened only by the poller to add it to a request, and never
// sent back: the studio sees `hasKey`. Absent from the file (and from every output) until something is set.

use serde_json::{json, Value};

use crate::integrations::text;
use crate::vault;

use super::steamid;

#[derive(Clone, Default, PartialEq)]
pub struct SteamSettings {
    /// The account the readings are for; "" until one is chosen.
    pub steam_id: String,
    /// The Web API key as the vault sealed it (base64); "" when none is saved.
    pub key_sealed: String,
}

// Never prints the sealed key: a log line or a panic message must not carry it.
impl std::fmt::Debug for SteamSettings {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SteamSettings").field("steam_id", &self.steam_id).field("has_key", &!self.key_sealed.is_empty()).finish()
    }
}

impl SteamSettings {
    fn is_empty(&self) -> bool {
        self.steam_id.is_empty() && self.key_sealed.is_empty()
    }

    /// The key, opened; None when none is saved or it was sealed by another Windows account or computer.
    pub fn key(&self) -> Option<String> {
        if self.key_sealed.is_empty() {
            return None;
        }
        vault::open(&self.key_sealed).and_then(|bytes| String::from_utf8(bytes).ok()).filter(|k| steamid::is_api_key(k))
    }
}

/// Tolerant read of the stored section: an account that is not a SteamID64 is dropped.
pub fn normalize(raw: Option<&Value>) -> SteamSettings {
    let Some(raw) = raw.and_then(Value::as_object) else {
        return SteamSettings::default();
    };
    let steam_id = text(raw.get("steamId"), 20);
    SteamSettings {
        steam_id: if steamid::is_steam_id64(&steam_id) { steam_id } else { String::new() },
        key_sealed: raw.get("key").and_then(Value::as_str).unwrap_or("").to_string(),
    }
}

/// The section as the studio sees it: the account and whether a key is saved, never the key. `None` while nothing is set.
pub fn to_json(s: &SteamSettings) -> Option<Value> {
    (!s.is_empty()).then(|| json!({ "steamId": s.steam_id, "hasKey": !s.key_sealed.is_empty() }))
}

/// The section as stored: the key sealed.
pub fn to_stored_json(s: &SteamSettings) -> Option<Value> {
    (!s.is_empty()).then(|| json!({ "steamId": s.steam_id, "key": s.key_sealed }))
}

/// The section with a studio patch applied, or the error to answer with:
/// - `steamId`: a SteamID64 (17 digits); "" forgets the account. Absent keeps it.
/// - `key`: a Web API key (32 hexadecimal characters), sealed before it is kept; "" removes it. Absent keeps it.
pub fn apply(s: &SteamSettings, patch: &Value) -> Result<SteamSettings, String> {
    let Some(patch) = patch.as_object() else {
        return Err("steam: expected an object".into());
    };
    let mut next = s.clone();
    match patch.get("steamId") {
        None => {}
        Some(Value::String(id)) if id.trim().is_empty() => next.steam_id = String::new(),
        Some(Value::String(id)) if steamid::is_steam_id64(id.trim()) => next.steam_id = id.trim().to_string(),
        Some(_) => return Err("steam.steamId: a SteamID64, the 17 digits of a profile's address".into()),
    }
    match patch.get("key") {
        None => {}
        Some(Value::String(key)) if key.trim().is_empty() => next.key_sealed = String::new(),
        Some(Value::String(key)) if steamid::is_api_key(key.trim()) => {
            let key = key.trim().to_ascii_uppercase();
            next.key_sealed = vault::seal(key.as_bytes()).map_err(|e| format!("steam.key: the key could not be sealed ({e})"))?;
        }
        Some(_) => return Err("steam.key: a Steam Web API key is 32 letters and digits (0-9, A-F)".into()),
    }
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY: &str = "0123456789ABCDEF0123456789ABCDEF";
    const ID: &str = "76561197960287930";

    #[test]
    fn the_key_is_sealed_kept_and_never_shown() {
        let s = apply(&SteamSettings::default(), &json!({ "steamId": ID, "key": KEY.to_lowercase() })).unwrap();
        assert_eq!(s.key().as_deref(), Some(KEY), "opened as given, in capitals");
        let public = to_json(&s).unwrap().to_string();
        assert_eq!(public, json!({ "steamId": ID, "hasKey": true }).to_string());
        assert!(!format!("{s:?}").contains(&s.key_sealed) && !format!("{s:?}").contains(KEY));
        // A patch without a key keeps it; an empty one removes it.
        let kept = apply(&s, &json!({ "steamId": "76561197960287931" })).unwrap();
        assert_eq!(kept.key().as_deref(), Some(KEY));
        let removed = apply(&kept, &json!({ "key": "" })).unwrap();
        assert_eq!((removed.key(), removed.steam_id.as_str()), (None, "76561197960287931"));
        assert_eq!(normalize(to_stored_json(&s).as_ref()), s, "a save and a load give the same section");
    }

    #[test]
    fn refuses_what_is_not_an_account_or_a_key() {
        let e = SteamSettings::default();
        assert!(apply(&e, &json!({ "steamId": "12345" })).unwrap_err().starts_with("steam.steamId"));
        assert!(apply(&e, &json!({ "steamId": 76561197960287930u64 })).is_err());
        assert!(apply(&e, &json!({ "key": "not-a-key" })).unwrap_err().starts_with("steam.key"));
        assert!(apply(&e, &json!([])).is_err());
        assert_eq!(to_json(&e), None, "nothing set: no section");
        assert_eq!(normalize(Some(&json!({ "steamId": "nope", "key": "" }))), e);
    }
}
