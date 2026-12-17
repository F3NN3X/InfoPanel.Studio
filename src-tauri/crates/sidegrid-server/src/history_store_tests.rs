use super::*;

/// An hour boundary, so minutes and hours line up with it.
const T0: i64 = 500_000 * HOUR;

async fn store() -> (tempfile::TempDir, Store) {
    let dir = tempfile::tempdir().unwrap();
    let db = Db::open(dir.path()).await.unwrap();
    (dir, Store::new(Arc::new(db)))
}

fn sample(key: &str, ts: i64, value: f64) -> Sample {
    Sample { key: key.into(), ts, value }
}

async fn rolled(store: &Store, tier: Tier) -> Vec<(i64, f64, f64, f64, i64, i64)> {
    sqlx::query_as(AssertSqlSafe(format!("SELECT ts, avg, min, max, n, ms FROM {} ORDER BY ts", tier.table())))
        .fetch_all(store.db().pool())
        .await
        .unwrap()
}

async fn raw_times(store: &Store) -> Vec<i64> {
    sqlx::query_scalar("SELECT ts FROM history_raw ORDER BY ts").fetch_all(store.db().pool()).await.unwrap()
}

fn close(a: f64, b: f64) -> bool {
    (a - b).abs() < 1e-9
}

#[test]
fn a_reading_counts_for_as_long_as_it_held() {
    // 1 for a second, 2 for a second, 3 until HOLD runs out; 10 from 90 s to the minute's end.
    let rows = [(T0, 1.0), (T0 + SECOND, 2.0), (T0 + 2 * SECOND, 3.0), (T0 + 90 * SECOND, 10.0)];
    let minutes = weigh(&rows, T0, T0, T0 + 2 * MINUTE, MINUTE);
    assert_eq!(minutes.len(), 2);
    let held = (2 * SECOND + HOLD) as f64;
    assert!(close(minutes[0].avg, (1.0 * 1000.0 + 2.0 * 1000.0 + 3.0 * HOLD as f64) / held), "{minutes:?}");
    assert_eq!((minutes[0].min, minutes[0].max, minutes[0].n, minutes[0].ms), (1.0, 3.0, 3, 2 * SECOND + HOLD));
    assert_eq!((minutes[1].ts, minutes[1].avg, minutes[1].n, minutes[1].ms), (T0 + MINUTE, 10.0, 1, 30 * SECOND));

    // A read carries a held value into the buckets after it, and one from before the start into the first.
    let flat = weigh(&[(T0 - 10 * SECOND, 5.0), (T0 + 30 * SECOND, 7.0)], T0, T0, T0 + MINUTE, SECOND);
    let values: Vec<f64> = flat.iter().map(|f| f.avg).collect();
    // The 5 holds 25 s into the range (HOLD after it), then nothing until the 7 at 30 s, which holds to the end.
    assert_eq!(values.len(), 55, "{values:?}");
    assert!(values[..25].iter().all(|v| *v == 5.0) && values[25..].iter().all(|v| *v == 7.0));
    assert_eq!((flat[24].ts, flat[25].ts), (T0 + 24 * SECOND, T0 + 30 * SECOND));
}

