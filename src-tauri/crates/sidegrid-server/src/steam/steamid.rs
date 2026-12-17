// Which Steam account: a SteamID64 checked, what the user pasted read as one (a profile address, the 17 digits or a custom URL
// name, which only the Web API resolves), and the accounts the Steam client on this PC knows.
//
// Detection reads two things and writes nothing: `SteamPath` under HKCU\Software\Valve\Steam, then that folder's
// `config/loginusers.vdf` (the accounts that signed in here: id, persona name, `MostRecent` on some installs and not on
// others, a `timestamp`), and HKCU\Software\Valve\Steam\ActiveProcess\ActiveUser (the 32-bit account id while the client runs
// signed in, 0 otherwise). The account suggested first is the active one, else the one marked `MostRecent`, else the newest
// `timestamp`. Without Steam (another OS, no client, an unreadable file) the list is empty and nothing complains.

use std::io::Read;
use std::path::Path;

/// SteamID64 of an individual account in the public universe: this base plus the 32-bit account id.
pub const INDIVIDUAL_BASE: u64 = 76_561_197_960_265_728;
/// The largest loginusers.vdf read.
const VDF_MAX_BYTES: u64 = 1024 * 1024;
/// A persona name is cut to this many characters.
const NAME_MAX: usize = 64;

/// Whether `id` is a SteamID64 of an individual account: 17 digits, from the base plus 1 to the base plus 2^32 - 1.
pub fn is_steam_id64(id: &str) -> bool {
    id.len() == 17
        && id.bytes().all(|b| b.is_ascii_digit())
        && id.parse::<u64>().is_ok_and(|n| n > INDIVIDUAL_BASE && n - INDIVIDUAL_BASE <= u64::from(u32::MAX))
}

/// The SteamID64 of a 32-bit account id (the registry's `ActiveUser`); None for 0, nobody signed in.
pub fn of_account_id(account: u32) -> Option<String> {
    (account != 0).then(|| (INDIVIDUAL_BASE + u64::from(account)).to_string())
}

/// Whether `key` looks like a Steam Web API key: 32 hexadecimal characters.
pub fn is_api_key(key: &str) -> bool {
    key.len() == 32 && key.bytes().all(|b| b.is_ascii_hexdigit())
}

/// What the user pasted, read: an account, or a custom URL name to resolve.
#[derive(Debug, PartialEq)]
pub enum Input {
    Id(String),
    Vanity(String),
}

/// Whether `name` can be a custom profile URL name: 2 to 32 letters, digits, `_` or `-`.
fn is_vanity(name: &str) -> bool {
    (2..=32).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// A pasted account: `https://steamcommunity.com/profiles/<id>`, `https://steamcommunity.com/id/<name>` (with or without the
/// scheme, `www.` or a trailing slash), a SteamID64, or a bare custom URL name. None for anything else.
pub fn parse_input(raw: &str) -> Option<Input> {
    let raw = raw.trim();
    if is_steam_id64(raw) {
        return Some(Input::Id(raw.to_string()));
    }
    let lower = raw.to_ascii_lowercase();
    let rest = ["https://", "http://"].iter().find_map(|s| lower.strip_prefix(s)).unwrap_or(&lower);
    let rest = rest.strip_prefix("www.").unwrap_or(rest);
    if let Some(path) = rest.strip_prefix("steamcommunity.com/") {
        // the original letters: a custom URL name keeps its case
        let path = &raw[raw.len() - path.len()..];
        let mut parts = path.split(['/', '?', '#']).filter(|p| !p.is_empty());
        return match (parts.next(), parts.next()) {
            (Some("profiles"), Some(id)) if is_steam_id64(id) => Some(Input::Id(id.to_string())),
            (Some("id"), Some(name)) if is_vanity(name) => Some(Input::Vanity(name.to_string())),
            _ => None,
        };
    }
    (is_vanity(raw) && !raw.bytes().all(|b| b.is_ascii_digit())).then(|| Input::Vanity(raw.to_string()))
}

/// One account loginusers.vdf lists.
#[derive(Debug, Clone, PartialEq)]
pub struct Account {
    pub steam_id: String,
    pub persona_name: String,
    pub most_recent: bool,
    /// Unix seconds; 0 when the file has none.
    pub timestamp: i64,
    /// The account the running client is signed in to.
    pub active: bool,
}

/// A parsed VDF node: text, or keys and their nodes in file order.
enum Node {
    Text(String),
    Keys(Vec<(String, Node)>),
}

/// The tokens of a VDF text: quoted strings (with `\"`, `\\`, `\n`, `\t`), bare words, braces; `//` comments skipped.
fn tokens(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '{' | '}' => out.push(c.to_string()),
            '"' => {
                let mut s = String::new();
                while let Some(c) = chars.next() {
                    match c {
                        '"' => break,
                        '\\' => match chars.next() {
                            Some('n') => s.push('\n'),
                            Some('t') => s.push('\t'),
                            Some(other) => s.push(other),
                            None => break,
                        },
                        other => s.push(other),
                    }
                }
                out.push(format!("\"{s}"));
            }
            '/' if chars.peek() == Some(&'/') => {
                for c in chars.by_ref() {
                    if c == '\n' {
                        break;
                    }
                }
            }
            c if c.is_whitespace() => {}
            c => {
                let mut s = String::from(c);
                while let Some(&next) = chars.peek() {
                    if next.is_whitespace() || next == '{' || next == '}' || next == '"' {
                        break;
                    }
                    s.push(next);
                    chars.next();
                }
                out.push(format!("\"{s}"));
            }
        }
    }
    out
}

