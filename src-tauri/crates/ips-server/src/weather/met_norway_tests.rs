// MET Norway as a provider: its answer as readings (hours, days across a local midnight, symbols, a missing `next_1_hours`), the
// manners its terms ask for (User-Agent, coordinates cut to four decimals, Expires, If-Modified-Since and a 304), and the choice of
// provider per place. Every fetch goes to a local fake (`Fake`); nothing here reaches the network.

use std::sync::{Arc, Mutex};

use serde_json::json;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

use super::*;
use crate::weather::{place_of, place_with, referenced_places, Endpoints, Limits, Provider, Weather, PREFIX};

const MIN: i64 = 60_000;
const LAST_MODIFIED: &str = "Tue, 01 Dec 2026 21:30:00 GMT";

fn entry(time: &str, temp: f64, one: Option<Value>, six: Option<Value>) -> Value {
    let mut data = json!({ "instant": { "details": { "air_temperature": temp, "relative_humidity": 90.0, "wind_speed": 5.0, "wind_from_direction": 180.0, "wind_speed_of_gust": 8.0, "air_pressure_at_sea_level": 1012.5, "cloud_area_fraction": 62.5 } } });
    if let Some(b) = one {
        data["next_1_hours"] = b;
    }
    if let Some(b) = six {
        data["next_6_hours"] = b;
    }
    json!({ "time": time, "data": data })
}

fn block(symbol: &str, amount: f64, extra: Value) -> Value {
    let mut b = json!({ "summary": { "symbol_code": symbol }, "details": { "precipitation_amount": amount } });
    for (k, v) in extra.as_object().into_iter().flatten() {
        b["details"][k] = v.clone();
    }
    b
}

/// A cut-down answer for Oslo (an hour ahead of UTC by longitude): two evening hours, one with no `next_1_hours`, then 6-hourly.
fn body() -> Value {
    json!({ "properties": { "timeseries": [
        entry("2026-12-01T21:00:00Z", 2.0, Some(block("lightrain_night", 0.4, json!({ "probability_of_precipitation": 60.0 }))), Some(block("rain", 2.0, json!({ "air_temperature_max": 3.0, "air_temperature_min": 1.0 })))),
        entry("2026-12-01T22:00:00Z", 1.5, Some(block("cloudy", 0.1, json!({}))), Some(block("cloudy", 0.1, json!({ "air_temperature_max": 9.0, "air_temperature_min": -9.0 })))),
        entry("2026-12-01T23:00:00Z", 1.0, None, Some(block("snow", 1.5, json!({ "air_temperature_max": 1.2, "air_temperature_min": -2.0, "probability_of_precipitation": 30.0 })))),
        entry("2026-12-02T00:00:00Z", 0.5, Some(block("partlycloudy_night", 0.0, json!({}))), None),
        entry("2026-12-02T06:00:00Z", -1.0, None, Some(block("fair_day", 0.0, json!({ "air_temperature_max": 3.0, "air_temperature_min": -1.0 })))),
        entry("2026-12-02T12:00:00Z", 4.0, None, Some(block("heavyrainshowersandthunder_day", 5.0, json!({ "air_temperature_max": 5.0, "air_temperature_min": 3.0 })))),
    ] } })
}

/// An answer as readings at the epoch (every hour is still to come), with nothing carried from before.
fn parse(v: &Value, lat: f64, lon: f64, tz: Option<&str>) -> Result<Readings, String> {
    parse_forecast(v, lat, lon, tz, 0, None).map(|r| r.0)
}

fn ms(at: &str) -> i64 {
    at.parse::<jiff::Timestamp>().unwrap().as_millisecond()
}

/// Hourly entries from `from` (UTC), one per temperature.
fn series(from: &str, temps: &[f64]) -> Value {
    let start = from.parse::<jiff::Timestamp>().unwrap();
    let list: Vec<Value> = temps
        .iter()
        .enumerate()
        .map(|(k, t)| {
            entry(&(start + jiff::SignedDuration::from_hours(k as i64)).to_string(), *t, Some(block("cloudy", 0.0, json!({}))), None)
        })
        .collect();
    json!({ "properties": { "timeseries": list } })
}

fn value(r: &Readings, key: &str) -> f64 {
    r[key]["value"].as_f64().unwrap_or(f64::NAN)
}

fn words<'a>(r: &'a Readings, key: &str) -> &'a str {
    r[key]["text"].as_str().unwrap_or("")
}

#[test]
fn reads_the_hours_the_current_conditions_and_the_symbols() {
    let r = parse(&body(), 59.91, 10.75, None).unwrap();
    assert_eq!((value(&r, "temp"), value(&r, "humidity"), value(&r, "wind"), value(&r, "precip")), (2.0, 90.0, 18.0, 0.4), "wind in km/h");
    assert_eq!((value(&r, "wind_deg"), value(&r, "gust")), (180.0, 28.8), "wind_deg in °, the gust m/s turned km/h");
    assert_eq!((value(&r, "pressure"), value(&r, "clouds")), (1012.5, 62.5));
    assert_eq!((value(&r, "code"), words(&r, "condition"), value(&r, "is_day")), (61.0, "Light rain", 0.0));
    assert!(!r.contains_key("feels"), "MET has no apparent temperature");
    assert_eq!((words(&r, "hourly.0.time"), words(&r, "hourly.2.time")), ("22:00", "00:00"), "local time by longitude");
    assert_eq!(value(&r, "hourly.0.precip"), 60.0);
    // no next_1_hours: the symbol and the chance of rain come from next_6_hours
    assert_eq!((words(&r, "hourly.2.condition"), value(&r, "hourly.2.precip")), ("Snow", 30.0));
    assert!(!r.contains_key("hourly.3.precip"), "no chance sent, none made up");
    assert_eq!((value(&r, "hourly.4.is_day"), value(&r, "hourly.5.is_day")), (0.0, 1.0), "Oslo: dark at 07:00, light at 13:00 in December");
    assert!(!r.contains_key("hourly.6.temp"));
}