#[tokio::test]
async fn minutes_and_hours_roll_up_time_weighted_once_each() {
    let (_dir, store) = store().await;
    store
        .insert(&[
            sample("cpu", T0, 1.0),
            sample("cpu", T0 + SECOND, 2.0),
            sample("cpu", T0 + 2 * SECOND, 3.0),
            sample("cpu", T0 + MINUTE, 10.0),
        ])
        .await
        .unwrap();
    // The minute still running (the third) is not rolled.
    store.insert(&[sample("cpu", T0 + 2 * MINUTE, 0.0)]).await.unwrap();
    store.maintain(T0 + 2 * MINUTE + 5 * SECOND).await.unwrap();
    let minutes = rolled(&store, Tier::Minute).await;
    assert_eq!(minutes.len(), 2);
    let first_ms = 2 * SECOND + HOLD;
    let first_avg = (1000.0 + 2000.0 + 3.0 * HOLD as f64) / first_ms as f64;
    assert!(close(minutes[0].1, first_avg));
    assert_eq!((minutes[0].0, minutes[0].2, minutes[0].3, minutes[0].4, minutes[0].5), (T0, 1.0, 3.0, 3, first_ms));
    assert_eq!(minutes[1], (T0 + MINUTE, 10.0, 10.0, 10.0, 1, HOLD));
    assert!(rolled(&store, Tier::Hour).await.is_empty(), "the hour has not ended");

    store.maintain(T0 + HOUR + SECOND).await.unwrap();
    store.maintain(T0 + HOUR + 2 * SECOND).await.unwrap();
    assert_eq!(rolled(&store, Tier::Minute).await.len(), 3, "a second pass adds nothing");
    // The minutes count by the time they cover, not by their readings.
    let hours = rolled(&store, Tier::Hour).await;
    let total = (first_ms + 2 * HOLD) as f64;
    assert_eq!(hours.len(), 1);
    assert!(close(hours[0].1, (first_avg * first_ms as f64 + 10.0 * HOLD as f64) / total), "{hours:?}");
    assert_eq!((hours[0].2, hours[0].3, hours[0].4, hours[0].5), (0.0, 10.0, 5, first_ms + 2 * HOLD));
}

#[tokio::test]
async fn raw_readings_go_after_six_hours_and_minutes_after_seven_days_once_rolled() {
    let (_dir, store) = store().await;
    let now = T0 + 40 * DAY;
    store
        .insert(&[
            sample("gpu", now - 7 * DAY - MINUTE, 1.0),
            sample("gpu", now - 7 * DAY, 2.0),
            sample("gpu", now - 6 * HOUR - 1, 3.0),
            sample("gpu", now - 6 * HOUR, 4.0),
            sample("gpu", now - SECOND, 5.0),
        ])
        .await
        .unwrap();
    store.maintain(now).await.unwrap();
    assert_eq!(raw_times(&store).await, [now - 6 * HOUR, now - SECOND], "six hours kept, their first ms included");
    let minutes: Vec<i64> = rolled(&store, Tier::Minute).await.into_iter().map(|r| r.0).collect();
    assert_eq!(minutes, [now - 7 * DAY, now - 6 * HOUR - MINUTE, now - 6 * HOUR, now - MINUTE], "seven days of minutes kept");
    let readings: i64 = rolled(&store, Tier::Hour).await.iter().map(|r| r.4).sum();
    assert_eq!(readings, 5, "every ended hour is kept, the dropped minute's reading in it");
}

#[tokio::test]
async fn a_catch_up_rolls_in_chunks_and_skips_what_has_no_rows() {
    let (_dir, store) = store().await;
    // Two days apart: the gap between costs no transaction per empty hour, and both ends roll up.
    store.insert(&[sample("a", T0, 1.0)]).await.unwrap();
    store.insert(&[sample("a", T0 + 2 * DAY, 2.0)]).await.unwrap();
    store.maintain(T0 + 2 * DAY + 3 * HOUR).await.unwrap();
    let minutes: Vec<i64> = rolled(&store, Tier::Minute).await.into_iter().map(|r| r.0).collect();
    assert_eq!(minutes, [T0, T0 + 2 * DAY]);
    assert_eq!(rolled(&store, Tier::Hour).await.len(), 2);
}

