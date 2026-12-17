// Which keys the sensor history records (history.rs): only what something reads back. That is the keys the stored graphs
// draw, wherever they sit in the config: a panel's sparkline (`kind: "sparkline"`, its `sensor`) and an InfoPanel Graph item
// (the import's key under `$.key`), in the config or in a canvas file it references (`canvasRef`, canvases.rs); and the keys
// the alert rules watch. Bars and donuts keep a history in the page too (canvas.ts), but only for their auto range, and they
// start from the live values as InfoPanel does, so nothing is recorded for them. Read again after every config or canvas save.
//
// The keys of the server's own namespaces are read from their sources here; the rest come from the Data API, one stream per
// key prefix as the alert engine opens them (alerts.rs `stream_urls`).

use serde_json::Value;

use crate::alerts::{api_base, encode_component};
use crate::alerts_rules::{get, keys_of, prefix_of, NOTIFICATION_KEY};

/// The most keys recorded: a full dashboard draws 50 to 200.
pub const KEYS_MAX: usize = 256;
/// The namespaces this server publishes itself (src/lib/sensor-store.ts `SERVER_NS`).
pub const SERVER_NAMESPACES: [&str; 4] =
    [crate::weather::NAMESPACE, crate::devices::NAMESPACE, crate::ping::NAMESPACE, crate::steam::NAMESPACE];
/// The InfoPanel item kinds whose history is seeded from the server (CanvasZone.tsx).
const HISTORY_ITEMS: [&str; 1] = ["Graph"];

fn text(v: Option<&Value>) -> Option<&str> {
    v.and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty())
}

/// Adds the graph keys under `v` to `keys` and the canvas ids it references to `canvases`, in order, once each.
fn walk(v: &Value, keys: &mut Vec<String>, canvases: &mut Vec<String>) {
    let add = |list: &mut Vec<String>, item: &str| {
        if !list.iter().any(|k| k == item) {
            list.push(item.to_string());
        }
    };
    match v {
        Value::Array(items) => items.iter().for_each(|item| walk(item, keys, canvases)),
        Value::Object(o) => {
            let kind = o.get("kind").and_then(Value::as_str);
            let key = match kind {
                Some("sparkline") => text(o.get("sensor")),
                Some(k) if HISTORY_ITEMS.contains(&k) => text(o.get("$").and_then(|d| d.get("key"))),
                _ => None,
            };
            if let Some(key) = key {
                add(keys, key);
            }
            if let Some(id) = text(o.get("canvasRef")) {
                add(canvases, id);
            }
            o.values().for_each(|value| walk(value, keys, canvases));
        }
        _ => {}
    }
}

/// The keys to record for `config`, in order, once each, at most `max`. `canvas_of` reads a canvas file by id (none: it adds
/// nothing).
pub fn referenced_keys(config: &Value, canvas_of: &dyn Fn(&str) -> Option<Value>, max: usize) -> Vec<String> {
    let (mut keys, mut canvases) = (Vec::new(), Vec::new());
    walk(config, &mut keys, &mut canvases);
    for id in canvases {
        if let Some(canvas) = canvas_of(&id) {
            walk(&canvas, &mut keys, &mut Vec::new());
        }
    }
    // The notification rule's key is text, never a number.
    for key in keys_of(get(config, "alerts")).into_iter().filter(|k| k != NOTIFICATION_KEY) {
        if !keys.contains(&key) {
            keys.push(key);
        }
    }
    keys.truncate(max);
    keys
}

/// Whether `key` is in a namespace this server publishes.
pub fn is_server_owned(key: &str) -> bool {
    SERVER_NAMESPACES.iter().any(|ns| key.starts_with(ns))
}

/// The Data API stream on `base` that carries `key`: its prefix's.
pub fn stream_url(base: &str, key: &str) -> String {
    format!("{base}/events?prefix={}&interval=1000", encode_component(prefix_of(key)))
}

