// SNMP object identifiers as a widget's `snmp.oids` names them (docs/package-format.md, SNMP): dotted subtrees, matched by whole
// arcs. The manifest check and the server's SNMP client both use these, so what the install sheet lists is what the client allows.

/// The fewest arcs a subtree may have: `1.3.6.1.2.1` (mib-2) is the broadest a package may ask for.
pub const MIN_ARCS: usize = 6;
/// The most arcs an OID may have (RFC 2578 allows 128).
pub const MAX_ARCS: usize = 128;
/// The most subtrees a manifest may list.
pub const MAX_SUBTREES: usize = 32;

/// A dotted OID such as `1.3.6.1.2.1.1.5.0`: 2–128 arcs of decimal digits (no sign, no leading zero, each below 2^32), the first
/// 0, 1 or 2, and the second below 40 when the first is 0 or 1. A leading `.` is allowed, as net-snmp prints it.
pub fn parse(text: &str) -> Option<Vec<u32>> {
    let text = text.strip_prefix('.').unwrap_or(text);
    if text.is_empty() || text.len() > MAX_ARCS * 11 {
        return None;
    }
    let mut arcs = Vec::new();
    for part in text.split('.') {
        if part.is_empty() || part.len() > 10 || !part.bytes().all(|b| b.is_ascii_digit()) || (part.len() > 1 && part.starts_with('0')) {
            return None;
        }
        arcs.push(part.parse::<u32>().ok()?);
    }
    let ok = (2..=MAX_ARCS).contains(&arcs.len()) && arcs[0] <= 2 && (arcs[0] == 2 || arcs[1] < 40);
    ok.then_some(arcs)
}

/// An OID's dotted text.
pub fn text(arcs: &[u32]) -> String {
    arcs.iter().map(u32::to_string).collect::<Vec<_>>().join(".")
}

/// Whether `oid` is `subtree` or below it, by whole arcs: `1.3.6.1.2.1.10` is not under `1.3.6.1.2.1.1`.
pub fn within(oid: &[u32], subtree: &[u32]) -> bool {
    oid.len() >= subtree.len() && oid[..subtree.len()] == *subtree
}

/// Whether `oid` lies in one of `subtrees`.
pub fn allowed(oid: &[u32], subtrees: &[Vec<u32>]) -> bool {
    subtrees.iter().any(|s| within(oid, s))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn oids_parse_by_their_arcs() {
        assert_eq!(parse("1.3.6.1.2.1.1.5.0"), Some(vec![1, 3, 6, 1, 2, 1, 1, 5, 0]));
        assert_eq!(parse(".1.3.6.1.4.1.4294967295"), Some(vec![1, 3, 6, 1, 4, 1, u32::MAX]));
        for bad in ["", ".", "1", "1..3", "1.3.06", "1.3.-6", "3.1", "1.40", "1.3.6.1.4.1.4294967296", "1.3.6 .1", "iso.3.6"] {
            assert_eq!(parse(bad), None, "{bad}");
        }
        assert_eq!(text(&[1, 3, 6, 1]), "1.3.6.1");
    }

    #[test]
    fn subtrees_match_whole_arcs() {
        let system = parse("1.3.6.1.2.1.1").unwrap();
        assert!(within(&parse("1.3.6.1.2.1.1").unwrap(), &system));
        assert!(within(&parse("1.3.6.1.2.1.1.5.0").unwrap(), &system));
        assert!(!within(&parse("1.3.6.1.2.1.10").unwrap(), &system), "10 isn't under 1");
        assert!(!within(&parse("1.3.6.1.2.1").unwrap(), &system), "the parent isn't inside");
        let list = vec![system, parse("1.3.6.1.2.1.25").unwrap()];
        assert!(allowed(&parse("1.3.6.1.2.1.25.2.3.1.5.1").unwrap(), &list));
        assert!(!allowed(&parse("1.3.6.1.2.1.2.2.1.2.1").unwrap(), &list));
    }
}