/// The keys of one block, from `at` until its closing brace (or the end).
fn block(tokens: &[String], at: &mut usize, depth: usize) -> Vec<(String, Node)> {
    let mut keys = Vec::new();
    while *at < tokens.len() {
        let token = &tokens[*at];
        *at += 1;
        if token == "}" {
            break;
        }
        let Some(key) = token.strip_prefix('"') else { continue };
        match tokens.get(*at).map(String::as_str) {
            Some("{") if depth < 8 => {
                *at += 1;
                keys.push((key.to_string(), Node::Keys(block(tokens, at, depth + 1))));
            }
            Some(value) if value.starts_with('"') => {
                *at += 1;
                keys.push((key.to_string(), Node::Text(value[1..].to_string())));
            }
            _ => {}
        }
    }
    keys
}

/// The accounts in a loginusers.vdf text, in file order; entries whose key is not a SteamID64 are skipped. Key names are
/// matched without regard to case (`Timestamp` and `timestamp` both occur).
pub fn parse_login_users(text: &str) -> Vec<Account> {
    let tokens = tokens(text);
    let mut at = 0;
    let root = block(&tokens, &mut at, 0);
    let users = root.iter().find_map(|(k, n)| match n {
        Node::Keys(keys) if k.eq_ignore_ascii_case("users") => Some(keys),
        _ => None,
    });
    users
        .into_iter()
        .flatten()
        .filter_map(|(id, node)| {
            let Node::Keys(fields) = node else { return None };
            if !is_steam_id64(id) {
                return None;
            }
            let field = |name: &str| {
                fields.iter().find_map(|(k, n)| match n {
                    Node::Text(t) if k.eq_ignore_ascii_case(name) => Some(t.as_str()),
                    _ => None,
                })
            };
            let name: String = field("PersonaName").unwrap_or("").chars().filter(|c| !c.is_control()).take(NAME_MAX).collect();
            Some(Account {
                steam_id: id.clone(),
                persona_name: name.trim().to_string(),
                most_recent: field("MostRecent") == Some("1"),
                timestamp: field("timestamp").and_then(|t| t.trim().parse().ok()).unwrap_or(0),
                active: false,
            })
        })
        .collect()
}

/// The accounts in the order to offer them: the active one first (added when the file doesn't list it), then the one marked
/// `MostRecent`, then by newest `timestamp`.
pub fn ordered(mut accounts: Vec<Account>, active: Option<&str>) -> Vec<Account> {
    if let Some(id) = active.filter(|id| is_steam_id64(id)) {
        match accounts.iter_mut().find(|a| a.steam_id == id) {
            Some(a) => a.active = true,
            None => accounts.push(Account {
                steam_id: id.to_string(),
                persona_name: String::new(),
                most_recent: false,
                timestamp: 0,
                active: true,
            }),
        }
    }
    accounts.sort_by(|a, b| b.active.cmp(&a.active).then(b.most_recent.cmp(&a.most_recent)).then(b.timestamp.cmp(&a.timestamp)));
    accounts
}