/// Each Data API key of `keys` with its stream on the config's base, the server's own namespaces left out.
pub fn streams_of(config: &Value, keys: &[String]) -> Vec<(String, String)> {
    let base = api_base(config);
    keys.iter().filter(|k| !is_server_owned(k)).map(|k| (k.clone(), stream_url(&base, k))).collect()
}

/// The Data API streams `keys` need: one per key prefix.
pub fn stream_urls(config: &Value, keys: &[String]) -> Vec<String> {
    let mut urls: Vec<String> = Vec::new();
    for (_, url) in streams_of(config, keys) {
        if !urls.contains(&url) {
            urls.push(url);
        }
    }
    urls
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn config() -> Value {
        json!({
            "version": 21,
            "dataApiUrl": "http://10.0.0.5:3921",
            "profiles": [{ "id": "desk", "pages": [{ "id": "main", "placements": [
                { "id": "p1", "module": "panel", "panel": { "widgets": [
                    { "id": "w1", "kind": "sparkline", "sensor": "gpu.load" },
                    { "id": "w2", "kind": "stat", "sensor": "gpu.temp" },
                    { "id": "w3", "kind": "sparkline", "sensor": "  " },
                    { "id": "w4", "kind": "sparkline", "sensor": "gpu.load" },
                ] } },
                { "id": "c1", "module": "infopanel", "canvasRef": "cnv_a" },
                { "id": "c2", "module": "infopanel", "canvasRef": "cnv_missing" },
                { "id": "i1", "module": "item", "item": { "kind": "Graph", "$": { "key": "ping.host-1.ms" } } },
                { "id": "i2", "module": "item", "item": { "kind": "Text", "$": { "key": "cpu.name" } } },
            ] }] }],
            "alerts": { "rules": [
                { "id": "a", "source": { "kind": "sensor", "key": "cpu.temp", "op": ">", "value": 90 } },
                { "id": "b", "source": { "kind": "sensor", "key": "gpu.load", "op": ">", "value": 99 } },
                { "id": "n", "source": { "kind": "notification" } },
            ] },
        })
    }

    fn canvas_of(id: &str) -> Option<Value> {
        (id == "cnv_a").then(|| {
            json!({ "items": [
                { "kind": "Group", "DisplayItems": [{ "kind": "Graph", "$": { "key": "libre.cpu.clock" } }] },
                { "kind": "Donut", "$": { "key": "battery.mouse.percent" } },
                { "kind": "Sensor", "$": { "key": "libre.cpu.power" } },
            ] })
        })
    }

    #[test]
    fn the_keys_are_the_graphs_and_the_alert_rules_once_each() {
        let keys = referenced_keys(&config(), &canvas_of, KEYS_MAX);
        assert_eq!(keys, ["gpu.load", "ping.host-1.ms", "libre.cpu.clock", "cpu.temp"], "no key for a donut");
        assert_eq!(referenced_keys(&config(), &canvas_of, 2), ["gpu.load", "ping.host-1.ms"]);
        assert!(referenced_keys(
            &json!({ "alerts": { "enabled": false, "rules": [{ "source": { "kind": "sensor", "key": "x.y" } }] } }),
            &canvas_of,
            9
        )
        .is_empty());
    }

    #[test]
    fn the_streams_are_one_per_prefix_and_never_for_the_servers_own_keys() {
        let keys = referenced_keys(&config(), &canvas_of, KEYS_MAX);
        assert_eq!(
            stream_urls(&config(), &keys),
            [
                "http://10.0.0.5:3921/events?prefix=gpu.&interval=1000",
                "http://10.0.0.5:3921/events?prefix=libre.cpu.&interval=1000",
                "http://10.0.0.5:3921/events?prefix=cpu.&interval=1000",
            ]
        );
        assert!(is_server_owned("weather.place.n1e2.temp") && !is_server_owned("weatherman.x"));
    }
}
