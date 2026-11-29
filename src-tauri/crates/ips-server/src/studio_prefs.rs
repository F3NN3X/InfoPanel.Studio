// The studio's own preferences that follow the user between the app window and a browser studio
// (server/studio-prefs.mjs): kept in studio-prefs.json beside the config, never in config.json, so kiosks never see
// them. Only known keys with known values are kept.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde_json::{Map, Value};

use crate::{json, store};

/// Each preference and the values it takes.
pub const STUDIO_PREFS: [(&str, &[&str]); 1] = [("studio.previewData", &["live", "frozen", "frozenWhenUnfocused"])];

/// The theme favourites: a list of theme ids (Look ids, imported-pack ids, saved-theme ids), kept as sent.
pub const THEME_FAVOURITES: &str = "studio.themeFavourites";
const FAVOURITES_MAX: usize = 50;
const FAVOURITE_ID_MAX: usize = 200;

/// Whether `value` is a list of at most `FAVOURITES_MAX` strings of at most `FAVOURITE_ID_MAX` characters.
fn favourites_ok(value: &Value) -> bool {
    value.as_array().is_some_and(|ids| {
        ids.len() <= FAVOURITES_MAX && ids.iter().all(|id| id.as_str().is_some_and(|id| id.chars().count() <= FAVOURITE_ID_MAX))
    })
}

fn values_of(key: &str) -> Option<&'static [&'static str]> {
    STUDIO_PREFS.iter().find(|(k, _)| *k == key).map(|(_, values)| *values)
}

/// The known keys of `raw` with a known value; anything else is dropped.
pub fn normalize_prefs(raw: &Value) -> Map<String, Value> {
    let Some(raw) = raw.as_object() else { return Map::new() };
    let mut kept: Map<String, Value> = STUDIO_PREFS
        .iter()
        .filter_map(|(key, values)| match raw.get(*key) {
            Some(Value::String(v)) if values.contains(&v.as_str()) => Some((key.to_string(), Value::String(v.clone()))),
            _ => None,
        })
        .collect();
    if let Some(ids) = raw.get(THEME_FAVOURITES).filter(|v| favourites_ok(v)) {
        kept.insert(THEME_FAVOURITES.to_string(), ids.clone());
    }
    kept
}

/// `prefs` with `patch` merged in, or an error naming the first key or value that isn't known.
pub fn apply_prefs(prefs: &Value, patch: &Value) -> Result<Map<String, Value>, String> {
    let Some(patch) = patch.as_object() else {
        return Err("expected a JSON object".into());
    };
    for key in json::keys(patch) {
        if key == THEME_FAVOURITES {
            if !favourites_ok(&patch[key]) {
                return Err(format!("{key} takes a list of at most {FAVOURITES_MAX} theme ids of at most {FAVOURITE_ID_MAX} characters"));
            }
            continue;
        }
        let Some(values) = values_of(key) else {
            return Err(format!("unknown preference {key}"));
        };
        if !patch[key].as_str().is_some_and(|v| values.contains(&v)) {
            return Err(format!("{key} takes {}", values.join(", ")));
        }
    }
    let mut merged = normalize_prefs(prefs);
    for key in json::keys(patch) {
        merged.insert(key.clone(), patch[key].clone());
    }
    Ok(merged)
}

/// The preferences in their file (none when it is missing or unreadable) and the writer that replaces it whole.
pub struct StudioPrefs {
    file: PathBuf,
    prefs: Mutex<Value>,
}

impl StudioPrefs {
    pub fn load(file: &Path) -> Self {
        let prefs = store::read_json(file).map(|raw| Value::Object(normalize_prefs(&raw))).unwrap_or_else(|| Value::Object(Map::new()));
        Self { file: file.to_path_buf(), prefs: Mutex::new(prefs) }
    }

    pub fn get(&self) -> Value {
        self.prefs.lock().unwrap().clone()
    }

    /// Validates and merges `patch`, writes the file and returns the new preferences.
    pub fn apply(&self, patch: &Value) -> std::io::Result<Result<Value, String>> {
        let mut prefs = self.prefs.lock().unwrap();
        let merged = match apply_prefs(&prefs, patch) {
            Ok(merged) => Value::Object(merged),
            Err(error) => return Ok(Err(error)),
        };
        store::write_atomic(&self.file, json::stringify(&merged).as_bytes())?;
        *prefs = merged.clone();
        Ok(Ok(merged))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_broken_file_is_no_preferences_replaced_by_the_next_write_and_a_refused_patch_leaves_it() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("studio-prefs.json");
        std::fs::write(&file, "{not json").unwrap();
        let prefs = StudioPrefs::load(&file);
        assert_eq!(prefs.get(), json!({}));
        let frozen = json!({ "studio.previewData": "frozenWhenUnfocused" });
        assert_eq!(prefs.apply(&frozen).unwrap().unwrap(), frozen);
        assert_eq!(StudioPrefs::load(&file).get(), frozen);
        assert!(prefs.apply(&json!({ "studio.previewData": "x" })).unwrap().is_err());
        assert_eq!(StudioPrefs::load(&file).get(), frozen);
    }

    #[test]
    fn theme_favourites_take_a_short_list_of_ids_and_nothing_else() {
        let ids = json!(["cyberspec", "preset-1"]);
        let patch = json!({ THEME_FAVOURITES: ids });
        assert_eq!(apply_prefs(&json!({}), &patch).unwrap(), json!({ THEME_FAVOURITES: ids }).as_object().unwrap().clone());
        let fifty = json!((0..50).map(|n| format!("t{n}")).collect::<Vec<_>>());
        assert!(apply_prefs(&json!({}), &json!({ THEME_FAVOURITES: fifty })).is_ok());
        let fifty_one = json!((0..51).map(|n| format!("t{n}")).collect::<Vec<_>>());
        let long = json!(["x".repeat(201)]);
        let fits = json!(["x".repeat(200)]);
        assert!(apply_prefs(&json!({}), &json!({ THEME_FAVOURITES: fits })).is_ok());
        for bad in [fifty_one, long, json!("cyberspec"), json!([1]), json!([["a"]]), json!(null), json!({ "a": "b" })] {
            assert!(apply_prefs(&json!({}), &json!({ THEME_FAVOURITES: bad })).is_err());
        }
    }

    #[test]
    fn a_stored_favourites_list_that_is_not_valid_is_dropped_and_a_valid_one_survives_other_writes() {
        let ids = json!(["a", "b"]);
        let kept = normalize_prefs(&json!({ THEME_FAVOURITES: ids, "studio.previewData": "frozen" }));
        assert_eq!(kept.get(THEME_FAVOURITES), Some(&ids));
        assert!(normalize_prefs(&json!({ THEME_FAVOURITES: [1, 2] })).is_empty());
        assert!(normalize_prefs(&json!({ THEME_FAVOURITES: "a" })).is_empty());
        let merged = apply_prefs(&json!({ THEME_FAVOURITES: ids }), &json!({ "studio.previewData": "live" })).unwrap();
        assert_eq!(merged.get(THEME_FAVOURITES), Some(&ids));
        assert_eq!(merged.get("studio.previewData"), Some(&json!("live")));
        let replaced = apply_prefs(&json!({ THEME_FAVOURITES: ids }), &json!({ THEME_FAVOURITES: [] })).unwrap();
        assert_eq!(replaced.get(THEME_FAVOURITES), Some(&json!([])));
    }
}
