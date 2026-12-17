// The audio state kiosks read (GET /api/audio, /events/audio): Windows' own endpoints and per-app sessions, and Elgato
// Wave Link's channels, mixes and devices. Levels are whole percents (0-100); a dB is None for silence.

use serde::Serialize;

/// An output or input endpoint.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Dev {
    pub id: String,
    pub name: String,
    pub volume: u8,
    pub muted: bool,
    #[serde(rename = "default")]
    pub is_default: bool,
}

/// An app's audio: every session of one executable.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct App {
    /// The executable's name, lowercase (`discord.exe`).
    pub id: String,
    pub name: String,
    pub volume: u8,
    pub muted: bool,
    /// The output endpoint the app plays on.
    #[serde(rename = "deviceId")]
    pub device_id: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct WindowsState {
    pub available: bool,
    pub outputs: Vec<Dev>,
    pub inputs: Vec<Dev>,
    pub apps: Vec<App>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum WlStatus {
    /// Wave Link isn't there (no `ws-info.json`).
    Absent,
    /// It left its port and the first read isn't done: it doesn't answer yet, or not any more.
    Connecting,
    /// Its channels, mixes and devices have been read.
    Up,
}

/// A channel's level and mute on one mix.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct WlRoute {
    pub id: String,
    pub level: u8,
    pub muted: bool,
    /// The send's gain in dB.
    #[serde(rename = "levelDb")]
    pub level_db: Option<f64>,
}

/// An app Wave Link routes to a channel.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct WlApp {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct WlChannel {
    pub id: String,
    pub name: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub level: u8,
    pub muted: bool,
    /// The fader's gain in dB.
    #[serde(rename = "levelDb")]
    pub level_db: Option<f64>,
    pub mixes: Vec<WlRoute>,
    pub apps: Vec<WlApp>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct WlMix {
    pub id: String,
    pub name: String,
    pub level: u8,
    pub muted: bool,
    /// The master's gain in dB.
    #[serde(rename = "levelDb")]
    pub level_db: Option<f64>,
}

/// An input's gain: `value` between `min` and `max` as Wave Link keeps it, `valueDb` the gain in dB (a third-party interface has none).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct WlGain {
    pub value: Option<f64>,
    pub min: Option<f64>,
    pub max: Option<f64>,
    #[serde(rename = "valueDb")]
    pub value_db: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct WlInput {
    pub id: String,
    pub name: String,
    pub muted: bool,
    pub gain: Option<WlGain>,
}

/// A hardware input device (a Wave mic, an audio interface) and its inputs.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct WlInputDevice {
    pub id: String,
    pub name: String,
    #[serde(rename = "deviceType")]
    pub device_type: String,
    pub inputs: Vec<WlInput>,
}

/// An output of an output device: the mix it plays and its level and mute.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct WlOutput {
    pub id: String,
    pub name: String,
    pub muted: bool,
    pub level: Option<u8>,
    #[serde(rename = "mixId")]
    pub mix_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct WlOutputDevice {
    pub id: String,
    pub name: String,
    #[serde(rename = "deviceType")]
    pub device_type: String,
    pub outputs: Vec<WlOutput>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct WaveLinkState {
    pub status: WlStatus,
    #[serde(rename = "appVersion")]
    pub app_version: String,
    pub channels: Vec<WlChannel>,
    pub mixes: Vec<WlMix>,
    #[serde(rename = "inputDevices")]
    pub input_devices: Vec<WlInputDevice>,
    #[serde(rename = "outputDevices")]
    pub output_devices: Vec<WlOutputDevice>,
}

impl WaveLinkState {
    pub const fn new(status: WlStatus) -> Self {
        Self {
            status,
            app_version: String::new(),
            channels: Vec::new(),
            mixes: Vec::new(),
            input_devices: Vec::new(),
            output_devices: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct AudioState {
    pub windows: WindowsState,
    pub wavelink: WaveLinkState,
}
