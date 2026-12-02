// Wave Link's JSON-RPC 2.0 frames, built and parsed without any I/O: the requests (reads, meter subscriptions, writes), what an
// inbound frame is, and the inventory results (input and output devices, channels, mixes, the app's version) as the audio
// state's records. Levels become whole percents with their dB beside them. The tests read frames captured from Wave Link 3.5
// (`fixtures/`, device and app names made generic).

use serde_json::{json, Value};

use super::act::WlAct;
use super::meters::{MeterKind, MeterReading};
use super::scale;
use super::state::{WlApp, WlChannel, WlGain, WlInput, WlInputDevice, WlMix, WlOutput, WlOutputDevice, WlRoute};

/// What Wave Link serves, as a set: the lists a notification dirties, and the reads a pass makes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Reads(u8);

impl Reads {
    pub const NONE: Self = Self(0);
    pub const APP: Self = Self(1);
    pub const INPUTS: Self = Self(2);
    pub const OUTPUTS: Self = Self(4);
    pub const CHANNELS: Self = Self(8);
    pub const MIXES: Self = Self(16);
    /// The lists, without the app's version (which a running app doesn't change).
    pub const LISTS: Self = Self(2 | 4 | 8 | 16);
    pub const ALL: Self = Self(1 | 2 | 4 | 8 | 16);

    pub const fn union(self, other: Self) -> Self {
        Self(self.0 | other.0)
    }

    pub const fn minus(self, other: Self) -> Self {
        Self(self.0 & !other.0)
    }

    pub const fn contains(self, other: Self) -> bool {
        self.0 & other.0 == other.0
    }

    pub const fn is_empty(self) -> bool {
        self.0 == 0
    }

    /// The single reads in the set.
    pub fn each(self) -> impl Iterator<Item = Self> {
        [Self::APP, Self::INPUTS, Self::OUTPUTS, Self::CHANNELS, Self::MIXES].into_iter().filter(move |read| self.contains(*read))
    }

    /// The request that serves a single read.
    pub const fn method(self) -> &'static str {
        match self {
            Self::APP => "getApplicationInfo",
            Self::INPUTS => "getInputDevices",
            Self::OUTPUTS => "getOutputDevices",
            Self::CHANNELS => "getChannels",
            _ => "getMixes",
        }
    }
}

/// One JSON-RPC request frame.
pub fn request(id: u64, method: &str, params: Option<Value>) -> String {
    let mut frame = json!({ "jsonrpc": "2.0", "method": method, "id": id });
    if let Some(params) = params {
        frame["params"] = params;
    }
    frame.to_string()
}

/// The `setSubscription` params that turn one mix's meter on: Wave Link sends the other meters unasked, the mixes' only on request.
pub fn mix_subscription(mix: &str) -> Value {
    json!({ "levelMeterChanged": { "type": "mix", "id": mix, "isEnabled": true } })
}

/// A frame from Wave Link.
#[derive(Debug, PartialEq)]
pub enum Incoming {
    Response {
        id: u64,
        result: Result<Value, String>,
    },
    /// A change notification: the reads it makes stale.
    Dirty(Reads),
    Meters(Vec<MeterReading>),
    Other,
}

/// Whether a frame is a `levelMeterChanged` notification, read without its payload: a response (it has an `id`) never is, and
/// must not be taken for one however its text reads.
pub fn is_meter_notification(text: &str) -> bool {
    #[derive(serde::Deserialize)]
    struct Head<'a> {
        #[serde(borrow)]
        method: Option<std::borrow::Cow<'a, str>>,
        id: Option<serde::de::IgnoredAny>,
    }
    serde_json::from_str::<Head>(text).is_ok_and(|head| head.id.is_none() && head.method.as_deref() == Some("levelMeterChanged"))
}

