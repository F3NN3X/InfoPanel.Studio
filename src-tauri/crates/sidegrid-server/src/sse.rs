// The event streams (`/events/*`): `data: <JSON>\n\n` per event, a `: keep-alive` comment every 15 s, open until the
// client goes away or the server stops.

use std::any::Any;
use std::convert::Infallible;
use std::time::Duration;

use axum::body::{Body, Bytes};
use axum::http::Response;
use tokio::sync::{broadcast, mpsc, watch};
use tokio::time::{interval_at, Instant, Interval};

const KEEP_ALIVE: Duration = Duration::from_secs(15);

/// One event's bytes.
pub fn event(data: &str) -> Bytes {
    Bytes::from(format!("data: {data}\n\n"))
}

struct Stream {
    rx: mpsc::UnboundedReceiver<Bytes>,
    keep_alive: Interval,
    shutdown: watch::Receiver<bool>,
    /// Whatever must live as long as the stream (its client count, its listener registration).
    _guards: Box<dyn Any + Send>,
}

/// The stream's response: the events sent on `rx`, then keep-alives, until the client closes or `shutdown` is set.
pub fn response(rx: mpsc::UnboundedReceiver<Bytes>, shutdown: watch::Receiver<bool>, guards: Box<dyn Any + Send>) -> Response<Body> {
    let state = Stream { rx, keep_alive: interval_at(Instant::now() + KEEP_ALIVE, KEEP_ALIVE), shutdown, _guards: guards };
    let body = futures_util::stream::unfold(state, |mut s| async move {
        let next = tokio::select! {
            _ = s.shutdown.wait_for(|stop| *stop) => None,
            event = s.rx.recv() => event,
            _ = s.keep_alive.tick() => Some(Bytes::from_static(b": keep-alive\n\n")),
        };
        next.map(|bytes| (Ok::<_, Infallible>(bytes), s))
    });
    Response::builder()
        .status(200)
        .header("Content-Type", "text/event-stream")
        .header("Cache-Control", "no-store")
        .header("Connection", "keep-alive")
        .body(Body::from_stream(body))
        .unwrap_or_default()
}

struct Latest {
    rx: watch::Receiver<Bytes>,
    first: bool,
    keep_alive: Interval,
    shutdown: watch::Receiver<bool>,
    _guards: Box<dyn Any + Send>,
}

/// Like `response`, for a state where only the newest matters: the stream sends the value `rx` holds now, then each
/// newer one. A reader that falls behind skips the values in between, so nothing queues up for it.
pub fn latest_response(rx: watch::Receiver<Bytes>, shutdown: watch::Receiver<bool>, guards: Box<dyn Any + Send>) -> Response<Body> {
    let state = Latest { rx, first: true, keep_alive: interval_at(Instant::now() + KEEP_ALIVE, KEEP_ALIVE), shutdown, _guards: guards };
    let body = futures_util::stream::unfold(state, |mut s| async move {
        let next = if std::mem::take(&mut s.first) {
            Some(s.rx.borrow_and_update().clone())
        } else {
            tokio::select! {
                _ = s.shutdown.wait_for(|stop| *stop) => None,
                changed = s.rx.changed() => changed.ok().map(|()| s.rx.borrow_and_update().clone()),
                _ = s.keep_alive.tick() => Some(Bytes::from_static(b": keep-alive\n\n")),
            }
        };
        next.map(|bytes| (Ok::<_, Infallible>(bytes), s))
    });
    Response::builder()
        .status(200)
        .header("Content-Type", "text/event-stream")
        .header("Cache-Control", "no-store")
        .header("Connection", "keep-alive")
        .body(Body::from_stream(body))
        .unwrap_or_default()
}

/// One event of a sequenced stream: its number, and its bytes. The numbers rise with each event.
pub type Sequenced = (u64, Bytes);

struct Broadcast {
    rx: broadcast::Receiver<Sequenced>,
    first: Option<Bytes>,
    /// The number of the newest state this reader has been sent: an event numbered at or below it is older and is dropped.
    seen: u64,
    resync: Box<dyn Fn() -> Sequenced + Send>,
    keep_alive: Interval,
    shutdown: watch::Receiver<bool>,
    _guards: Box<dyn Any + Send>,
}