#[tokio::test]
async fn a_clock_that_jumps_ahead_and_back_still_rolls_what_comes_after() {
    let (_dir, store) = store().await;
    store.insert(&[sample("a", T0, 1.0)]).await.unwrap();
    // A clock a year ahead for one pass, then right again.
    store.maintain(T0 + 365 * DAY).await.unwrap();
    store.write(T0 + MINUTE + 5 * SECOND, || vec![sample("a", T0 + MINUTE + 5 * SECOND, 3.0)]).await.unwrap();
    store.maintain(T0 + 3 * MINUTE).await.unwrap();
    let minutes: Vec<(i64, i64)> = rolled(&store, Tier::Minute).await.into_iter().map(|r| (r.0, r.4)).collect();
    assert!(minutes.contains(&(T0 + MINUTE, 1)), "the reading after the jump back is rolled: {minutes:?}");
    assert_eq!(raw_times(&store).await, [T0 + MINUTE + 5 * SECOND], "nothing unrolled is dropped");
    // Its marks are back on the clock.
    store.write(T0 + 3 * MINUTE + 1, || vec![sample("a", T0 + 3 * MINUTE + 1, 4.0)]).await.unwrap();
    store.maintain(T0 + 5 * MINUTE).await.unwrap();
    assert!(rolled(&store, Tier::Minute).await.iter().any(|r| r.0 == T0 + 3 * MINUTE));
}

#[tokio::test]
async fn a_clock_that_goes_back_rolls_the_minutes_it_wrote_into_again() {
    let (_dir, store) = store().await;
    let batch: Vec<Sample> = (0..5).map(|m| sample("a", T0 + m * MINUTE, 1.0)).collect();
    store.insert(&batch).await.unwrap();
    store.maintain(T0 + 10 * MINUTE).await.unwrap();
    assert_eq!(rolled(&store, Tier::Minute).await.len(), 5);

    // The clock is set back eight minutes: a reading lands in a minute already rolled.
    store.write(T0 + 2 * MINUTE + 30 * SECOND, || vec![sample("a", T0 + 2 * MINUTE + 30 * SECOND, 9.0)]).await.unwrap();
    store.maintain(T0 + 4 * MINUTE).await.unwrap();
    let minutes = rolled(&store, Tier::Minute).await;
    let third = minutes.iter().find(|r| r.0 == T0 + 2 * MINUTE).unwrap();
    assert_eq!((third.3, third.4), (9.0, 2), "rolled again from both its readings: {minutes:?}");
    assert_eq!(raw_times(&store).await.len(), 6, "no raw reading is dropped before it is rolled");
}

#[test]
fn the_tier_is_the_coarsest_that_fits_a_point_and_still_holds_the_start() {
    let now = T0;
    let cases = [
        (now - 40 * SECOND, 40, Tier::Raw),
        (now - 2 * HOUR, 120, Tier::Minute),
        (now - 5 * HOUR, 10, Tier::Minute),
        (now - 23 * HOUR, 10, Tier::Hour),
        (now - 7 * DAY, 100, Tier::Hour),
        // At the tiers' keeps: raw holds six hours to the ms, minutes seven days.
        (now - 6 * HOUR, 100_000, Tier::Raw),
        (now - 6 * HOUR - 1, 100_000, Tier::Minute),
        (now - 7 * DAY, 1_000_000, Tier::Minute),
        (now - 7 * DAY - 1, 1_000_000, Tier::Hour),
    ];
    for (from, points, tier) in cases {
        assert_eq!(tier_for(from, now, points, now), tier, "from now - {} ms in {points} points", now - from);
    }
    assert_eq!(bucket_for(Tier::Raw, now - 10 * SECOND, now, 1000), SECOND, "never finer than the tier");
    assert_eq!(bucket_for(Tier::Minute, now - HOUR, now, 7), 514_286);
    // Extremes never overflow.
    assert_eq!(tier_for(i64::MIN, i64::MAX, 1, i64::MAX), Tier::Hour);
    assert!(bucket_for(Tier::Raw, i64::MIN, i64::MAX, 1) > 0);
    assert!(weigh(&[(i64::MIN, 1.0), (i64::MAX - 1, 2.0)], i64::MIN, i64::MIN, i64::MAX, i64::MAX).len() <= 2);
}