pub fn classify(text: &str) -> Incoming {
    let Ok(frame) = serde_json::from_str::<Value>(text) else {
        return Incoming::Other;
    };
    if let Some(method) = frame.get("method").and_then(Value::as_str) {
        return match method {
            "levelMeterChanged" => Incoming::Meters(frame.get("params").map(meters_of).unwrap_or_default()),
            "channelsChanged" | "channelChanged" => Incoming::Dirty(Reads::CHANNELS),
            // A channel carries its sends to the mixes, so a mix change dirties both.
            "mixesChanged" | "mixChanged" => Incoming::Dirty(Reads::MIXES.union(Reads::CHANNELS)),
            "inputDevicesChanged" | "inputDeviceChanged" => Incoming::Dirty(Reads::INPUTS),
            "outputDevicesChanged" | "outputDeviceChanged" => Incoming::Dirty(Reads::OUTPUTS),
            _ => Incoming::Other,
        };
    }
    let Some(id) = frame.get("id").and_then(Value::as_u64) else {
        return Incoming::Other;
    };
    let result = match frame.get("error") {
        Some(error) if !error.is_null() => Err(error.get("message").and_then(Value::as_str).unwrap_or("error").to_string()),
        _ => Ok(frame.get("result").cloned().unwrap_or(Value::Null)),
    };
    Incoming::Response { id, result }
}

/// The meters in a `levelMeterChanged` frame's params. An input's meter is keyed by its `subId`, by its `id` when it has none; a
/// meter without an id is skipped.
pub fn meters_of(params: &Value) -> Vec<MeterReading> {
    let side = |m: &Value, key: &str| m.get(key).and_then(Value::as_f64).map(|v| v.clamp(0.0, 1.0));
    let mut out = Vec::new();
    for (group, kind) in [
        ("outputDevices", MeterKind::Device),
        ("channels", MeterKind::Channel),
        ("inputDevices", MeterKind::Input),
        ("mixes", MeterKind::Mix),
    ] {
        for m in list(params, group) {
            let (sub, device) = (text(m, "subId"), text(m, "id"));
            let (id, owner) = if kind == MeterKind::Input && !sub.is_empty() {
                (sub, (!device.is_empty()).then(|| MeterKind::Input.key(&device)))
            } else {
                (device, None)
            };
            if !id.is_empty() {
                out.push(MeterReading { kind, id, left: side(m, "levelLeftPercentage"), right: side(m, "levelRightPercentage"), owner });
            }
        }
    }
    out
}

fn list<'a>(v: &'a Value, key: &str) -> &'a [Value] {
    v.get(key).and_then(Value::as_array).map_or(&[][..], Vec::as_slice)
}

/// A 0..1 level as a whole percent.
fn percent(level: Option<f64>) -> u8 {
    (level.unwrap_or(0.0) * 100.0).round().clamp(0.0, 100.0) as u8
}

fn number(v: &Value, key: &str) -> Option<f64> {
    v.get(key).and_then(Value::as_f64)
}

fn text(v: &Value, key: &str) -> String {
    v.get(key).and_then(Value::as_str).unwrap_or_default().to_string()
}

fn flag(v: &Value, key: &str) -> bool {
    v.get(key).and_then(Value::as_bool).unwrap_or(false)
}

/// Wave Link's version in a `getApplicationInfo` result.
pub fn version_of(result: &Value) -> String {
    text(result, "version")
}

/// The input devices in a `getInputDevices` result; one without an id is skipped, and so is an input without one.
pub fn input_devices_of(result: &Value) -> Vec<WlInputDevice> {
    list(result, "inputDevices")
        .iter()
        .filter(|d| !text(d, "id").is_empty())
        .map(|d| WlInputDevice {
            id: text(d, "id"),
            name: text(d, "name"),
            device_type: text(d, "deviceType"),
            inputs: list(d, "inputs")
                .iter()
                .filter(|i| !text(i, "id").is_empty())
                .map(|i| WlInput {
                    id: text(i, "id"),
                    name: text(i, "name"),
                    muted: flag(i, "isMuted"),
                    gain: i.get("gain").filter(|g| g.is_object()).map(gain_of),
                })
                .collect(),
        })
        .collect()
}

fn gain_of(g: &Value) -> WlGain {
    let value = number(g, "value");
    let table: Vec<Vec<f64>> = list(g, "lookUpTable")
        .iter()
        .map(|pair| pair.as_array().map(|p| p.iter().filter_map(Value::as_f64).collect()).unwrap_or_default())
        .collect();
    WlGain { value, min: number(g, "min"), max: number(g, "max"), value_db: value.and_then(|v| scale::gain_db(v, &table)) }
}