#[test]
fn a_day_is_the_places_local_day_not_the_utc_one() {
    let r = parse(&body(), 59.91, 10.75, None).unwrap();
    // 22:00 and 23:00 UTC on the 1st are 23:00 and 00:00 local: the second belongs to the 2nd
    assert_eq!(
        (value(&r, "daily.0.high"), value(&r, "daily.0.low")),
        (2.0, 1.5),
        "a six-hour block spilling into the next day is not counted"
    );
    assert_eq!((value(&r, "high"), value(&r, "low")), (2.0, 1.5), "today's");
    assert_eq!(value(&r, "daily.0.precip"), 0.5);
    assert_eq!(words(&r, "daily.0.condition"), "Rain");
    assert_eq!((value(&r, "daily.1.high"), value(&r, "daily.1.low")), (5.0, -2.0), "instants and whole six-hour blocks");
    assert_eq!(value(&r, "daily.1.precip"), 6.5, "hours where there are hours, six-hour sums where there are not");
    assert_eq!((words(&r, "daily.1.condition"), value(&r, "daily.1.code")), ("Thunderstorm", 95.0), "the entry nearest noon");
    assert!(!r.contains_key("daily.2.high"));
}

#[test]
fn an_answer_with_no_forecast_or_temperature_is_an_error() {
    assert_eq!(parse(&json!({}), 0.0, 0.0, None), Err("the answer has no forecast".into()));
    assert_eq!(parse(&json!({ "properties": { "timeseries": [] } }), 0.0, 0.0, None), Err("the answer has no forecast".into()));
    let no_temp = json!({ "properties": { "timeseries": [{ "time": "2026-12-01T21:00:00Z", "data": { "instant": { "details": {} } } }] } });
    assert_eq!(parse(&no_temp, 0.0, 0.0, None), Err("the answer has no temperature".into()));
}

#[test]
fn symbols_map_onto_the_widgets_codes_day_or_night() {
    for (code, wmo, words) in [
        ("clearsky_day", 0, "Clear"),
        ("clearsky_night", 0, "Clear"),
        ("fair_polartwilight", 1, "Mainly clear"),
        ("partlycloudy_night", 2, "Partly cloudy"),
        ("cloudy", 3, "Overcast"),
        ("fog", 45, "Fog"),
        ("lightrain", 61, "Light rain"),
        ("rain", 63, "Rain"),
        ("heavyrain", 65, "Heavy rain"),
        ("lightrainshowers_day", 80, "Rain showers"),
        ("heavyrainshowers_night", 82, "Heavy rain showers"),
        ("lightsleet", 68, "Sleet"),
        ("heavysleetshowers_day", 68, "Sleet"),
        ("lightsnow", 71, "Light snow"),
        ("snow", 73, "Snow"),
        ("heavysnow", 75, "Heavy snow"),
        ("snowshowers_night", 85, "Snow showers"),
        ("rainandthunder", 95, "Thunderstorm"),
        ("heavysnowshowersandthunder_day", 95, "Thunderstorm"),
    ] {
        assert_eq!(symbol(code), Some((wmo, words)), "{code}");
        assert_eq!(condition_of(wmo), words, "{code}: the code and the words agree");
    }
    assert_eq!(symbol("somethingnew"), None);
}

#[test]
fn the_sun_is_worked_out_for_the_place() {
    let at = |s: &str| s.parse::<jiff::Timestamp>().unwrap().as_second();
    assert!(is_day(59.91, 10.75, at("2026-06-21T10:00:00Z")) && !is_day(59.91, 10.75, at("2026-06-21T23:30:00Z")), "Oslo at midsummer");
    assert!(is_day(69.65, 18.96, at("2026-06-21T22:00:00Z")), "Tromso, the midnight sun");
    assert!(!is_day(69.65, 18.96, at("2026-12-21T11:00:00Z")), "Tromso, the polar night at noon");
    assert!(is_day(-33.87, 151.21, at("2026-12-21T01:00:00Z")), "Sydney, a summer morning");
}

#[test]
fn coordinates_are_cut_to_four_decimals_not_rounded() {
    assert_eq!(format!("{:.4}", four(59.912_39)), "59.9123");
    assert_eq!(format!("{:.4}", four(-10.987_69)), "-10.9876");
    assert_eq!(format!("{:.4}", four(59.91)), "59.9100", "a two-decimal place is not nudged down");
    let base = url::Url::parse("https://api.met.no/weatherapi/locationforecast/2.0/complete").unwrap();
    let url = forecast_url(&base, &place_with(59.9139, -10.7522, Provider::MetNorway).unwrap());
    assert_eq!(url.query(), Some("lat=59.9100&lon=-10.7500"));
}

