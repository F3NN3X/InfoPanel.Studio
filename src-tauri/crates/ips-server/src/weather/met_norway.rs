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

use super::{condition_of, reading, text, Answer, Place, Readings, Weather, DAYS, FORECAST_MAX_BYTES, HOURS};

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

/// One place's forecast: asked with `known` (the last answer's `Last-Modified`) so MET can say nothing changed.
pub(super) async fn fetch(w: &Weather, place: &Place, known: Option<&str>) -> Result<Answer, String> {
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
            let body = serde_json::from_slice::<Value>(&fetched.body).map_err(|_| "the answer is not JSON".to_string())?;
            Ok(Answer::Fresh {
                readings: parse_forecast(&body, place.lat, place.lon, place.tz.as_deref())?,
                expires,
                last_modified: header("last-modified").map(str::to_string),
            })
        }
        status => Err(format!("HTTP {status}")),
    }
}

/// A MET symbol code (`lightrainshowers_day`) as the WMO code and words the widgets read. Day and night share them: `is_day` is
/// its own reading.
fn symbol(code: &str) -> (i64, &'static str) {
    let base = code.split('_').next().unwrap_or("");
    let (light, heavy, showers) = (base.starts_with("light"), base.starts_with("heavy"), base.contains("showers"));
    let wmo = if base.contains("thunder") {
        95
    } else if base.contains("sleet") {
        return (67, "Sleet");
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
            _ => -1,
        }
    };
    (wmo, condition_of(wmo))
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
    Some(Step { at, instant: data.get("instant")?, one: data.get("next_1_hours"), six: data.get("next_6_hours") })
}

/// A place's local offset from UTC in seconds at `unix`: by its zone, else by its longitude.
fn offset(zone: Option<&TimeZone>, lon: f64, unix: i64) -> i64 {
    match zone {
        Some(z) => i64::from(z.to_offset(jiff::Timestamp::from_second(unix).unwrap_or(jiff::Timestamp::UNIX_EPOCH)).seconds()),
        None => (lon / 15.0).round() as i64 * 3600,
    }
}

/// A forecast answer as readings by key under the place's prefix (the keys Open-Meteo's gives), or why it is not one.
pub fn parse_forecast(v: &Value, lat: f64, lon: f64, tz: Option<&str>) -> Result<Readings, String> {
    let series = v.pointer("/properties/timeseries").and_then(Value::as_array).ok_or("the answer has no forecast")?;
    let steps: Vec<Step> = series.iter().filter_map(step).collect();
    let now = steps.first().ok_or("the answer has no forecast")?;
    let temp = now.detail("air_temperature").ok_or("the answer has no temperature")?;
    let mut out = Readings::new();
    out.insert("temp".to_string(), reading(temp, "°C"));
    if let Some(x) = now.detail("relative_humidity") {
        out.insert("humidity".to_string(), reading(x, "%"));
    }
    if let Some(x) = now.detail("wind_speed") {
        out.insert("wind".to_string(), reading(x * 3.6, "km/h"));
    }
    if let Some(x) = amount(now.one) {
        out.insert("precip".to_string(), reading(x, "mm"));
    }
    out.insert("is_day".to_string(), reading(f64::from(u8::from(is_day(lat, lon, now.at))), ""));
    if let Some((code, words)) = now.symbol().map(symbol) {
        out.insert("code".to_string(), reading(code as f64, ""));
        out.insert("condition".to_string(), text(words));
    }
    let zone = tz.and_then(|name| TimeZone::get(name).ok());
    let off = |at: i64| offset(zone.as_ref(), lon, at);
    for (n, s) in steps.iter().take(HOURS).enumerate() {
        if let Some(t) = s.detail("air_temperature") {
            out.insert(format!("hourly.{n}.temp"), reading(t, "°C"));
        }
        if let Some((code, words)) = s.symbol().map(symbol) {
            out.insert(format!("hourly.{n}.code"), reading(code as f64, ""));
            out.insert(format!("hourly.{n}.condition"), text(words));
        }
        out.insert(format!("hourly.{n}.is_day"), reading(f64::from(u8::from(is_day(lat, lon, s.at))), ""));
        if let Some(p) = s.chance() {
            out.insert(format!("hourly.{n}.precip"), reading(p, "%"));
        }
        out.insert(format!("hourly.{n}.time"), text(&format!("{:02}:00", (s.at + off(s.at)).rem_euclid(86_400) / 3600)));
    }
    // days in the place's local time, in order; a six-hour block counts toward a day only when it ends within it
    let mut days: Vec<(i64, Vec<&Step>)> = Vec::new();
    for s in &steps {
        let day = (s.at + off(s.at)).div_euclid(86_400);
        match days.last_mut() {
            Some((d, list)) if *d == day => list.push(s),
            _ => days.push((day, vec![s])),
        }
    }
    for (n, (_, list)) in days.iter().take(DAYS).enumerate() {
        let local = |s: &Step| (s.at + off(s.at)).rem_euclid(86_400);
        let whole = |s: &Step| local(s) + 6 * 3600 <= 86_400;
        let temps = list.iter().filter_map(|s| s.detail("air_temperature"));
        let spans = list.iter().filter(|s| whole(s)).filter_map(|s| s.six).flat_map(|b| {
            ["air_temperature_max", "air_temperature_min"].map(|k| b.pointer(&format!("/details/{k}")).and_then(Value::as_f64))
        });
        let all: Vec<f64> = temps.chain(spans.flatten()).collect();
        let (high, low) = (all.iter().copied().fold(f64::NAN, f64::max), all.iter().copied().fold(f64::NAN, f64::min));
        if all.is_empty() {
            continue;
        }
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
        if let Some((code, words)) =
            noon.and_then(|s| [s.six, s.one].into_iter().flatten().find_map(|b| b.pointer("/summary/symbol_code")?.as_str())).map(symbol)
        {
            out.insert(format!("daily.{n}.code"), reading(code as f64, ""));
            out.insert(format!("daily.{n}.condition"), text(words));
        }
    }
    Ok(out)
}

#[cfg(test)]
#[path = "met_norway_tests.rs"]
mod tests;