#[tokio::test]
async fn a_read_downsamples_to_about_the_points_asked_for_and_draws_a_held_value() {
    let (_dir, store) = store().await;
    let samples: Vec<Sample> = (0..120).map(|i| sample("fan", T0 + i * SECOND, i as f64)).collect();
    store.insert(&samples).await.unwrap();
    // A value written once and held: one row, a flat line every second until it is next due.
    store.insert(&[sample("flat", T0 + 100 * SECOND, 5.0)]).await.unwrap();
    let keys = ["fan".to_string(), "unknown".to_string(), "flat".to_string()];
    let answer = store.read(&keys, T0, T0 + 2 * MINUTE - 1, 12, T0 + 2 * MINUTE).await.unwrap();
    assert_eq!((answer.tier, answer.bucket), (Tier::Raw, 10 * SECOND));
    let fan = answer.series["fan"].as_array().unwrap();
    assert_eq!(fan.len(), 12);
    assert_eq!(fan[0], json!([T0, 4.5]));
    assert_eq!(fan[11], json!([T0 + 110 * SECOND, 114.5]));
    assert_eq!(answer.series["unknown"], json!([]));
    assert_eq!(answer.series["flat"], json!([[T0 + 100 * SECOND, 5.0], [T0 + 110 * SECOND, 5.0]]));
    assert_eq!(answer.to_json()["tier"], "raw");

    let seconds = store.read(&["flat".to_string()], T0 + 100 * SECOND, T0 + 140 * SECOND - 1, 40, T0 + 150 * SECOND).await.unwrap();
    assert_eq!(seconds.series["flat"].as_array().unwrap().len(), (HOLD / SECOND) as usize, "drawn for as long as it holds");
}

#[tokio::test]
async fn a_rolled_read_answers_time_weighted_averages_with_min_and_max() {
    let (_dir, store) = store().await;
    store
        .insert(&[sample("t", T0, 0.0), sample("t", T0 + SECOND, 10.0), sample("t", T0 + MINUTE, 4.0), sample("t", T0 + HOUR, 7.0)])
        .await
        .unwrap();
    store.maintain(T0 + 3 * HOUR).await.unwrap();
    let answer = store.read(&["t".to_string()], T0, T0 + 2 * HOUR, 4, T0 + 3 * HOUR).await.unwrap();
    assert_eq!((answer.tier, answer.bucket), (Tier::Minute, 30 * MINUTE));
    let points = answer.series["t"].as_array().unwrap();
    assert_eq!(points.len(), 2);
    let first: Vec<f64> = points[0].as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).collect();
    // 0 for a second, 10 for HOLD, 4 for HOLD.
    let expected = (10.0 * HOLD as f64 + 4.0 * HOLD as f64) / (SECOND + 2 * HOLD) as f64;
    assert_eq!(first[0], T0 as f64);
    assert!(close(first[1], expected), "{first:?}");
    assert_eq!(&first[2..], [0.0, 10.0]);
    assert_eq!(points[1], json!([T0 + HOUR, 7.0, 7.0, 7.0]));
}

#[tokio::test]
async fn a_large_batch_and_a_clear_keep_the_key_ids_right() {
    let (_dir, store) = store().await;
    let batch: Vec<Sample> = (0..700).map(|i| sample(&format!("k{}", i % 7), T0 + (i / 7) * SECOND, i as f64)).collect();
    store.insert(&batch).await.unwrap();
    store.maintain(T0 + 5 * MINUTE).await.unwrap();
    assert_eq!(store.key_count().await.unwrap(), 7);
    assert_eq!(raw_times(&store).await.len(), 700);

    let mut ran = false;
    store.clear(|| ran = true).await.unwrap();
    assert!(ran);
    assert_eq!(store.key_count().await.unwrap(), 0);
    assert!(raw_times(&store).await.is_empty() && rolled(&store, Tier::Minute).await.is_empty());
    // Written again after a clear: new ids, nothing of the old readings.
    store.insert(&[sample("k3", T0, 42.0)]).await.unwrap();
    let answer = store.read(&["k3".to_string(), "k0".to_string()], T0 - MINUTE, T0 + MINUTE, 120, T0 + SECOND).await.unwrap();
    assert_eq!(answer.series["k3"], json!([[T0, 42.0]]));
    assert_eq!(answer.series["k0"], json!([]));
}