#[test]
fn an_http_date_is_read_and_a_bad_one_is_none() {
    assert_eq!(http_date(Some("Thu, 01 Jan 1970 00:20:00 GMT")), Some(20 * MIN));
    assert_eq!(http_date(Some("tomorrow")), None);
    assert_eq!(http_date(None), None);
}

/// A local stand-in for api.met.no: records every request, answers 200 with `Expires` and `Last-Modified`, or 304 when it is sent
/// the `Last-Modified` back; fails while `fail` is set.
struct Fake {
    base: String,
    heads: Arc<Mutex<Vec<String>>>,
    /// The `Expires` it sends next (an HTTP date).
    expires: Arc<Mutex<String>>,
    fail: Arc<std::sync::atomic::AtomicBool>,
    /// A status to answer with instead (and its extra header lines); 203 still carries the answer.
    special: Arc<Mutex<Option<(u16, String)>>>,
    /// The MET answer it gives.
    met_body: Arc<Mutex<Value>>,
}

impl Fake {
    fn heads(&self) -> Vec<String> {
        self.heads.lock().unwrap().clone()
    }

    fn count(&self, needle: &str) -> usize {
        self.heads().iter().filter(|h| h.contains(needle)).count()
    }

    fn expires_in(&self, ms: i64) {
        *self.expires.lock().unwrap() = jiff::Timestamp::from_millisecond(ms).unwrap().strftime("%a, %d %b %Y %H:%M:%S GMT").to_string();
    }

    fn weatherapi_heads(&self) -> Vec<String> {
        self.heads().into_iter().filter(|h| h.contains("/weatherapi/")).collect()
    }
}

async fn fake() -> Fake {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
    let heads = Arc::new(Mutex::new(Vec::new()));
    let expires = Arc::new(Mutex::new(String::new()));
    let fail = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let special = Arc::new(Mutex::new(None::<(u16, String)>));
    let met_body = Arc::new(Mutex::new(body()));
    let (h, e, f, sp, mb) = (Arc::clone(&heads), Arc::clone(&expires), Arc::clone(&fail), Arc::clone(&special), Arc::clone(&met_body));
    tokio::spawn(async move {
        loop {
            let Ok((mut stream, _)) = listener.accept().await else { return };
            let (h, e, f, sp, mb) = (Arc::clone(&h), Arc::clone(&e), Arc::clone(&f), Arc::clone(&sp), Arc::clone(&mb));
            tokio::spawn(async move {
                let mut raw = Vec::new();
                let mut buf = [0u8; 4096];
                while !raw.windows(4).any(|w| w == b"\r\n\r\n") {
                    match stream.read(&mut buf).await {
                        Ok(0) | Err(_) => return,
                        Ok(n) => raw.extend_from_slice(&buf[..n]),
                    }
                }
                let head = String::from_utf8_lossy(&raw).to_string();
                h.lock().unwrap().push(head.clone());
                let expires = e.lock().unwrap().clone();
                let special = sp.lock().unwrap().clone().filter(|_| head.contains("/weatherapi/"));
                let answer = if let Some((status, extra)) = special.clone().filter(|(status, _)| *status != 203) {
                    format!("HTTP/1.1 {status} Special\r\n{extra}Content-Length: 0\r\nConnection: close\r\n\r\n")
                } else if f.load(std::sync::atomic::Ordering::SeqCst) {
                    "HTTP/1.1 500 Internal Server Error\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_string()
                } else if head.to_lowercase().contains(&format!("if-modified-since: {}", LAST_MODIFIED.to_lowercase())) {
                    format!("HTTP/1.1 304 Not Modified\r\nExpires: {expires}\r\nConnection: close\r\n\r\n")
                } else if head.contains("/weatherapi/") {
                    let body = mb.lock().unwrap().to_string();
                    let status = if special.is_some() { "203 Non-Authoritative Information" } else { "200 OK" };
                    format!("HTTP/1.1 {status}\r\nContent-Type: application/json\r\nExpires: {expires}\r\nLast-Modified: {LAST_MODIFIED}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len())
                } else if head.contains("/v1/nozone") {
                    let body = json!({ "utc_offset_seconds": 0, "current": { "temperature_2m": 4.0 } }).to_string();
                    format!(
                        "HTTP/1.1 200 OK
Content-Type: application/json
Content-Length: {}
Connection: close

{body}",
                        body.len()
                    )
                } else {
                    let body = json!({ "utc_offset_seconds": 0, "timezone": "Europe/Oslo", "current": { "temperature_2m": 4.0, "weather_code": 61, "is_day": 1 } }).to_string();
                    format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    )
                };
                let _ = stream.write_all(answer.as_bytes()).await;
            });
        }
    });
    Fake { base, heads, expires, fail, special, met_body }
}

fn met_oslo() -> Place {
    place_with(59.91, 10.75, Provider::MetNorway).unwrap()
}

fn key(place: &Place, k: &str) -> String {
    format!("{PREFIX}{}.{k}", place.id)
}

fn source(f: &Fake, places: Vec<Place>) -> Arc<Weather> {
    Weather::new(true, Endpoints::at(&f.base).unwrap(), Limits::default(), move || places.clone())
}

