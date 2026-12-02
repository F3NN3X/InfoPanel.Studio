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

async fn rolled(store: &Store, tier: Tier) -> Vec<(i64, f64, f64, f64, i64)> {
    sqlx::query_as(AssertSqlSafe(format!("SELECT ts, avg, min, max, n FROM {} ORDER BY ts", tier.table())))
        .fetch_all(store.db().pool())
        .await
        .unwrap()
}

async fn raw_times(store: &Store) -> Vec<i64> {
    sqlx::query_scalar("SELECT ts FROM history_raw ORDER BY ts").fetch_all(store.db().pool()).await.unwrap()
}

#[tokio::test]
async fn minutes_and_hours_roll_up_with_weighted_averages_once_each() {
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
    assert_eq!(rolled(&store, Tier::Minute).await, [(T0, 2.0, 1.0, 3.0, 3), (T0 + MINUTE, 10.0, 10.0, 10.0, 1)]);
    assert!(rolled(&store, Tier::Hour).await.is_empty(), "the hour has not ended");

    store.maintain(T0 + HOUR + SECOND).await.unwrap();
    store.maintain(T0 + HOUR + 2 * SECOND).await.unwrap();
    assert_eq!(rolled(&store, Tier::Minute).await.len(), 3, "a second pass adds nothing");
    // (2 * 3 + 10 * 1 + 0 * 1) / 5: the minutes count by their readings.
    assert_eq!(rolled(&store, Tier::Hour).await, [(T0, 3.2, 0.0, 10.0, 5)]);
}

#[tokio::test]
async fn raw_readings_go_after_a_day_and_minutes_after_thirty_days_once_rolled() {
    let (_dir, store) = store().await;
    let now = T0 + 40 * DAY;
    store
        .insert(&[
            sample("gpu", now - 30 * DAY - MINUTE, 1.0),
            sample("gpu", now - 30 * DAY, 2.0),
            sample("gpu", now - DAY - 1, 3.0),
            sample("gpu", now - DAY, 4.0),
            sample("gpu", now - SECOND, 5.0),
        ])
        .await
        .unwrap();
    store.maintain(now).await.unwrap();
    assert_eq!(raw_times(&store).await, [now - DAY, now - SECOND], "a day kept, its first ms included");
    let minutes: Vec<i64> = rolled(&store, Tier::Minute).await.into_iter().map(|r| r.0).collect();
    assert_eq!(minutes, [now - 30 * DAY, now - DAY - MINUTE, now - DAY, now - MINUTE], "thirty days of minutes kept");
    let readings: i64 = rolled(&store, Tier::Hour).await.iter().map(|r| r.4).sum();
    assert_eq!(readings, 5, "every ended hour is kept, the dropped minute's reading in it");
}

#[test]
fn the_tier_is_the_coarsest_that_fits_a_point_and_still_holds_the_start() {
    let now = T0;
    let cases = [
        (now - 40 * SECOND, 40, Tier::Raw),
        (now - 2 * HOUR, 120, Tier::Minute),
        (now - 23 * HOUR, 10, Tier::Hour),
        (now - 7 * DAY, 100, Tier::Hour),
        // Raw no longer holds the start, and no tier is fine enough: the finest that holds it.
        (now - 2 * DAY, 100_000, Tier::Minute),
        (now - 60 * DAY, 100_000, Tier::Hour),
    ];
    for (from, points, tier) in cases {
        assert_eq!(tier_for(from, now, points, now), tier, "from now - {} s in {points} points", (now - from) / SECOND);
    }
    assert_eq!(bucket_for(Tier::Raw, now - 10 * SECOND, now, 1000), SECOND, "never finer than the tier");
    assert_eq!(bucket_for(Tier::Minute, now - HOUR, now, 7), 514_286);
}

#[tokio::test]
async fn a_read_downsamples_to_about_the_points_asked_for() {
    let (_dir, store) = store().await;
    let samples: Vec<Sample> = (0..120).map(|i| sample("fan", T0 + i * SECOND, i as f64)).collect();
    store.insert(&samples).await.unwrap();
    let keys = ["fan".to_string(), "unknown".to_string()];
    let answer = store.read(&keys, T0, T0 + 2 * MINUTE - 1, 12, T0 + 2 * MINUTE).await.unwrap();
    assert_eq!((answer.tier, answer.bucket), (Tier::Raw, 10 * SECOND));
    let fan = answer.series["fan"].as_array().unwrap();
    assert_eq!(fan.len(), 12);
    assert_eq!(fan[0], json!([T0, 4.5]));
    assert_eq!(fan[11], json!([T0 + 110 * SECOND, 114.5]));
    assert_eq!(answer.series["unknown"], json!([]));
    assert_eq!(answer.to_json()["tier"], "raw");
}

#[tokio::test]
async fn a_rolled_read_answers_weighted_averages_with_min_and_max() {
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
    assert_eq!(first[0], T0 as f64);
    assert!((first[1] - 14.0 / 3.0).abs() < 1e-9, "{first:?}");
    assert_eq!(&first[2..], [0.0, 10.0]);
    assert_eq!(points[1], json!([T0 + HOUR, 7.0, 7.0, 7.0]));
}

#[tokio::test]
async fn a_large_batch_and_a_clear_keep_the_key_ids_right() {
    let (_dir, store) = store().await;
    let batch: Vec<Sample> = (0..700).map(|i| sample(&format!("k{}", i % 7), T0 + (i / 7) * SECOND, i as f64)).collect();
    store.insert(&batch).await.unwrap();
    assert_eq!(store.key_count().await.unwrap(), 7);
    assert_eq!(raw_times(&store).await.len(), 700);

    store.clear().await.unwrap();
    assert_eq!(store.key_count().await.unwrap(), 0);
    assert!(raw_times(&store).await.is_empty());
    // Written again after a clear: new ids, nothing of the old readings.
    store.insert(&[sample("k3", T0, 42.0)]).await.unwrap();
    let answer = store.read(&["k3".to_string(), "k0".to_string()], T0 - MINUTE, T0 + MINUTE, 120, T0 + MINUTE).await.unwrap();
    assert_eq!(answer.series["k3"], json!([[T0, 42.0]]));
    assert_eq!(answer.series["k0"], json!([]));
}
