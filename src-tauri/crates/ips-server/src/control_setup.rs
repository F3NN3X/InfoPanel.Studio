// The one-use setup intent: "Run setup again" from Settings or Help asks the studio to open its first-run setup. The
// request lives here, on the server every studio target shares (the app window, an Edge app, a browser), so it reaches a
// studio that is open now and one that opens later, and the first studio to acknowledge it consumes it. Memory only.
//
// Held by the control store (control_store.rs), which publishes the pending intent in its state and routes
// `/api/control/setup`. This module is plain data, with no handle back to anything.

/// How long a request waits for a studio to take it (epoch ms).
pub const SETUP_TTL_MS: f64 = 120_000.0;
/// How long the outcome of a request is remembered for a poller (epoch ms).
pub const SETTLED_KEEP_MS: f64 = 60_000.0;

/// Which kind of studio may take a request: the app's own window, or a page in a browser (an Edge app is one).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Native,
    Browser,
}

impl Kind {
    pub fn parse(word: &str) -> Option<Self> {
        match word {
            "native" => Some(Self::Native),
            "browser" => Some(Self::Browser),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Native => "native",
            Self::Browser => "browser",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Intent {
    pub id: String,
    pub kind: Kind,
    pub expires_at: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Outcome {
    Consumed,
    Expired,
}

/// The pending request (at most one: the latest wins) and the outcome of the last one that ended.
#[derive(Default)]
pub struct Setup {
    pending: Option<Intent>,
    settled: Option<(String, Outcome, f64)>,
}

impl Setup {
    /// A new request with `id`, replacing a pending one (which is then reported as expired).
    pub fn request(&mut self, id: String, kind: Kind, now: f64) -> Intent {
        self.end_pending(Outcome::Expired, now);
        let intent = Intent { id, kind, expires_at: now + SETUP_TTL_MS };
        self.pending = Some(intent.clone());
        intent
    }

    /// Takes the pending request when `id` is it, `kind` is the kind it is for and it has not expired. True for exactly
    /// one caller; a second, a stale id or the wrong kind get false and change nothing (but an expired one is retired).
    pub fn ack(&mut self, id: &str, kind: Kind, now: f64) -> bool {
        self.expire(now);
        match &self.pending {
            Some(p) if p.id == id && p.kind == kind => {
                self.end_pending(Outcome::Consumed, now);
                true
            }
            _ => false,
        }
    }

    /// Retires a request whose time is up. True when the visible state changed.
    pub fn expire(&mut self, now: f64) -> bool {
        let due = self.pending.as_ref().is_some_and(|p| p.expires_at <= now);
        if due {
            self.end_pending(Outcome::Expired, now);
        }
        let stale = self.settled.as_ref().is_some_and(|(_, _, until)| *until <= now);
        if stale {
            self.settled = None;
        }
        due
    }

    /// `pending`, `consumed`, `expired` or `unknown` for the request `id`.
    pub fn state(&mut self, id: &str, now: f64) -> &'static str {
        self.expire(now);
        if self.pending.as_ref().is_some_and(|p| p.id == id) {
            return "pending";
        }
        match &self.settled {
            Some((settled, Outcome::Consumed, _)) if settled == id => "consumed",
            Some((settled, Outcome::Expired, _)) if settled == id => "expired",
            _ => "unknown",
        }
    }

    /// The request a studio may take now.
    pub fn pending(&self, now: f64) -> Option<&Intent> {
        self.pending.as_ref().filter(|p| p.expires_at > now)
    }

    fn end_pending(&mut self, outcome: Outcome, now: f64) {
        if let Some(p) = self.pending.take() {
            self.settled = Some((p.id, outcome, now + SETTLED_KEEP_MS));
        }
    }
}

/// A fresh request id: 128 random bits as hex.
pub fn new_id() -> String {
    let mut bytes = [0u8; 16];
    // No random source is a broken OS; an id from the clock still stays unique within one run.
    if getrandom::fill(&mut bytes).is_err() {
        bytes = (crate::config::now_ms() as u128).to_le_bytes();
    }
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn id(s: &str) -> String {
        s.to_string()
    }

    #[test]
    fn the_first_ack_takes_it_and_no_other_does() {
        let mut s = Setup::default();
        let intent = s.request(id("a"), Kind::Browser, 1_000.0);
        assert_eq!(intent.expires_at, 1_000.0 + SETUP_TTL_MS);
        assert!(s.ack("a", Kind::Browser, 2_000.0));
        assert!(!s.ack("a", Kind::Browser, 2_001.0));
        assert_eq!(s.state("a", 2_002.0), "consumed");
        assert!(s.pending(2_002.0).is_none());
    }

    #[test]
    fn a_wrong_id_or_kind_changes_nothing() {
        let mut s = Setup::default();
        s.request(id("a"), Kind::Native, 0.0);
        assert!(!s.ack("b", Kind::Native, 1.0));
        assert!(!s.ack("a", Kind::Browser, 1.0));
        assert_eq!(s.state("a", 2.0), "pending");
        assert!(s.ack("a", Kind::Native, 3.0));
    }

    #[test]
    fn it_expires_after_its_time_and_cannot_be_taken_late() {
        let mut s = Setup::default();
        s.request(id("a"), Kind::Browser, 0.0);
        assert!(s.pending(SETUP_TTL_MS - 1.0).is_some());
        assert!(s.pending(SETUP_TTL_MS).is_none());
        assert!(!s.ack("a", Kind::Browser, SETUP_TTL_MS));
        assert_eq!(s.state("a", SETUP_TTL_MS), "expired");
        // The outcome is remembered for a while, then forgotten.
        assert_eq!(s.state("a", SETUP_TTL_MS + SETTLED_KEEP_MS - 1.0), "expired");
        assert_eq!(s.state("a", SETUP_TTL_MS + SETTLED_KEEP_MS), "unknown");
    }

    #[test]
    fn a_newer_request_replaces_the_pending_one() {
        let mut s = Setup::default();
        s.request(id("a"), Kind::Browser, 0.0);
        s.request(id("b"), Kind::Native, 10.0);
        assert_eq!(s.state("a", 11.0), "expired");
        assert!(!s.ack("a", Kind::Browser, 11.0));
        assert!(s.ack("b", Kind::Native, 11.0));
    }

    #[test]
    fn expire_reports_a_change_once() {
        let mut s = Setup::default();
        s.request(id("a"), Kind::Browser, 0.0);
        assert!(!s.expire(SETUP_TTL_MS - 1.0));
        assert!(s.expire(SETUP_TTL_MS));
        assert!(!s.expire(SETUP_TTL_MS + 1.0));
        assert_eq!(s.state("nope", 0.0), "unknown");
    }

    #[test]
    fn ids_are_32_hex_digits_and_differ() {
        let (a, b) = (new_id(), new_id());
        assert_eq!(a.len(), 32);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b);
    }
}