#[tokio::test]
async fn asks_with_an_identifying_user_agent_and_the_cut_coordinates() {
    let f = fake().await;
    f.expires_in(20 * MIN);
    let w = source(&f, vec![met_oslo()]);
    w.poll_once(0).await;
    let head = f.weatherapi_heads().remove(0).to_lowercase();
    assert!(head.starts_with("get /weatherapi/locationforecast/2.0/complete?lat=59.9100&lon=10.7500 "), "{head}");
    assert!(head.contains("user-agent: infopanel.studio/") && head.contains("https://github.com/f3nn3x/infopanel.studio"), "{head}");
    assert!(!head.contains("if-modified-since"), "nothing to be unmodified from yet");
    let r = w.readings();
    assert_eq!(r[&key(&met_oslo(), "temp")]["value"], 2.0);
    assert_eq!(r[&key(&met_oslo(), "provider")]["text"], "MET Norway");
    assert_eq!(r[&key(&met_oslo(), "status")]["text"], "ok");
    assert_eq!(w.status(0)["places"][0]["provider"], "MET Norway");
}

#[tokio::test]
async fn never_asks_before_expires_and_a_304_keeps_the_readings() {
    let f = fake().await;
    f.expires_in(40 * MIN);
    let w = source(&f, vec![met_oslo()]);
    w.poll_once(0).await;
    w.poll_once(15 * MIN).await;
    w.poll_once(39 * MIN).await;
    assert_eq!(f.count("/weatherapi/"), 1, "the poll is due at 15 minutes but MET said 40");
    f.expires_in(70 * MIN);
    w.poll_once(40 * MIN).await;
    assert_eq!(f.count("/weatherapi/"), 2);
    assert!(
        f.weatherapi_heads()[1].to_lowercase().contains(&format!("if-modified-since: {}", LAST_MODIFIED.to_lowercase())),
        "the last Last-Modified goes back"
    );
    let r = w.readings();
    assert_eq!(r[&key(&met_oslo(), "temp")]["value"], 2.0, "the 304 kept the answer");
    assert_eq!(
        (r[&key(&met_oslo(), "status")]["text"].as_str(), r[&key(&met_oslo(), "age")]["value"].as_i64()),
        (Some("ok"), Some(40)),
        "the age is the data's, not the 304's"
    );
    w.poll_once(69 * MIN).await;
    assert_eq!(f.count("/weatherapi/"), 2, "the 304's Expires holds too");
    w.poll_once(70 * MIN).await;
    assert_eq!(f.count("/weatherapi/"), 3);
}

#[tokio::test]
async fn a_failure_keeps_the_last_answer_and_backs_off() {
    let f = fake().await;
    f.expires_in(20 * MIN);
    let w = source(&f, vec![met_oslo()]);
    w.poll_once(0).await;
    f.fail.store(true, std::sync::atomic::Ordering::SeqCst);
    w.poll_once(20 * MIN).await;
    let r = w.readings();
    assert_eq!(r[&key(&met_oslo(), "error")]["text"], "HTTP 500");
    assert_eq!(
        (r[&key(&met_oslo(), "status")]["text"].as_str(), r[&key(&met_oslo(), "temp")]["value"].as_f64()),
        (Some("stale"), Some(2.0))
    );
}

#[tokio::test]
async fn each_place_goes_to_its_own_provider_and_one_spot_can_be_both() {
    let f = fake().await;
    f.expires_in(20 * MIN);
    let open_meteo = place_of(59.91, 10.75).unwrap();
    let w = source(&f, vec![open_meteo.clone(), met_oslo()]);
    w.poll_once(0).await;
    assert_eq!((f.count("/weatherapi/"), f.count("/v1/forecast")), (1, 2), "and one more for the zone of the place that has none");
    assert_eq!((open_meteo.id.as_str(), met_oslo().id.as_str()), ("n5991e1075", "n5991e1075m"));
    let r = w.readings();
    assert_eq!(r[&key(&open_meteo, "provider")]["text"], "Open-Meteo");
    assert_eq!(r[&key(&open_meteo, "temp")]["value"], 4.0);
    assert_eq!(r[&key(&met_oslo(), "temp")]["value"], 2.0, "the same reading keys, a different answer");
}

#[test]
fn a_stored_place_without_a_provider_is_open_meteo() {
    let none = |_: &str| None;
    let config = json!({ "profiles": [{ "placements": [
        { "module": "HourlyWeather", "settings": { "places": "[{\"name\":\"Oslo\",\"lat\":59.91,\"lon\":10.75}]" } },
        { "module": "HourlyWeather", "settings": { "places": "[{\"name\":\"Oslo\",\"lat\":59.91,\"lon\":10.75,\"provider\":\"met-norway\"}]" } },
        { "module": "HourlyWeather", "settings": { "places": "[{\"name\":\"Bergen\",\"lat\":60.39,\"lon\":5.32,\"provider\":\"nonsense\"}]" } }
    ] }] });
    let places = referenced_places(&config, &none, 48);
    let seen: Vec<(String, Provider)> = places.into_iter().map(|p| (p.id, p.provider)).collect();
    assert_eq!(
        seen,
        [
            ("n5991e1075".to_string(), Provider::OpenMeteo),
            ("n5991e1075m".to_string(), Provider::MetNorway),
            ("n6039e532".to_string(), Provider::OpenMeteo)
        ]
    );
}

