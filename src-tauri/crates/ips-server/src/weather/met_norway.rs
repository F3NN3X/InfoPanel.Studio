// MET Norway (api.met.no, the Yr data) as a weather provider: its `locationforecast/2.0/complete` answer as the same readings
// Open-Meteo's gives (weather.rs), its symbol codes mapped onto the WMO codes and words the widgets read, and the manners its terms
// ask for: an identifying `User-Agent`, coordinates cut to four decimals (more is a 403), `If-Modified-Since` with the last
// `Last-Modified`, and no new request before `Expires` (a 304 keeps the readings held). The data is CC BY 4.0 and wants a credit,
// "Data from MET Norway".
//
// Differences from Open-Meteo, handled here so the widgets need not care: the answer has no time zone, so a place's local day is
// worked out from the IANA zone the place was stored with (its search hit's `timezone`, daylight saving included), else from its
// longitude (15 degrees an hour, no daylight saving), and whether it is day from the sun's position;
// the hours are `next_1_hours` where the answer has them and `next_6_hours` beyond; there is no apparent temperature, so `feels`
// is left out; the chance of rain per hour is MET's `probability_of_precipitation` when it sends one; wind is m/s there, km/h here.

use jiff::tz::TimeZone;
use serde_json::Value;

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use super::{condition_of, reading, text, Answer, Place, Readings, Weather, DAYS, FORECAST_MAX_BYTES, HOURS};

/// MET marks a retired product with a 203; it is logged once, not every fetch.
static DEPRECATED_SAID: AtomicBool = AtomicBool::new(false);

fn user_agent() -> String {
    format!("InfoPanel.Studio/{} https://github.com/F3NN3X/InfoPanel.Studio", crate::env::version())
}

/// A coordinate cut (not rounded) to four decimals; the nudge keeps `59.91` from reading as `59.9099`.
fn four(x: f64) -> f64 {
    (x * 10_000.0 + x.signum() * 1e-6).trunc() / 10_000.0
}

fn forecast_url(base: &url::Url, place: &Place) -> url::Url {
    let mut url = base.clone();
    url.query_pairs_mut().append_pair("lat", &format!("{:.4}", four(place.lat))).append_pair("lon", &format!("{:.4}", four(place.lon)));
    url
}

/// An HTTP date (`Expires`) as ms since the epoch.
fn http_date(value: Option<&str>) -> Option<i64> {
    jiff::fmt::rfc2822::parse(value?).ok().map(|at| at.timestamp().as_millisecond())
}

/// `Retry-After`: seconds, or an HTTP date, as how long to wait from `now` (ms).
fn retry_after(value: Option<&str>, now: i64) -> Option<Duration> {
    let value = value?.trim();
    let ms =
        value.parse::<u64>().ok().map(|s| s.saturating_mul(1000)).or_else(|| http_date(Some(value)).map(|at| (at - now).max(0) as u64))?;
    Some(Duration::from_millis(ms))
}

/// One place's forecast: asked with `known` (the last answer's `Last-Modified`) so MET can say nothing changed.
pub(super) async fn fetch(w: &Weather, place: &Place, known: Option<&str>, now: i64) -> Result<Answer, String> {
    let url = forecast_url(&w.endpoints.met_forecast, place);
    let ua = user_agent();
    let mut headers = vec![("Accept", "application/json"), ("User-Agent", ua.as_str())];
    if let Some(since) = known {
        headers.push(("If-Modified-Since", since));
    }
    let fetched = w.get_raw(&url, &w.endpoints.met_hosts, &headers, FORECAST_MAX_BYTES).await?;
    let header = |name: &str| fetched.headers.get(name).and_then(|v| v.to_str().ok());
    let expires = http_date(header("expires"));
    match fetched.status {
        304 if known.is_some() => Ok(Answer::Unchanged { expires }),
        200..=299 => {
            if fetched.status == 203 && !DEPRECATED_SAID.swap(true, Ordering::Relaxed) {
                log::warn!(target: "server", "MET Norway says the locationforecast product is deprecated (203); it still answers");
            }
            let body = serde_json::from_slice::<Value>(&fetched.body).map_err(|_| "the answer is not JSON".to_string())?;
            let (readings, _) = parse_forecast(&body, place.lat, place.lon, place.tz.as_deref(), now / 1000, None)?;
            Ok(Answer::Fresh { readings, expires, last_modified: header("last-modified").map(str::to_string), held: Some(body) })
        }
        status @ (429 | 503) => {
            Ok(Answer::Refused { message: format!("HTTP {status}"), retry_after: retry_after(header("retry-after"), now) })
        }
        403 => Err("HTTP 403: MET Norway refused the request (its terms want valid coordinates and an identifying User-Agent)".into()),
        status => Err(format!("HTTP {status}")),
    }
}