/// The accounts of a Steam folder (`steam_path`) and the active account id, read from the disk: none when the file is missing,
/// too large or unreadable.
pub fn accounts_in(steam_path: &Path, active_account: Option<u32>) -> Vec<Account> {
    let file = steam_path.join("config").join("loginusers.vdf");
    // read through the cap: the file may grow between a length check and the read
    let mut bytes = Vec::new();
    let read = std::fs::File::open(&file).and_then(|f| f.take(VDF_MAX_BYTES + 1).read_to_end(&mut bytes));
    let text =
        if read.is_ok() && bytes.len() as u64 <= VDF_MAX_BYTES { String::from_utf8_lossy(&bytes).into_owned() } else { String::new() };
    let active = active_account.and_then(of_account_id);
    ordered(parse_login_users(&text), active.as_deref())
}

/// What detection found: whether a Steam client is installed, and its accounts in the order to offer them.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Detected {
    pub installed: bool,
    pub accounts: Vec<Account>,
}

/// The Steam client on this PC, from the registry and loginusers.vdf.
#[cfg(windows)]
pub fn detect() -> Detected {
    let Some(path) = registry::steam_path() else { return Detected::default() };
    Detected { installed: true, accounts: accounts_in(&path, registry::active_user()) }
}

#[cfg(not(windows))]
pub fn detect() -> Detected {
    Detected::default()
}

#[cfg(windows)]
mod registry {
    use std::path::PathBuf;