/// Like `response`, for changes that each matter (a delta the reader must not miss): the stream sends `first`, then each event
/// of `rx` newer than it. A reader that falls behind loses events, so it is sent `resync()` (the whole state as of now, with
/// its number) in their place, and the events still queued from before that number are dropped: one that removes what the
/// state has since put back would undo it.
pub fn broadcast_response(
    first: Sequenced,
    rx: broadcast::Receiver<Sequenced>,
    resync: Box<dyn Fn() -> Sequenced + Send>,
    shutdown: watch::Receiver<bool>,
    guards: Box<dyn Any + Send>,
) -> Response<Body> {
    let (seen, first) = first;
    let state = Broadcast {
        rx,
        first: Some(first),
        seen,
        resync,
        keep_alive: interval_at(Instant::now() + KEEP_ALIVE, KEEP_ALIVE),
        shutdown,
        _guards: guards,
    };
    let body = futures_util::stream::unfold(state, |mut s| async move {
        let next = loop {
            if let Some(first) = s.first.take() {
                break Some(first);
            }
            tokio::select! {
                _ = s.shutdown.wait_for(|stop| *stop) => break None,
                event = s.rx.recv() => match event {
                    Ok((n, bytes)) if n > s.seen => {
                        s.seen = n;
                        break Some(bytes);
                    }
                    Ok(_) => {}
                    Err(broadcast::error::RecvError::Lagged(_)) => {
                        let (n, bytes) = (s.resync)();
                        s.seen = n;
                        break Some(bytes);
                    }
                    Err(broadcast::error::RecvError::Closed) => break None,
                },
                _ = s.keep_alive.tick() => break Some(Bytes::from_static(b": keep-alive

")),
            }
        };
        next.map(|bytes| (Ok::<_, Infallible>(bytes), s))
    });
    Response::builder()
        .status(200)
        .header("Content-Type", "text/event-stream")
        .header("Cache-Control", "no-store")
        .header("Connection", "keep-alive")
        .body(Body::from_stream(body))
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use futures_util::StreamExt;

    #[tokio::test]
    async fn a_reader_that_fell_behind_gets_only_the_newest_value() {
        let (tx, rx) = watch::channel(event("1"));
        let (_stop, shutdown) = watch::channel(false);
        let mut body = latest_response(rx, shutdown, Box::new(())).into_body().into_data_stream();
        tx.send_replace(event("2"));
        tx.send_replace(event("3"));
        assert_eq!(body.next().await.unwrap().unwrap(), event("3"), "the current one first, with 1 and 2 skipped");
        tx.send_replace(event("4"));
        assert_eq!(body.next().await.unwrap().unwrap(), event("4"));
    }

    #[tokio::test]
    async fn a_broadcast_reader_that_fell_behind_is_resynced_and_the_older_events_are_dropped() {
        let (tx, rx) = broadcast::channel(4);
        let (_stop, shutdown) = watch::channel(false);
        // The state has "a" in it, as of event 4: the events queued from before it must not reach the reader, a removal of "a" among them.
        let mut body = broadcast_response((0, event("0")), rx, Box::new(|| (4, event("whole with a"))), shutdown, Box::new(()))
            .into_body()
            .into_data_stream();
        assert_eq!(body.next().await.unwrap().unwrap(), event("0"));
        for (n, what) in [(1, "add a"), (2, "x"), (3, "remove a"), (4, "add a again"), (5, "five"), (6, "six")] {
            tx.send((n, event(what))).unwrap();
        }
        // Capacity 4: events 1 and 2 were lost, 3 to 6 are still queued.
        assert_eq!(body.next().await.unwrap().unwrap(), event("whole with a"));
        assert_eq!(body.next().await.unwrap().unwrap(), event("five"), "3 and 4 are older than the state it was sent");
        assert_eq!(body.next().await.unwrap().unwrap(), event("six"));
    }
}