/// The output devices in a `getOutputDevices` result. An output plays a mix, or none (`mixId` empty).
pub fn output_devices_of(result: &Value) -> Vec<WlOutputDevice> {
    list(result, "outputDevices")
        .iter()
        .filter(|d| !text(d, "id").is_empty())
        .map(|d| WlOutputDevice {
            id: text(d, "id"),
            name: text(d, "name"),
            device_type: text(d, "deviceType"),
            outputs: list(d, "outputs")
                .iter()
                .filter(|o| !text(o, "id").is_empty())
                .map(|o| WlOutput {
                    id: text(o, "id"),
                    name: text(o, "name"),
                    muted: flag(o, "isMuted"),
                    level: number(o, "level").map(|l| percent(Some(l))),
                    mix_id: Some(text(o, "mixId")).filter(|m| !m.is_empty()),
                })
                .collect(),
        })
        .collect()
}

/// The channels in a `getChannels` result; one without an id is skipped.
pub fn channels_of(result: &Value) -> Vec<WlChannel> {
    list(result, "channels")
        .iter()
        .filter(|c| !text(c, "id").is_empty())
        .map(|c| WlChannel {
            id: text(c, "id"),
            name: text(c, "name"),
            kind: text(c, "type"),
            level: percent(number(c, "level")),
            muted: flag(c, "isMuted"),
            level_db: number(c, "level").and_then(scale::channel_fader_db),
            mixes: list(c, "mixes")
                .iter()
                .filter(|m| !text(m, "id").is_empty())
                .map(|m| WlRoute {
                    id: text(m, "id"),
                    level: percent(number(m, "level")),
                    muted: flag(m, "isMuted"),
                    level_db: number(m, "level").and_then(scale::mix_send_db),
                })
                .collect(),
            apps: list(c, "apps")
                .iter()
                .filter(|a| !text(a, "id").is_empty())
                .map(|a| WlApp { id: text(a, "id"), name: text(a, "name") })
                .collect(),
        })
        .collect()
}

/// The mixes in a `getMixes` result.
pub fn mixes_of(result: &Value) -> Vec<WlMix> {
    list(result, "mixes")
        .iter()
        .filter(|m| !text(m, "id").is_empty())
        .map(|m| WlMix {
            id: text(m, "id"),
            name: text(m, "name"),
            level: percent(number(m, "level")),
            muted: flag(m, "isMuted"),
            level_db: number(m, "level").and_then(scale::mix_master_db),
        })
        .collect()
}