/// A MET symbol code (`lightrainshowers_day`) as the WMO code and words the widgets read, or none for a symbol this does not know.
/// Day and night share them: `is_day` is its own reading.
fn symbol(code: &str) -> Option<(i64, &'static str)> {
    let base = code.split('_').next().unwrap_or("");
    let (light, heavy, showers) = (base.starts_with("light"), base.starts_with("heavy"), base.contains("showers"));
    let wmo = if base.contains("thunder") {
        95
    } else if base.contains("sleet") {
        68
    } else if base.contains("snow") {
        match (showers, light, heavy) {
            (true, ..) => 85,
            (_, true, _) => 71,
            (_, _, true) => 75,
            _ => 73,
        }
    } else if base.contains("rain") {
        match (showers, light, heavy) {
            (true, _, true) => 82,
            (true, ..) => 80,
            (_, true, _) => 61,
            (_, _, true) => 65,
            _ => 63,
        }
    } else {
        match base {
            "clearsky" => 0,
            "fair" => 1,
            "partlycloudy" => 2,
            "cloudy" => 3,
            "fog" => 45,
            _ => return None,
        }
    };
    Some((wmo, condition_of(wmo)))
}

/// Whether the sun is up (its centre above -0.833 degrees: the horizon with refraction) at `lat`, `lon` at `unix` seconds. NOAA's
/// low-precision solar position, good to a minute or two, which an hourly forecast does not notice.
fn is_day(lat: f64, lon: f64, unix: i64) -> bool {
    let d = unix as f64 / 86_400.0 + 2_440_587.5 - 2_451_545.0;
    let g = (357.529 + 0.985_600_28 * d).to_radians();
    let longitude = (280.459 + 0.985_647_36 * d + 1.915 * g.sin() + 0.02 * (2.0 * g).sin()).to_radians();
    let tilt = (23.439 - 0.000_000_36 * d).to_radians();
    let declination = (tilt.sin() * longitude.sin()).asin();
    let ascension = (tilt.cos() * longitude.sin()).atan2(longitude.cos());
    let hour_angle = ((280.460_618_37 + 360.985_647_366_29 * d + lon).to_radians()) - ascension;
    let (phi, h) = (lat.to_radians(), hour_angle);
    let altitude = (phi.sin() * declination.sin() + phi.cos() * declination.cos() * h.cos()).asin();
    altitude.to_degrees() > -0.833
}

/// One entry of the answer's time series.
struct Step<'a> {
    /// Unix seconds.
    at: i64,
    /// Seconds the entry stands for: to the next entry (the series goes from hourly to six-hourly), an hour for the last.
    len: i64,
    instant: &'a Value,
    one: Option<&'a Value>,
    six: Option<&'a Value>,
}

impl Step<'_> {
    fn detail(&self, key: &str) -> Option<f64> {
        self.instant.get("details")?.get(key)?.as_f64()
    }

    /// The symbol code of the hour, else of the six hours it starts.
    fn symbol(&self) -> Option<&str> {
        [self.one, self.six].into_iter().flatten().find_map(|b| b.pointer("/summary/symbol_code")?.as_str())
    }

    fn chance(&self) -> Option<f64> {
        [self.one, self.six].into_iter().flatten().find_map(|b| b.pointer("/details/probability_of_precipitation")?.as_f64())
    }
}

fn amount(block: Option<&Value>) -> Option<f64> {
    block?.pointer("/details/precipitation_amount")?.as_f64()
}

