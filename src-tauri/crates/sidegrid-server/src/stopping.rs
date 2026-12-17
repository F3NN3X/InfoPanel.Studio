// How far a server's stop has come, stage by stage, kept outside the stop itself: the desktop app drops a server that hasn't stopped within
// its limit (native.rs STOP_TIMEOUT), and a dropped stop can say nothing any more. A host takes a handle before it serves
// (`Bound::stopping`) and puts it in what it says when the limit has passed.

use std::fmt;
use std::future::Future;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

/// The first stage: from the moment the stop is asked for until the last open request has ended.
pub(crate) const REQUESTS: &str = "open requests";

struct Stage {
    name: &'static str,
    began: Instant,
    /// How long it took; None while it runs, and for good when the stop was dropped in it.
    took: Option<Duration>,
    failed: bool,
}

/// The stages of one server's stop so far. As text: each with its time, and one that runs with when it began.
#[derive(Clone, Default)]
pub struct Stopping(Arc<Mutex<Vec<Stage>>>);

impl Stopping {
    fn stages(&self) -> MutexGuard<'_, Vec<Stage>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub(crate) fn begin(&self, name: &'static str) {
        self.stages().push(Stage { name, began: Instant::now(), took: None, failed: false });
    }

    /// Nothing for a stage that never began.
    pub(crate) fn end(&self, name: &str) {
        if let Some(stage) = self.stages().iter_mut().find(|s| s.name == name && s.took.is_none()) {
            stage.took = Some(stage.began.elapsed());
        }
    }

    /// The stage ended without its work done: at its own limit, where the work may still run, or with an error.
    pub(crate) fn failed(&self, name: &str) {
        if let Some(stage) = self.stages().iter_mut().find(|s| s.name == name) {
            stage.failed = true;
        }
    }

    /// `work` as the stage `name`. Dropped before it is done, it stays the stage that ran.
    pub(crate) async fn during<T>(&self, name: &'static str, work: impl Future<Output = T>) -> T {
        self.begin(name);
        let done = work.await;
        self.end(name);
        done
    }
}

impl fmt::Display for Stopping {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let stages = self.stages();
        let Some(first) = stages.first() else { return f.write_str("the stop was never taken up") };
        for (n, stage) in stages.iter().enumerate() {
            f.write_str(if n > 0 { ", " } else { "" })?;
            match stage.took {
                Some(took) if stage.failed => write!(f, "{} not done after {} ms", stage.name, took.as_millis())?,
                Some(took) => write!(f, "{} {} ms", stage.name, took.as_millis())?,
                None => write!(f, "{} still running (began at {} ms)", stage.name, (stage.began - first.began).as_millis())?,
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_stop_that_was_dropped_says_which_stage_it_was_in() {
        let stopping = Stopping::default();
        assert_eq!(stopping.to_string(), "the stop was never taken up");
        stopping.end(REQUESTS);
        stopping.begin(REQUESTS);
        stopping.end(REQUESTS);
        let stop = async {
            tokio::join!(stopping.during("alerts write", async {}), stopping.during("history flush", std::future::pending::<()>()))
        };
        assert!(tokio::time::timeout(Duration::from_millis(5), stop).await.is_err());
        let text = stopping.to_string();
        let said: Vec<&str> = text.split(", ").collect();
        assert!(said.len() == 3 && said[0].starts_with("open requests ") && said[1].starts_with("alerts write "), "{text}");
        assert!(said[2].starts_with("history flush still running (began at "), "{text}");
        stopping.failed("alerts write");
        assert!(stopping.to_string().contains("alerts write not done after "), "{stopping}");
    }
}