/// The requests (method and params) a write takes: the level and the mute go as two, as Elgato's own plugin sends them.
pub fn writes_of(act: &WlAct) -> Vec<(&'static str, Value)> {
    let level = |l: u8| f64::from(l) / 100.0;
    let mut out = Vec::new();
    match act {
        WlAct::Channel { id, mix: None, level: l, muted } => {
            if let Some(l) = l {
                out.push(("setChannel", json!({ "id": id, "level": level(*l) })));
            }
            if let Some(m) = muted {
                out.push(("setChannel", json!({ "id": id, "isMuted": m })));
            }
        }
        WlAct::Channel { id, mix: Some(mix), level: l, muted } => {
            if let Some(l) = l {
                out.push(("setChannel", json!({ "id": id, "mixes": [{ "id": mix, "level": level(*l) }] })));
            }
            if let Some(m) = muted {
                out.push(("setChannel", json!({ "id": id, "mixes": [{ "id": mix, "isMuted": m }] })));
            }
        }
        WlAct::Mix { id, level: l, muted } => {
            if let Some(l) = l {
                out.push(("setMix", json!({ "id": id, "level": level(*l) })));
            }
            if let Some(m) = muted {
                out.push(("setMix", json!({ "id": id, "isMuted": m })));
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The `result` of a captured response frame.
    fn captured(frame: &str) -> Value {
        match classify(frame) {
            Incoming::Response { result: Ok(result), .. } => result,
            other => panic!("not a response: {other:?}"),
        }
    }

    const APP_INFO: &str = include_str!("fixtures/app-info.json");
    const INPUTS: &str = include_str!("fixtures/input-devices.json");
    const OUTPUTS: &str = include_str!("fixtures/output-devices.json");
    const CHANNELS: &str = include_str!("fixtures/channels.json");
    const MIXES: &str = include_str!("fixtures/mixes.json");
    const METERS: &str = include_str!("fixtures/meters.json");

    #[test]
    fn builds_requests_and_reads_frames() {
        let frame: Value = serde_json::from_str(&request(7, "getMixes", None)).unwrap();
        assert_eq!(frame, json!({ "jsonrpc": "2.0", "method": "getMixes", "id": 7 }));
        let frame: Value = serde_json::from_str(&request(8, "setMix", Some(json!({ "id": "m" })))).unwrap();
        assert_eq!(frame["params"], json!({ "id": "m" }));
        assert_eq!(mix_subscription("m"), json!({ "levelMeterChanged": { "type": "mix", "id": "m", "isEnabled": true } }));

        assert_eq!(
            classify(r#"{"jsonrpc":"2.0","id":3,"result":{"mixes":[]}}"#),
            Incoming::Response { id: 3, result: Ok(json!({ "mixes": [] })) }
        );
        assert_eq!(
            classify(r#"{"jsonrpc":"2.0","id":4,"error":{"code":-1,"message":"nope"}}"#),
            Incoming::Response { id: 4, result: Err("nope".into()) }
        );
        assert_eq!(classify("not json"), Incoming::Other);
        assert_eq!(classify(r#"{"jsonrpc":"2.0"}"#), Incoming::Other);
        assert_eq!(classify(r#"{"jsonrpc":"2.0","method":"somethingElse","params":{}}"#), Incoming::Other);
    }

    #[test]
    fn notifications_dirty_the_reads_they_make_stale() {
        let dirty = |method: &str| classify(&json!({ "jsonrpc": "2.0", "method": method, "params": {} }).to_string());
        assert_eq!(dirty("channelChanged"), Incoming::Dirty(Reads::CHANNELS));
        assert_eq!(dirty("channelsChanged"), Incoming::Dirty(Reads::CHANNELS));
        // A channel carries its sends to the mixes.
        assert_eq!(dirty("mixChanged"), Incoming::Dirty(Reads::MIXES.union(Reads::CHANNELS)));
        assert_eq!(dirty("inputDeviceChanged"), Incoming::Dirty(Reads::INPUTS));
        assert_eq!(dirty("outputDevicesChanged"), Incoming::Dirty(Reads::OUTPUTS));
    }

    #[test]
    fn reads_are_a_set_with_a_method_each() {
        let two = Reads::INPUTS.union(Reads::MIXES);
        assert!(two.contains(Reads::INPUTS) && !two.contains(Reads::CHANNELS));
        assert_eq!(two.each().map(Reads::method).collect::<Vec<_>>(), ["getInputDevices", "getMixes"]);
        assert_eq!(Reads::ALL.each().count(), 5);
        assert!(!Reads::LISTS.contains(Reads::APP));
        assert!(Reads::ALL.minus(Reads::ALL).is_empty() && Reads::NONE.is_empty());
        assert_eq!(Reads::APP.method(), "getApplicationInfo");
        assert_eq!(Reads::OUTPUTS.method(), "getOutputDevices");
    }

    #[test]
    fn reads_the_version_from_the_app_info() {
        assert_eq!(version_of(&captured(APP_INFO)), "3.5.0.5259");
        assert_eq!(version_of(&Value::Null), "");
    }

    #[test]
    fn reads_input_devices_with_the_gain_in_db_from_the_lookup_table() {
        let devices = input_devices_of(&captured(INPUTS));
        assert_eq!(devices.len(), 2);
        let mic = &devices[0];
        assert_eq!((mic.name.as_str(), mic.device_type.as_str(), mic.inputs.len()), ("Wave Mic 1", "commonWave", 1));
        // The captured mic was muted, at gain 0.575 of 0..40 (23 dB in Wave Link's own table).
        assert!(mic.inputs[0].muted);
        assert_eq!(mic.inputs[0].gain, Some(WlGain { value: Some(0.575), min: Some(0.0), max: Some(40.0), value_db: Some(23.0) }));
        // A third-party interface has a gain and no dB scale.
        let line = &devices[1].inputs[0];
        assert_eq!((devices[1].device_type.as_str(), line.muted), ("thirdParty", false));
        assert_eq!(line.gain, Some(WlGain { value: Some(1.0), min: Some(0.0), max: Some(1.0), value_db: None }));
    }

    #[test]
    fn reads_output_devices_with_their_mix() {
        let devices = output_devices_of(&captured(OUTPUTS));
        assert_eq!(devices.len(), 3);
        assert_eq!(devices[0].name, "Wave Mic 1");
        assert_eq!(
            devices[0].outputs[0],
            WlOutput {
                id: "{0.0.0.00000000}.{00000000-0000-4000-8000-0000000000a1}".into(),
                name: "Wave Mic 1".into(),
                muted: false,
                level: Some(50),
                mix_id: Some("PCM_IN_01_V_00_SD1".into())
            }
        );
        // An output playing no mix (mixId "") has none.
        assert_eq!((devices[1].outputs[0].mix_id.clone(), devices[1].outputs[0].level), (None, Some(100)));
    }

    #[test]
    fn reads_channels_with_their_apps_sends_and_db() {
        let channels = channels_of(&captured(CHANNELS));
        assert_eq!(
            channels.iter().map(|c| (c.name.as_str(), c.level)).collect::<Vec<_>>(),
            [("Wave Mic 1", 100), ("Voice", 50), ("Browser", 27), ("Music", 40), ("System", 47)]
        );
        let mic = &channels[0];
        assert_eq!((mic.kind.as_str(), mic.apps.len(), mic.mixes.len(), mic.level_db), ("Hardware", 0, 3, Some(0.0)));
        let browser = &channels[2];
        assert_eq!(browser.kind, "Software");
        assert_eq!(browser.apps.iter().map(|a| a.name.as_str()).collect::<Vec<_>>(), ["Browser A", "Browser B", "Browser C"]);
        assert_eq!(browser.mixes[0], WlRoute { id: "PCM_IN_01_V_00_SD1".into(), level: 100, muted: false, level_db: Some(0.0) });
        // The fader fit: -84 (1 - 0.27^0.245).
        assert!((browser.level_db.unwrap() - -84.0 * (1.0 - 0.27f64.powf(0.245))).abs() < 0.006);
    }

    #[test]
    fn reads_mixes_in_percent_with_the_master_in_db() {
        let mixes = mixes_of(&captured(MIXES));
        assert_eq!(
            mixes.iter().map(|m| (m.name.as_str(), m.level)).collect::<Vec<_>>(),
            [("MicMix", 52), ("Headphones", 100), ("Speakers", 100), ("Stream Mix", 100), ("Record Mix", 100)]
        );
        assert_eq!(mixes[0].level_db, Some(scale::round2(34.8 * 0.52f64.log10())));
        assert_eq!(mixes[1].level_db, Some(0.0));
    }

    #[test]
    fn tolerates_missing_and_malformed_parts() {
        let channels = channels_of(&json!({ "channels": [
            { "id": "c1", "name": "Music", "type": "Software", "level": 0.504, "isMuted": true, "mixes": [{ "id": "m1", "level": 1 }, { "level": 0.3 }] },
            { "name": "no id" },
            { "id": "c2" }
        ] }));
        assert_eq!(channels.len(), 2);
        assert_eq!((channels[0].level, channels[0].muted, channels[0].mixes.len()), (50, true, 1));
        assert_eq!((channels[1].level, channels[1].level_db, channels[1].mixes.len(), channels[1].apps.len()), (0, None, 0, 0));
        assert!(channels_of(&json!({})).is_empty() && mixes_of(&Value::Null).is_empty());
        assert!(input_devices_of(
            &json!({ "inputDevices": [{ "name": "no id" }, { "id": "d", "inputs": [{ "name": "x" }, { "id": "i", "gain": "bad" }] }] })
        )
        .iter()
        .all(|d| d.inputs.len() == 1 && d.inputs[0].gain.is_none()));
        assert!(output_devices_of(&json!({ "outputDevices": "bad" })).is_empty());
    }

    #[test]
    fn reads_the_meters_of_a_captured_tick() {
        let frames: Vec<Value> = serde_json::from_str(METERS).unwrap();
        let readings = meters_of(&frames[0]["params"]);
        let keys: Vec<String> = readings.iter().map(|r| r.kind.key(&r.id)).collect();
        assert_eq!(keys[0], "device:{0.0.0.00000000}.{00000000-0000-4000-8000-0000000000a1}");
        assert!(keys.contains(&"channel:PCM_OUT_00_V_04_SD3".to_string()) && keys.contains(&"mix:PCM_IN_01_V_04_SD3".to_string()));
        assert!(readings.iter().all(|r| r.left.is_some_and(|l| (0.0..=1.0).contains(&l)) && r.right.is_some()));
        // Through classify, as the connection gets it.
        let Incoming::Meters(via) = classify(&frames[0].to_string()) else { panic!("meters") };
        assert_eq!(via, readings);
    }

    #[test]
    fn keys_an_input_meter_by_its_sub_id_and_clamps_and_skips() {
        let readings = meters_of(&json!({
            "inputDevices": [
                { "id": "mic", "subId": "mic.1", "levelLeftPercentage": 0.1 },
                { "id": "line", "levelRightPercentage": 1.5 },
                { "levelLeftPercentage": 0.5 }
            ],
            "channels": [{ "id": "c", "levelLeftPercentage": -0.2, "levelRightPercentage": 0.4 }]
        }));
        let keys: Vec<String> = readings.iter().map(|r| r.kind.key(&r.id)).collect();
        assert_eq!(keys, ["channel:c", "input:mic.1", "input:line"]);
        assert_eq!((readings[0].left, readings[0].right), (Some(0.0), Some(0.4)));
        // A meter keyed by its sub id belongs to its device's id.
        assert_eq!((readings[1].owner.as_deref(), readings[2].owner.as_deref()), (Some("input:mic"), None));
        assert_eq!((readings[1].left, readings[1].right), (Some(0.1), None));
        assert_eq!(readings[2].right, Some(1.0));
        assert!(meters_of(&Value::Null).is_empty());
    }

    #[test]
    fn a_meter_notification_is_known_without_reading_it_and_a_response_never_is() {
        for text in [
            r#"{"jsonrpc":"2.0","method":"levelMeterChanged","params":{"channels":[]}}"#,
            "{
  \"jsonrpc\": \"2.0\",
  \"method\": \"levelMeterChanged\",
  \"params\": {}
}",
        ] {
            assert!(is_meter_notification(text), "{text}");
        }
        for text in [
            r#"{"jsonrpc":"2.0","id":9,"result":{"note":"levelMeterChanged"}}"#,
            r#"{"jsonrpc":"2.0","id":9,"method":"levelMeterChanged","result":{}}"#,
            r#"{"jsonrpc":"2.0","method":"channelChanged","params":{"x":"levelMeterChanged"}}"#,
            "not json",
        ] {
            assert!(!is_meter_notification(text), "{text}");
        }
    }

    #[test]
    fn builds_the_writes_elgatos_plugin_sends() {
        let channel = |mix: Option<&str>, level, muted| WlAct::Channel { id: "c".into(), mix: mix.map(String::from), level, muted };
        assert_eq!(writes_of(&channel(None, Some(50), None)), vec![("setChannel", json!({ "id": "c", "level": 0.5 }))]);
        assert_eq!(writes_of(&channel(None, None, Some(true))), vec![("setChannel", json!({ "id": "c", "isMuted": true }))]);
        assert_eq!(
            writes_of(&channel(Some("m"), Some(100), Some(false))),
            vec![
                ("setChannel", json!({ "id": "c", "mixes": [{ "id": "m", "level": 1.0 }] })),
                ("setChannel", json!({ "id": "c", "mixes": [{ "id": "m", "isMuted": false }] })),
            ]
        );
        assert_eq!(
            writes_of(&WlAct::Mix { id: "m".into(), level: Some(0), muted: None }),
            vec![("setMix", json!({ "id": "m", "level": 0.0 }))]
        );
        assert_eq!(
            writes_of(&WlAct::Mix { id: "m".into(), level: None, muted: Some(true) }),
            vec![("setMix", json!({ "id": "m", "isMuted": true }))]
        );
    }
}