#[tokio::test]
async fn reaches_only_api_met_no() {
    let live = Endpoints::open_meteo().unwrap();
    assert_eq!(live.met_hosts, ["api.met.no"]);
    assert_eq!(live.met_forecast.as_str(), "https://api.met.no/weatherapi/locationforecast/2.0/complete");
    let f = fake().await;
    let mut endpoints = Endpoints::at(&f.base).unwrap();
    endpoints.met_hosts = vec!["api.met.no".into()];
    let w = Weather::new(true, endpoints, Limits::default(), || vec![met_oslo()]);
    w.poll_once(0).await;
    assert_eq!(f.count("/weatherapi/"), 0);
    assert_eq!(w.readings()[&key(&met_oslo(), "error")]["text"], crate::guarded_net::NOT_LISTED);
}

/// Hourly entries from `from` (UTC) at one-hour steps, `n` of them, all with a symbol.
fn hours(from: &str, n: usize) -> Value {
    let start = from.parse::<jiff::Timestamp>().unwrap();
    let series: Vec<Value> = (0..n)
        .map(|k| {
            let at = start + jiff::SignedDuration::from_hours(k as i64);
            entry(&at.to_string(), k as f64, Some(block("cloudy", 0.1, json!({}))), None)
        })
        .collect();
    json!({ "properties": { "timeseries": series } })
}

#[test]
fn a_zone_gives_local_hours_with_summer_time_where_longitude_cannot() {
    let answer = hours("2026-07-01T21:00:00Z", 6);
    let by_zone = parse(&answer, 59.91, 10.75, Some("Europe/Oslo")).unwrap();
    let by_longitude = parse(&answer, 59.91, 10.75, None).unwrap();
    assert_eq!(words(&by_zone, "hourly.0.time"), "23:00", "CEST, two hours ahead");
    assert_eq!(words(&by_longitude, "hourly.0.time"), "22:00", "without a zone: an hour out");
    assert_eq!(words(&parse(&answer, 59.91, 10.75, Some("Not/AZone")).unwrap(), "hourly.0.time"), "22:00", "an unknown zone falls back");
}

#[test]
fn a_summer_day_ends_at_local_midnight_which_is_22_utc() {
    // 21:00Z is 23:00 in Oslo in July, 22:00Z is 00:00 the next day: two days, with the first hour alone in the first
    let r = parse(&hours("2026-07-01T21:00:00Z", 6), 59.91, 10.75, Some("Europe/Oslo")).unwrap();
    assert_eq!((value(&r, "daily.0.high"), value(&r, "daily.0.low")), (0.0, 0.0), "one hour on the 1st");
    assert_eq!((value(&r, "daily.1.high"), value(&r, "daily.1.low")), (5.0, 1.0), "five on the 2nd");
    assert_eq!(words(&r, "hourly.1.time"), "00:00");
}

#[test]
fn the_offset_follows_the_switch_dates() {
    let oslo = TimeZone::get("Europe/Oslo").unwrap();
    let at = |s: &str| s.parse::<jiff::Timestamp>().unwrap().as_second();
    let off_h = |s: &str| offset(Some(&oslo), 10.75, at(s)) / 3600;
    // spring forward 2026-03-29 at 01:00 UTC, back 2026-10-25 at 01:00 UTC
    assert_eq!((off_h("2026-03-29T00:59:00Z"), off_h("2026-03-29T01:00:00Z")), (1, 2));
    assert_eq!((off_h("2026-10-25T00:59:00Z"), off_h("2026-10-25T01:00:00Z")), (2, 1));
    // the labels cross the switch: 00:00Z..03:00Z on 29 March read 01:00, 03:00, 04:00, 05:00
    let r = parse(&hours("2026-03-29T00:00:00Z", 4), 59.91, 10.75, Some("Oslo_is_not_a_zone")).unwrap();
    assert_eq!(words(&r, "hourly.0.time"), "01:00", "longitude fallback has no switch");
    let r = parse(&hours("2026-03-29T00:00:00Z", 4), 59.91, 10.75, Some("Europe/Oslo")).unwrap();
    let labels: Vec<&str> = (0..4).map(|n| words(&r, &format!("hourly.{n}.time"))).collect();
    assert_eq!(labels, ["01:00", "03:00", "04:00", "05:00"]);
    let r = parse(&hours("2026-10-25T00:00:00Z", 4), 59.91, 10.75, Some("Europe/Oslo")).unwrap();
    let labels: Vec<&str> = (0..4).map(|n| words(&r, &format!("hourly.{n}.time"))).collect();
    assert_eq!(labels, ["02:00", "02:00", "03:00", "04:00"], "the repeated hour");
}

#[test]
fn a_zone_goes_from_the_search_hit_to_the_place() {
    let none = |_: &str| None;
    let config = json!({ "profiles": [{ "placements": [
        { "module": "HourlyWeather", "settings": { "places": "[{\"name\":\"Oslo\",\"lat\":59.91,\"lon\":10.75,\"provider\":\"met-norway\",\"timezone\":\"Europe/Oslo\"}]" } },
        { "module": "HourlyWeather", "settings": { "places": "[{\"name\":\"Bergen\",\"lat\":60.39,\"lon\":5.32,\"timezone\":\"Mars/Olympus\"}]" } },
        { "module": "HourlyWeather", "settings": { "places": "[{\"name\":\"Tromso\",\"lat\":69.65,\"lon\":18.96}]" } }
    ] }] });
    let zones: Vec<Option<String>> = referenced_places(&config, &none, 48).into_iter().map(|p| p.tz).collect();
    assert_eq!(zones, [Some("Europe/Oslo".to_string()), None, None], "an old place has none and an unknown zone is dropped");
}

