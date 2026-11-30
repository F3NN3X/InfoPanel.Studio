//! InfoPanel Studio's package format (docs/package-format.md): widget and theme packages, read, checked, signed and listed. The
//! one validator: the app's server and Themely's ingest run this crate, so they can't disagree about what a package is.
//!
//! - [`archive`]: files from a ZIP or a folder, the archive rules, the deterministic `pack`.
//! - [`manifest`]: `widget.json` and `theme.json`.
//! - [`grants`]: what a package may do, as a set; its hash; what an update adds.
//! - [`snmp`]: SNMP object identifiers, as `snmp.oids` names them.
//! - [`sign`]: canonical JSON, minisign keys, the signed manifest, Themely's statement.
//! - [`check`]: a whole package's check, and its trust state.
//! - [`catalog`]: Themely's signed catalog.

pub mod archive;
pub mod catalog;
pub mod check;
pub mod grants;
pub mod manifest;
pub mod sign;
pub mod snmp;

pub use archive::{Files, Limits, DEFAULT_LIMITS};
pub use check::{check, evaluate, Report, Ring, State, Trust};
pub use manifest::{Kind, Manifest, Options};
