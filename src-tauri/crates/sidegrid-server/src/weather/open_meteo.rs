// Open-Meteo as a weather provider (keyless, CC BY 4.0): its forecast query, its WMO weather codes in the words the widgets'
// icons read, and its answer as readings. The reading keys are the contract every provider fills (weather.rs); the other
// provider (met_norway.rs) maps onto the same codes and words.

use std::collections::BTreeMap;

use serde_json::Value;

use super::{reading, text, Place, DAYS, HOURS};

/// The words for a WMO weather code (Open-Meteo's `weather_code`), in the words the widgets' icons read.
pub fn condition_of(code: i64) -> &'static str {
    match code {
        0 => "Clear",
        1 => "Mainly clear",
        2 => "Partly cloudy",
        3 => "Overcast",
        45 | 48 => "Fog",
        51 | 53 | 55 => "Drizzle",
        56 | 57 => "Freezing drizzle",
        61 => "Light rain",
        63 => "Rain",
        65 => "Heavy rain",
        66 | 67 => "Freezing rain",
        // not Open-Meteo's own: the code MET Norway's sleet maps to (WMO 68 and 69 are rain and snow mixed)
        68 | 69 => "Sleet",
        71 => "Light snow",
        73 => "Snow",
        75 => "Heavy snow",
        77 => "Snow grains",
        80 | 81 => "Rain showers",
        82 => "Heavy rain showers",
        85 | 86 => "Snow showers",
        95 => "Thunderstorm",
        96 | 99 => "Thunderstorm with hail",
        _ => "Unknown",
    }
}

/// A forecast answer as readings by key under the place's prefix (`temp`, `hourly.0.temp`, ...), or why it is not one.
pub fn parse_forecast(v: &Value) -> Result<BTreeMap<String, Value>, String> {
    let current = v.get("current").filter(|c| c.is_object()).ok_or("the answer has no current conditions")?;
    let num = |o: &Value, k: &str| o.get(k).and_then(Value::as_f64);
    let temp = num(current, "temperature_2m").ok_or("the answer has no temperature")?;
    let mut out = BTreeMap::new();
    out.insert("temp".to_string(), reading(temp, "°C"));
    for (key, field, unit) in [
        ("feels", "apparent_temperature", "°C"),
        ("humidity", "relative_humidity_2m", "%"),
        ("wind", "wind_speed_10m", "km/h"),
        ("wind_deg", "wind_direction_10m", "°"),
        ("gust", "wind_gusts_10m", "km/h"),
        ("pressure", "pressure_msl", "hPa"),
        ("clouds", "cloud_cover", "%"),
        ("precip", "precipitation", "mm"),
        ("is_day", "is_day", ""),
    ] {
        if let Some(x) = num(current, field) {
            out.insert(key.to_string(), reading(x, unit));
        }
    }
    if let Some(code) = num(current, "weather_code") {
        out.insert("code".to_string(), reading(code, ""));
        out.insert("condition".to_string(), text(condition_of(code as i64)));
    }
    let series = |block: &str, field: &str| -> Vec<Option<f64>> {
        v.get(block).and_then(|b| b.get(field)).and_then(Value::as_array).map_or_else(Vec::new, |a| a.iter().map(Value::as_f64).collect())
    };
    let offset = num(v, "utc_offset_seconds").unwrap_or(0.0) as i64;
    let (times, temps, codes, chances, days) = (
        series("hourly", "time"),
        series("hourly", "temperature_2m"),
        series("hourly", "weather_code"),
        series("hourly", "precipitation_probability"),
        series("hourly", "is_day"),
    );
    for n in 0..temps.len().min(HOURS) {
        let at = |list: &[Option<f64>]| list.get(n).copied().flatten();
        if let Some(t) = at(&temps) {
            out.insert(format!("hourly.{n}.temp"), reading(t, "°C"));
        }
        if let Some(c) = at(&codes) {
            out.insert(format!("hourly.{n}.code"), reading(c, ""));
            out.insert(format!("hourly.{n}.condition"), text(condition_of(c as i64)));
        }
        if let Some(d) = at(&days) {
            out.insert(format!("hourly.{n}.is_day"), reading(d, ""));
        }
        if let Some(p) = at(&chances) {
            out.insert(format!("hourly.{n}.precip"), reading(p, "%"));
        }
        if let Some(t) = at(&times) {
            out.insert(format!("hourly.{n}.time"), text(&format!("{:02}:00", ((t as i64 + offset).rem_euclid(86_400)) / 3600)));
        }
    }
    let (highs, lows, day_codes, day_rain) = (
        series("daily", "temperature_2m_max"),
        series("daily", "temperature_2m_min"),
        series("daily", "weather_code"),
        series("daily", "precipitation_sum"),
    );
    for n in 0..highs.len().min(DAYS) {
        let at = |list: &[Option<f64>]| list.get(n).copied().flatten();
        if let Some(x) = at(&day_rain) {
            out.insert(format!("daily.{n}.precip"), reading(x, "mm"));
        }
        for (key, value, unit) in [("high", at(&highs), "°C"), ("low", at(&lows), "°C"), ("code", at(&day_codes), "")] {
            if let Some(x) = value {
                out.insert(format!("daily.{n}.{key}"), reading(x, unit));
                if n == 0 && key != "code" {
                    out.insert(key.to_string(), reading(x, unit));
                }
            }
        }
        if let Some(c) = at(&day_codes) {
            out.insert(format!("daily.{n}.condition"), text(condition_of(c as i64)));
        }
    }
    Ok(out)
}

/// The forecast query for a place: its rounded coordinates, the current conditions, 24 hours and 7 days, in the place's time zone.
pub(super) fn forecast_url(base: &url::Url, place: &Place) -> url::Url {
    let mut url = base.clone();
    url.query_pairs_mut()
        .append_pair("latitude", &format!("{:.2}", place.lat))
        .append_pair("longitude", &format!("{:.2}", place.lon))
        .append_pair(
            "current",
            "temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,pressure_msl,cloud_cover,is_day,precipitation",
        )
        .append_pair("hourly", "temperature_2m,weather_code,precipitation_probability,is_day")
        .append_pair("daily", "temperature_2m_max,temperature_2m_min,weather_code,precipitation_sum")
        .append_pair("timezone", "auto")
        .append_pair("forecast_hours", &HOURS.to_string())
        .append_pair("forecast_days", &DAYS.to_string())
        .append_pair("timeformat", "unixtime");
    url
}