#[test]
fn today_covers_the_whole_local_day_by_carrying_the_hours_already_past() {
    // Oslo in July: 04:00Z is 06:00 local. The morning's answer, then an afternoon one that no longer holds the morning.
    let morning = series("2026-07-01T04:00:00Z", &[5.0, 6.0, 7.0, 8.0, 9.0, 10.0, 11.0, 12.0]);
    let afternoon = series("2026-07-01T12:00:00Z", &[20.0, 18.0, 16.0]);
    let at = |t: &str| ms(t) / 1000;
    let (_, kept) = parse_forecast(&morning, 59.91, 10.75, Some("Europe/Oslo"), at("2026-07-01T11:30:00Z"), None).unwrap();
    let (late, _) = parse_forecast(&afternoon, 59.91, 10.75, Some("Europe/Oslo"), at("2026-07-01T14:30:00Z"), kept.as_ref()).unwrap();
    assert_eq!((value(&late, "daily.0.high"), value(&late, "daily.0.low")), (20.0, 5.0), "the morning's low stays");
    assert_eq!((value(&late, "high"), value(&late, "low")), (20.0, 5.0));
    let (alone, _) = parse_forecast(&afternoon, 59.91, 10.75, Some("Europe/Oslo"), at("2026-07-01T14:30:00Z"), None).unwrap();
    assert_eq!(value(&alone, "low"), 16.0, "with nothing before it, only what the answer holds");
}

#[test]
fn what_was_carried_from_yesterday_is_not_todays() {
    let morning = series("2026-07-01T04:00:00Z", &[5.0, 6.0]);
    let tomorrow = series("2026-07-02T08:00:00Z", &[15.0, 16.0]);
    let at = |t: &str| ms(t) / 1000;
    let (_, kept) = parse_forecast(&morning, 59.91, 10.75, Some("Europe/Oslo"), at("2026-07-01T05:30:00Z"), None).unwrap();
    let (r, _) = parse_forecast(&tomorrow, 59.91, 10.75, Some("Europe/Oslo"), at("2026-07-02T08:00:00Z"), kept.as_ref()).unwrap();
    assert_eq!(value(&r, "low"), 15.0);
}

#[test]
fn a_held_answer_reads_from_the_hour_the_clock_is_in() {
    let held = series("2026-07-01T04:00:00Z", &[5.0, 6.0, 7.0, 8.0, 9.0, 10.0]);
    let at = ms("2026-07-01T07:30:00Z") / 1000;
    let (r, _) = parse_forecast(&held, 59.91, 10.75, Some("Europe/Oslo"), at, None).unwrap();
    assert_eq!(
        (value(&r, "temp"), value(&r, "hourly.0.temp"), words(&r, "hourly.0.time")),
        (8.0, 8.0, "09:00"),
        "07:00Z is the hour 07:30Z is in"
    );
    assert_eq!(value(&r, "hourly.2.temp"), 10.0);
    assert!(!r.contains_key("hourly.3.temp"), "the hours past are gone");
    assert_eq!(value(&r, "low"), 5.0, "though today's low still counts them");
}

#[test]
fn a_symbol_it_does_not_know_leaves_the_code_out() {
    let mut v = series("2026-07-01T04:00:00Z", &[5.0, 6.0]);
    v["properties"]["timeseries"][0]["data"]["next_1_hours"]["summary"]["symbol_code"] = json!("somethingnew");
    let r = parse(&v, 59.91, 10.75, None).unwrap();
    assert!(!r.contains_key("code") && !r.contains_key("condition") && !r.contains_key("hourly.0.code"));
    assert!(r.contains_key("hourly.1.code"));
}

#[test]
fn retry_after_is_seconds_or_a_date() {
    assert_eq!(retry_after(Some("120"), 0), Some(Duration::from_secs(120)));
    assert_eq!(retry_after(Some("Thu, 01 Jan 1970 00:10:00 GMT"), 5 * MIN), Some(Duration::from_secs(300)));
    assert_eq!(retry_after(Some("Thu, 01 Jan 1970 00:10:00 GMT"), 20 * MIN), Some(Duration::ZERO), "a date past");
    assert_eq!((retry_after(Some("soon"), 0), retry_after(None, 0)), (None, None));
}

#[tokio::test]
async fn a_place_with_no_zone_gets_one_once_and_reads_summer_time() {
    let f = fake().await;
    *f.met_body.lock().unwrap() = series("2026-07-01T21:00:00Z", &[1.0, 2.0, 3.0, 4.0]);
    let w = source(&f, vec![met_oslo()]);
    let now = ms("2026-07-01T21:10:00Z");
    w.poll_once(now).await;
    assert_eq!(f.count("timezone=auto"), 1, "Open-Meteo's forecast names the zone");
    assert_eq!(w.readings()[&key(&met_oslo(), "hourly.0.time")]["text"], "23:00", "CEST, not the longitude's 22:00");
    w.poll_once(now + 16 * MIN).await;
    assert_eq!(f.count("timezone=auto"), 1, "kept");
    assert_eq!(f.count("/weatherapi/"), 2);
}