    use windows::core::HSTRING;
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD, RRF_RT_REG_SZ};

    /// HKCU\Software\Valve\Steam\SteamPath: the client's folder (written with forward slashes).
    pub fn steam_path() -> Option<PathBuf> {
        let mut buf = [0u16; 1024];
        let mut size = std::mem::size_of_val(&buf) as u32;
        // SAFETY: a REG_SZ value is written into `buf`, whose size `size` gives.
        let status = unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                &HSTRING::from(r"Software\Valve\Steam"),
                &HSTRING::from("SteamPath"),
                RRF_RT_REG_SZ,
                None,
                Some(buf.as_mut_ptr().cast()),
                Some(&mut size),
            )
        };
        if status.is_err() {
            return None;
        }
        let len = (size as usize / 2).min(buf.len());
        let text = String::from_utf16_lossy(&buf[..len]);
        let text = text.trim_end_matches('\0').trim();
        (!text.is_empty()).then(|| PathBuf::from(text))
    }

    /// HKCU\Software\Valve\Steam\ActiveProcess\ActiveUser: the signed-in account id while the client runs.
    pub fn active_user() -> Option<u32> {
        let mut value = 0u32;
        let mut size = std::mem::size_of::<u32>() as u32;
        // SAFETY: a REG_DWORD is written into `value`, whose size `size` gives.
        let status = unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                &HSTRING::from(r"Software\Valve\Steam\ActiveProcess"),
                &HSTRING::from("ActiveUser"),
                RRF_RT_REG_DWORD,
                None,
                Some((&mut value as *mut u32).cast()),
                Some(&mut size),
            )
        };
        status.is_ok().then_some(value)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// loginusers.vdf as this PC's client writes it: two accounts, no `MostRecent`, a lowercase `timestamp`, tabs.
    const NO_MOST_RECENT: &str = "\"users\"\n{\n\t\"76561197960287930\"\n\t{\n\t\t\"AccountName\"\t\t\"first\"\n\t\t\"PersonaName\"\t\t\"Older \\\"One\\\"\"\n\t\t\"RememberPassword\"\t\t\"1\"\n\t\t\"WantsOfflineMode\"\t\t\"0\"\n\t\t\"SkipOfflineModeWarning\"\t\t\"0\"\n\t\t\"AutoLogin\"\t\t\"0\"\n\t\t\"timestamp\"\t\t\"1700000000\"\n\t}\n\t\"76561198000000001\"\n\t{\n\t\t\"AccountName\"\t\t\"second\"\n\t\t\"PersonaName\"\t\t\"Newer\"\n\t\t\"timestamp\"\t\t\"1764000000\"\n\t}\n}\n";
    /// The older format: `MostRecent` marks the account, `Timestamp` capitalised, a comment, a key that is not an account.
    const MOST_RECENT: &str = "// written by Steam\n\"users\" {\n \"76561197960287930\" { \"PersonaName\" \"Marked\" \"MostRecent\" \"1\" \"Timestamp\" \"1\" }\n \"76561198000000001\" { \"PersonaName\" \"Newest\" \"MostRecent\" \"0\" \"Timestamp\" \"9\" }\n \"garbage\" { \"PersonaName\" \"x\" }\n}";

    #[test]
    fn a_steam_id64_is_17_digits_in_the_individual_range() {
        assert!(is_steam_id64("76561197960287930"));
        assert!(is_steam_id64("76561202255233023"), "the last account id");
        for bad in
            ["76561197960265728", "76561202255233024", "7656119796028793", "765611979602879300", "7656119796028793a", " 76561197960287930"]
        {
            assert!(!is_steam_id64(bad), "{bad}");
        }
        assert_eq!(of_account_id(22202).as_deref(), Some("76561197960287930"));
        assert_eq!(of_account_id(0), None, "0 is nobody signed in");
        assert!(is_api_key("0123456789abcdef0123456789ABCDEF") && !is_api_key("0123456789abcdef0123456789ABCDEG"));
    }

    #[test]
    fn reads_a_pasted_profile_address_id_or_custom_name() {
        let id = |s: &str| Some(Input::Id(s.to_string()));
        let vanity = |s: &str| Some(Input::Vanity(s.to_string()));
        assert_eq!(parse_input(" 76561197960287930 "), id("76561197960287930"));
        assert_eq!(parse_input("https://steamcommunity.com/profiles/76561197960287930/"), id("76561197960287930"));
        assert_eq!(parse_input("steamcommunity.com/profiles/76561197960287930?tab=all"), id("76561197960287930"));
        assert_eq!(parse_input("https://www.steamcommunity.com/id/GabeLoganNewell/"), vanity("GabeLoganNewell"));
        assert_eq!(parse_input("gabelogannewell"), vanity("gabelogannewell"));
        for bad in [
            "https://steamcommunity.com/profiles/123",
            "https://evil.example/id/gabe",
            "https://steamcommunity.com/groups/x",
            "a",
            "two words",
            "12345",
            "",
        ] {
            assert_eq!(parse_input(bad), None, "{bad}");
        }
    }

    #[test]
    fn finds_the_accounts_without_most_recent_and_offers_the_newest_first() {
        let accounts = parse_login_users(NO_MOST_RECENT);
        assert_eq!(accounts.len(), 2);
        assert_eq!(accounts[0].persona_name, "Older \"One\"");
        assert_eq!((accounts[0].timestamp, accounts[0].most_recent), (1_700_000_000, false));
        let order: Vec<_> = ordered(accounts.clone(), None).into_iter().map(|a| a.persona_name).collect();
        assert_eq!(order, ["Newer", "Older \"One\""]);
        // The running client's account goes first, whatever the timestamps say.
        let active = ordered(accounts.clone(), of_account_id(22202).as_deref());
        assert_eq!((active[0].steam_id.as_str(), active[0].active), ("76561197960287930", true));
        // An active account the file doesn't list is still offered.
        let unlisted = ordered(accounts, Some("76561198000000002"));
        assert_eq!((unlisted.len(), unlisted[0].persona_name.as_str()), (3, ""));
    }

    #[test]
    fn most_recent_wins_over_the_timestamp_when_the_file_has_it() {
        let order: Vec<_> = ordered(parse_login_users(MOST_RECENT), None).into_iter().map(|a| a.persona_name).collect();
        assert_eq!(order, ["Marked", "Newest"], "the non-account key is skipped");
        assert!(parse_login_users("").is_empty() && parse_login_users("\"users\" { \"x").is_empty());
    }

    #[test]
    fn a_missing_steam_folder_has_no_accounts() {
        let dir = tempfile::tempdir().unwrap();
        assert!(accounts_in(dir.path(), None).is_empty());
        std::fs::create_dir_all(dir.path().join("config")).unwrap();
        std::fs::write(dir.path().join("config").join("loginusers.vdf"), NO_MOST_RECENT).unwrap();
        assert_eq!(accounts_in(dir.path(), Some(0)).len(), 2, "ActiveUser 0: nobody signed in, no extra account");
        // past the cap the file is not read at all
        let big = format!("{NO_MOST_RECENT}{}", " ".repeat(VDF_MAX_BYTES as usize));
        std::fs::write(dir.path().join("config").join("loginusers.vdf"), big).unwrap();
        assert!(accounts_in(dir.path(), None).is_empty());
    }
}