#[tokio::test]
async fn pruned_pages_go_back_to_the_disk() {
    let (_dir, store) = store().await;
    let batch: Vec<Sample> = (0..20_000).map(|i| sample(&format!("k{}", i % 20), T0 + (i / 20) * SECOND, i as f64)).collect();
    store.insert(&batch).await.unwrap();
    store.maintain(T0 + 20 * MINUTE).await.unwrap();
    let pages = |store: &Store| {
        let pool = store.db().pool().clone();
        async move { sqlx::query_scalar::<_, i64>("PRAGMA page_count").fetch_one(&pool).await.unwrap() }
    };
    let full = pages(&store).await;
    store.maintain(T0 + 20 * MINUTE + RAW_KEEP).await.unwrap();
    assert!(raw_times(&store).await.is_empty());
    let free: i64 = sqlx::query_scalar("PRAGMA freelist_count").fetch_one(store.db().pool()).await.unwrap();
    assert_eq!(free, 0, "no free page is left in the file");
    assert!(pages(&store).await < full, "the file shrank");
}

#[tokio::test]
async fn a_reading_held_across_a_minute_edge_counts_in_the_next_minute() {
    let (_dir, store) = store().await;
    store.insert(&[sample("a", T0, 2.0), sample("a", T0 + 50 * SECOND, 4.0)]).await.unwrap();
    store.maintain(T0 + 3 * MINUTE).await.unwrap();
    let minutes = rolled(&store, Tier::Minute).await;
    // 2 for 35 s, 4 for its last 10 s of the first minute; then 4 for the 25 s it still holds.
    assert_eq!(minutes.len(), 2, "{minutes:?}");
    assert!(close(minutes[0].1, (2.0 * 35.0 + 4.0 * 10.0) / 45.0));
    assert_eq!((minutes[0].4, minutes[0].5), (2, 45 * SECOND));
    assert_eq!(minutes[1], (T0 + MINUTE, 4.0, 4.0, 4.0, 0, HOLD - 10 * SECOND), "held into it: no reading of its own");
    // The minute tier says what the raw readings draw.
    let raw = store.read(&["a".to_string()], T0, T0 + 2 * MINUTE - 1, 2, T0 + 3 * MINUTE).await.unwrap();
    assert_eq!(raw.tier, Tier::Raw);
    let drawn: Vec<f64> = raw.series["a"].as_array().unwrap().iter().map(|p| p[1].as_f64().unwrap()).collect();
    assert!(close(drawn[0], minutes[0].1) && close(drawn[1], 4.0), "{drawn:?}");
}

#[tokio::test]
async fn a_rolled_read_runs_on_with_the_raw_readings_past_the_roll_ups_mark() {
    let (_dir, store) = store().await;
    let samples: Vec<Sample> = (0..600).map(|i| sample("a", T0 + i * SECOND, 1.0 + (i / 60) as f64)).collect();
    store.insert(&samples).await.unwrap();
    // Rolled up to five minutes in; the five after are raw only.
    store.maintain(T0 + 5 * MINUTE + 5 * SECOND).await.unwrap();
    let answer = store.read(&["a".to_string()], T0, T0 + 10 * MINUTE - 1, 5, T0 + 10 * MINUTE).await.unwrap();
    assert_eq!(answer.tier, Tier::Minute);
    let points = answer.series["a"].as_array().unwrap();
    let times: Vec<i64> = points.iter().map(|p| p[0].as_i64().unwrap()).collect();
    assert_eq!(times, [T0, T0 + 2 * MINUTE, T0 + 4 * MINUTE, T0 + 6 * MINUTE, T0 + 8 * MINUTE], "no hole at the end");
    // The bucket the mark cuts: one rolled minute (5) and one raw minute (6).
    assert!(close(points[2][1].as_f64().unwrap(), 5.5), "{points:?}");
    assert_eq!(points[4], json!([T0 + 8 * MINUTE, 9.5, 9.0, 10.0]));
}