#[tokio::test]
async fn an_unchanged_answer_moves_on_with_the_clock_and_keeps_the_datas_age() {
    let f = fake().await;
    *f.met_body.lock().unwrap() = series("2026-07-01T21:00:00Z", &[1.0, 2.0, 3.0, 4.0]);
    let t0 = ms("2026-07-01T21:10:00Z");
    f.expires_in(t0 + 20 * MIN);
    let w = source(&f, vec![met_oslo()]);
    w.poll_once(t0).await;
    assert_eq!(w.readings()[&key(&met_oslo(), "temp")]["value"], 1.0);
    w.poll_once(t0 + 55 * MIN).await;
    let r = w.readings();
    assert_eq!(
        (r[&key(&met_oslo(), "temp")]["value"].as_f64(), r[&key(&met_oslo(), "hourly.0.time")]["text"].as_str()),
        (Some(2.0), Some("00:00"))
    );
    assert_eq!(f.count("/weatherapi/"), 2, "the 304 came on the poll that was due");
    assert!(f.weatherapi_heads()[1].to_lowercase().contains("if-modified-since"));
    assert_eq!(r[&key(&met_oslo(), "age")]["value"], 55, "the age is the data's, not the 304's");
    assert_eq!(r[&key(&met_oslo(), "status")]["text"], "ok", "an unchanged answer is still an answer");
}

#[tokio::test]
async fn a_403_is_an_error_that_backs_off_and_says_what_to_check() {
    let f = fake().await;
    *f.special.lock().unwrap() = Some((403, String::new()));
    let w = source(&f, vec![met_oslo()]);
    w.poll_once(0).await;
    let error = w.readings()[&key(&met_oslo(), "error")]["text"].as_str().unwrap().to_string();
    assert!(error.starts_with("HTTP 403") && error.contains("coordinates") && error.contains("User-Agent"), "{error}");
    w.poll_once(9 * MIN).await;
    assert_eq!(f.count("/weatherapi/"), 1, "not before the floor");
    w.poll_once(10 * MIN).await;
    w.poll_once(29 * MIN).await;
    assert_eq!(f.count("/weatherapi/"), 2, "and then it doubles");
}

#[tokio::test]
async fn a_429_waits_as_long_as_retry_after_asks() {
    let f = fake().await;
    *f.special.lock().unwrap() = Some((429, "Retry-After: 2400\r\n".into()));
    let w = source(&f, vec![met_oslo()]);
    w.poll_once(0).await;
    assert_eq!(w.readings()[&key(&met_oslo(), "error")]["text"], "HTTP 429");
    w.poll_once(39 * MIN).await;
    assert_eq!(f.count("/weatherapi/"), 1, "the floor is 10 minutes, MET said 40");
    *f.special.lock().unwrap() = None;
    w.poll_once(40 * MIN).await;
    assert_eq!(f.count("/weatherapi/"), 2);
    assert_eq!(w.readings()[&key(&met_oslo(), "status")]["text"], "ok");
}

#[tokio::test]
async fn a_503_without_retry_after_is_the_ordinary_backoff() {
    let f = fake().await;
    *f.special.lock().unwrap() = Some((503, String::new()));
    let w = source(&f, vec![met_oslo()]);
    w.poll_once(0).await;
    w.poll_once(9 * MIN).await;
    assert_eq!(f.count("/weatherapi/"), 1);
    w.poll_once(10 * MIN).await;
    assert_eq!(f.count("/weatherapi/"), 2);
}

#[tokio::test]
async fn a_203_still_answers() {
    let f = fake().await;
    *f.special.lock().unwrap() = Some((203, String::new()));
    let w = source(&f, vec![met_oslo()]);
    w.poll_once(0).await;
    assert_eq!(w.readings()[&key(&met_oslo(), "status")]["text"], "ok");
    assert_eq!(w.readings()[&key(&met_oslo(), "temp")]["value"], 2.0);
}

#[tokio::test]
async fn a_past_or_malformed_expires_falls_back_to_the_poll_and_a_far_one_is_capped() {
    for (expires, again) in [("Thu, 01 Jan 1970 00:00:01 GMT", 15), ("whenever", 15), ("Fri, 01 Jan 2100 00:00:00 GMT", 120)] {
        let f = fake().await;
        *f.expires.lock().unwrap() = expires.to_string();
        let w = source(&f, vec![met_oslo()]);
        w.poll_once(0).await;
        w.poll_once((again - 1) * MIN).await;
        assert_eq!(f.count("/weatherapi/"), 1, "{expires}: not before {again} minutes");
        w.poll_once(again * MIN).await;
        assert_eq!(f.count("/weatherapi/"), 2, "{expires}");
    }
}

