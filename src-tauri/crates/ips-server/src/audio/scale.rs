// Wave Link's level scales as dB. The fits are from Wave Link 3.4 measurements (test tones), within 0.2 dB on a 0.1..1 level
// and extrapolated below. A level of 0 or less is silence, which has no finite dB, so every function returns None there.
// Results are rounded to 2 decimals.

/// Rounds to 2 decimals and turns -0.0 into 0.0.
pub fn round2(x: f64) -> f64 {
    (x * 100.0).round() / 100.0 + 0.0
}

/// A meter's 0..1 level as dBFS: `60 p - 60`, the same for channel, output device, mix and input meters.
pub fn meter_db(fraction: f64) -> Option<f64> {
    (fraction > 0.0).then(|| round2(60.0 * fraction - 60.0))
}

/// A channel fader (`channel.level`) as gain: `-84 (1 - l^0.245)`.
pub fn channel_fader_db(level: f64) -> Option<f64> {
    (level > 0.0).then(|| round2(-84.0 * (1.0 - level.powf(0.245))))
}

/// A channel's send to a mix (`channel.mixes[].level`) as gain: `-171 (1 - l^0.22)`.
pub fn mix_send_db(level: f64) -> Option<f64> {
    (level > 0.0).then(|| round2(-171.0 * (1.0 - level.powf(0.22))))
}

/// A mix's master (`mix.level`, the real signal change) as gain: `34.8 log10 l`.
pub fn mix_master_db(level: f64) -> Option<f64> {
    (level > 0.0).then(|| round2(34.8 * level.log10()))
}

/// An input's gain in dB from the app's own `lookUpTable` (`[value, dB]` pairs sorted by value), interpolated linearly. None for
/// an empty or malformed table: such a gain (a third-party interface) has no dB scale.
pub fn gain_db(value: f64, table: &[Vec<f64>]) -> Option<f64> {
    if table.is_empty() || table.iter().any(|p| p.len() < 2) {
        return None;
    }
    if value <= table[0][0] {
        return Some(round2(table[0][1]));
    }
    for pair in table.windows(2) {
        let (x0, y0, x1, y1) = (pair[0][0], pair[0][1], pair[1][0], pair[1][1]);
        if value <= x1 {
            let db = if x1 > x0 { y0 + (value - x0) / (x1 - x0) * (y1 - y0) } else { y1 };
            return Some(round2(db));
        }
    }
    Some(round2(table[table.len() - 1][1]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_meter_scale_is_linear_from_minus_60_to_0() {
        assert_eq!(meter_db(1.0), Some(0.0));
        assert_eq!(meter_db(0.5), Some(-30.0));
        assert_eq!(meter_db(0.0), None);
        assert_eq!(meter_db(-0.2), None);
        assert_eq!(meter_db(0.0167), Some(-59.0));
    }

    #[test]
    fn the_fits_are_unity_at_full_level_and_silent_at_zero() {
        for fit in [channel_fader_db, mix_send_db, mix_master_db] {
            assert_eq!(fit(1.0), Some(0.0));
            assert_eq!(fit(0.0), None);
        }
        assert!((channel_fader_db(0.5).unwrap() - (-84.0 * (1.0 - 0.5f64.powf(0.245)))).abs() < 0.006);
        assert!((mix_send_db(0.5).unwrap() - (-171.0 * (1.0 - 0.5f64.powf(0.22)))).abs() < 0.006);
        assert_eq!(mix_master_db(0.1), Some(-34.8));
    }

    #[test]
    fn the_gain_interpolates_the_lookup_table() {
        let table = vec![vec![0.0, 0.0], vec![0.5, 20.0], vec![1.0, 40.0]];
        assert_eq!(gain_db(0.25, &table), Some(10.0));
        assert_eq!(gain_db(0.75, &table), Some(30.0));
        assert_eq!(gain_db(-1.0, &table), Some(0.0));
        assert_eq!(gain_db(2.0, &table), Some(40.0));
        assert_eq!(gain_db(0.5, &[]), None);
        assert_eq!(gain_db(0.5, &[vec![1.0]]), None);
        // A repeated x never divides by zero; the later pair answers.
        let step = vec![vec![0.0, 0.0], vec![1.0, 5.0], vec![1.0, 9.0], vec![2.0, 10.0]];
        assert_eq!(gain_db(1.0, &step), Some(5.0));
        assert_eq!(gain_db(1.5, &step), Some(9.5));
    }

    #[test]
    fn rounding_is_two_decimals_and_never_negative_zero() {
        assert_eq!(round2(1.23456), 1.23);
        assert_eq!(round2(-0.001).to_string(), "0");
    }
}