fn step(entry: &Value) -> Option<Step<'_>> {
    let at = entry.get("time")?.as_str()?.parse::<jiff::Timestamp>().ok()?.as_second();
    let data = entry.get("data")?;
    Some(Step { at, len: 3600, instant: data.get("instant")?, one: data.get("next_1_hours"), six: data.get("next_6_hours") })
}

/// A place's local offset from UTC in seconds at `unix`: by its zone, else by its longitude.
fn offset(zone: Option<&TimeZone>, lon: f64, unix: i64) -> i64 {
    match zone {
        Some(z) => i64::from(z.to_offset(jiff::Timestamp::from_second(unix).unwrap_or(jiff::Timestamp::UNIX_EPOCH)).seconds()),
        None => (lon / 15.0).round() as i64 * 3600,
    }
}

/// The high and low of one local day over the hours seen so far (`day` is the local day number).
#[derive(Clone, Debug, PartialEq)]
pub(super) struct Extremes {
    day: i64,
    high: f64,
    low: f64,
}

/// A forecast answer as readings by key under the place's prefix (the keys Open-Meteo's gives), or why it is not one; `now` is unix
/// seconds. The hours and the current values are those from the hour `now` is in on, so an answer held for a while still reads right.
/// Day 0 is the local day `now` is in. An answer starts at the hour it was made, so the hours of that day already past are not in it:
/// `earlier` (the day's extremes from the answers before, returned here for the next call) carries them. A place whose first answer of
/// the day comes late has nothing earlier to carry, and its high and low cover the rest of the day only.
pub(super) fn parse_forecast(
    v: &Value,
    lat: f64,
    lon: f64,
    tz: Option<&str>,
    now: i64,
    earlier: Option<&Extremes>,
) -> Result<(Readings, Option<Extremes>), String> {
    let series = v.pointer("/properties/timeseries").and_then(Value::as_array).ok_or("the answer has no forecast")?;
    let mut all: Vec<Step> = series.iter().filter_map(step).collect();
    for k in 1..all.len() {
        all[k - 1].len = (all[k].at - all[k - 1].at).max(1);
    }
    let steps: Vec<&Step> = all.iter().filter(|s| s.at + 3600 > now).collect();
    let cur = *steps.first().ok_or("the answer has no forecast")?;
    let temp = cur.detail("air_temperature").ok_or("the answer has no temperature")?;
    let mut out = Readings::new();
    out.insert("temp".to_string(), reading(temp, "°C"));
    if let Some(x) = cur.detail("relative_humidity") {
        out.insert("humidity".to_string(), reading(x, "%"));
    }
    if let Some(x) = cur.detail("wind_speed") {
        out.insert("wind".to_string(), reading(x * 3.6, "km/h"));
    }
    if let Some(x) = cur.detail("wind_from_direction") {
        out.insert("wind_deg".to_string(), reading(x, "°"));
    }
    if let Some(x) = cur.detail("wind_speed_of_gust") {
        out.insert("gust".to_string(), reading(x * 3.6, "km/h"));
    }
    if let Some(x) = cur.detail("air_pressure_at_sea_level") {
        out.insert("pressure".to_string(), reading(x, "hPa"));
    }
    if let Some(x) = cur.detail("cloud_area_fraction") {
        out.insert("clouds".to_string(), reading(x, "%"));
    }
    if let Some(x) = amount(cur.one) {
        out.insert("precip".to_string(), reading(x, "mm"));
    }
    out.insert("is_day".to_string(), reading(f64::from(u8::from(is_day(lat, lon, cur.at))), ""));
    if let Some((code, words)) = cur.symbol().and_then(symbol) {
        out.insert("code".to_string(), reading(code as f64, ""));
        out.insert("condition".to_string(), text(words));
    }
    let zone = tz.and_then(|name| TimeZone::get(name).ok());
    let off = |at: i64| offset(zone.as_ref(), lon, at);
    for (n, s) in steps.iter().take(HOURS).enumerate() {
        if let Some(t) = s.detail("air_temperature") {
            out.insert(format!("hourly.{n}.temp"), reading(t, "°C"));
        }
        if let Some((code, words)) = s.symbol().and_then(symbol) {
            out.insert(format!("hourly.{n}.code"), reading(code as f64, ""));
            out.insert(format!("hourly.{n}.condition"), text(words));
        }
        out.insert(format!("hourly.{n}.is_day"), reading(f64::from(u8::from(is_day(lat, lon, s.at))), ""));
        if let Some(p) = s.chance() {
            out.insert(format!("hourly.{n}.precip"), reading(p, "%"));
        }
        out.insert(format!("hourly.{n}.time"), text(&format!("{:02}:00", (s.at + off(s.at)).rem_euclid(86_400) / 3600)));
    }
    // days in the place's local time, in order, from today; the entries before the current hour still count toward today's extremes.
    // A six-hour block counts toward a day only when it ends within it.
    let today = (now + off(now)).div_euclid(86_400);
    let mut days: Vec<(i64, Vec<&Step>)> = Vec::new();
    for s in &all {
        let day = (s.at + off(s.at)).div_euclid(86_400);
        if day < today {
            continue;
        }
        match days.last_mut() {
            Some((d, list)) if *d == day => list.push(s),
            _ => days.push((day, vec![s])),
        }
    }
    let mut kept = None;
    for (n, (day, list)) in days.iter().take(DAYS).enumerate() {
        let local = |s: &Step| (s.at + off(s.at)).rem_euclid(86_400);
        let whole = |s: &Step| local(s) + 6 * 3600 <= 86_400;
        // the temperatures of the entries `instant` takes and of the whole six-hour blocks `block` takes
        let temps_of = |instant: &dyn Fn(&Step) -> bool, block: &dyn Fn(&Step) -> bool| -> Vec<f64> {
            let at = list.iter().filter(|s| instant(s)).filter_map(|s| s.detail("air_temperature"));
            let spans = list.iter().filter(|s| whole(s) && block(s)).filter_map(|s| s.six).flat_map(|b| {
                ["air_temperature_max", "air_temperature_min"].map(|k| b.pointer(&format!("/details/{k}")).and_then(Value::as_f64))
            });
            at.chain(spans.flatten()).collect()
        };
        let mut seen = temps_of(&|_| true, &|_| true);
        if n == 0 {
            // what to carry to the next answer is only what is past (the entry and, for a block, its six hours over): a forecast hour
            // is the newest answer's to say, so a revised afternoon replaces the one before it
            let mut past = temps_of(&|s| s.at + s.len <= now, &|s| s.at + 6 * 3600 <= now);
            past.extend(earlier.filter(|e| e.day == *day).into_iter().flat_map(|e| [e.high, e.low]));
            if !past.is_empty() {
                kept = Some(Extremes {
                    day: *day,
                    high: past.iter().copied().fold(f64::NAN, f64::max),
                    low: past.iter().copied().fold(f64::NAN, f64::min),
                });
            }
            seen.extend(past);
        }
        if seen.is_empty() {
            continue;
        }
        let (high, low) = (seen.iter().copied().fold(f64::NAN, f64::max), seen.iter().copied().fold(f64::NAN, f64::min));
        out.insert(format!("daily.{n}.high"), reading(high, "°C"));
        out.insert(format!("daily.{n}.low"), reading(low, "°C"));
        if n == 0 {
            out.insert("high".to_string(), reading(high, "°C"));
            out.insert("low".to_string(), reading(low, "°C"));
        }
        let rain: Vec<f64> =
            list.iter().filter_map(|s| amount(s.one).or_else(|| amount(s.six).filter(|_| s.one.is_none() && whole(s)))).collect();
        if !rain.is_empty() {
            out.insert(format!("daily.{n}.precip"), reading(rain.iter().sum(), "mm"));
        }
        // the day's weather: the six hours from the entry nearest noon
        let noon = list.iter().filter(|s| s.symbol().is_some()).min_by_key(|s| (local(s) - 12 * 3600).abs());
        if let Some((code, words)) = noon
            .and_then(|s| [s.six, s.one].into_iter().flatten().find_map(|b| b.pointer("/summary/symbol_code")?.as_str()))
            .and_then(symbol)
        {
            out.insert(format!("daily.{n}.code"), reading(code as f64, ""));
            out.insert(format!("daily.{n}.condition"), text(words));
        }
    }
    Ok((out, kept))
}

#[cfg(test)]
#[path = "met_norway_tests.rs"]
mod tests;