/// Oslo in July, a day's temperatures by the hour from 06:00Z (08:00 local); returns today's `high` after each answer in turn, the
/// answers read at their own hour and again at the hour the next one comes (as the poller does every tick).
fn highs_after(answers: &[(&str, &[f64])]) -> Vec<f64> {
    let oslo = Some("Europe/Oslo");
    let at = |t: &str| ms(t) / 1000;
    let mut kept: Option<Extremes> = None;
    let mut out = Vec::new();
    for (k, (from, temps)) in answers.iter().enumerate() {
        let body = series(from, temps);
        let now = at(from);
        let (r, next) = parse_forecast(&body, 59.91, 10.75, oslo, now, kept.as_ref()).unwrap();
        kept = next;
        // the ticks until the next answer: the hours roll over and what is past is kept
        if let Some((next_from, _)) = answers.get(k + 1) {
            let mut t = now;
            while t < at(next_from) {
                t += 3600;
                kept = parse_forecast(&body, 59.91, 10.75, oslo, t.min(at(next_from)), kept.as_ref()).unwrap().1;
            }
        }
        out.push(value(&r, "high"));
    }
    out
}

#[test]
fn a_revised_down_afternoon_replaces_the_forecast_before_it() {
    // 08:00Z says 20 degrees at 14:00Z; the 11:00Z answer says 15. The hour of 20 was never past, so it must not stay.
    let first: Vec<f64> = vec![10.0, 12.0, 14.0, 16.0, 18.0, 20.0, 18.0, 16.0];
    let second: Vec<f64> = vec![13.0, 14.0, 15.0, 14.0, 13.0];
    let highs = highs_after(&[("2026-07-01T06:00:00Z", &first), ("2026-07-01T11:00:00Z", &second)]);
    // by 11:00Z the hours to 10:00Z are past (the hottest 18), the 20 at 11:00Z is not, so the newest answer's 15 does not meet it
    assert_eq!(highs, [20.0, 18.0], "the 20 forecast at 08:00Z is gone once the 11:00Z answer says 15");
}

#[test]
fn a_revised_up_afternoon_and_the_past_morning_both_count() {
    let first: Vec<f64> = vec![9.0, 10.0, 11.0, 12.0, 12.0, 12.0, 11.0, 10.0];
    let second: Vec<f64> = vec![13.0, 18.0, 22.0, 20.0, 18.0];
    let oslo = Some("Europe/Oslo");
    let at = |t: &str| ms(t) / 1000;
    let a = series("2026-07-01T06:00:00Z", &first);
    let (_, kept) = parse_forecast(&a, 59.91, 10.75, oslo, at("2026-07-01T06:00:00Z"), None).unwrap();
    let (_, kept) = parse_forecast(&a, 59.91, 10.75, oslo, at("2026-07-01T11:00:00Z"), kept.as_ref()).unwrap();
    let b = series("2026-07-01T11:00:00Z", &second);
    let (r, _) = parse_forecast(&b, 59.91, 10.75, oslo, at("2026-07-01T11:00:00Z"), kept.as_ref()).unwrap();
    assert_eq!((value(&r, "high"), value(&r, "low")), (22.0, 9.0), "the newest answer's 22, the morning's 9");
}

#[test]
fn a_six_hour_block_is_carried_only_once_it_is_over() {
    // one block 06:00Z to 12:00Z with a high of 25 forecast; at 09:00Z it is not past, at 12:00Z it is
    let mut v = series("2026-07-01T06:00:00Z", &[10.0, 11.0, 12.0, 13.0, 12.0, 11.0, 10.0, 9.0]);
    v["properties"]["timeseries"][0]["data"]["next_6_hours"] =
        block("cloudy", 0.0, json!({ "air_temperature_max": 25.0, "air_temperature_min": 8.0 }));
    let at = |t: &str| ms(t) / 1000;
    let oslo = Some("Europe/Oslo");
    let (r, kept) = parse_forecast(&v, 59.91, 10.75, oslo, at("2026-07-01T09:00:00Z"), None).unwrap();
    assert_eq!(value(&r, "high"), 25.0, "still shown while it is the answer's forecast");
    assert!(kept.as_ref().is_none_or(|k| k.high < 25.0), "but not carried: {kept:?}");
    let (_, kept) = parse_forecast(&v, 59.91, 10.75, oslo, at("2026-07-01T12:00:00Z"), None).unwrap();
    assert_eq!(kept.map(|k| (k.high, k.low)), Some((25.0, 8.0)));
}

#[tokio::test]
async fn a_zone_that_could_not_be_found_is_not_asked_for_again_for_an_hour_and_is_forgotten_with_the_place() {
    let f = fake().await;
    let mut endpoints = Endpoints::at(&f.base).unwrap();
    endpoints.forecast = url::Url::parse(&format!("{}/v1/nozone", f.base)).unwrap();
    let places = Arc::new(Mutex::new(vec![met_oslo()]));
    let shared = Arc::clone(&places);
    let w = Weather::new(true, endpoints, Limits::default(), move || shared.lock().unwrap().clone());
    w.poll_once(0).await;
    w.poll_once(16 * MIN).await;
    w.poll_once(32 * MIN).await;
    assert_eq!(f.count("/v1/nozone"), 1, "asked once, and the MET polls went on without it");
    assert!(f.count("/weatherapi/") >= 2);
    w.poll_once(61 * MIN).await;
    assert_eq!(f.count("/v1/nozone"), 2, "an hour on, again");
    // the place goes and its entries with it
    places.lock().unwrap().clear();
    w.poll_once(61 * MIN + 2 * 3_600_000).await;
    let st = w.lock();
    assert!(st.zones.is_empty() && st.zone_retry.is_empty());
}
