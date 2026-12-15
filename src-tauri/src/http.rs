// A minimal HTTP/1.1 GET for the app's own server (health and debug stats). Loopback or a
// local address only, so no TLS, redirects or keep-alive.

use std::io::{ErrorKind, Read, Write};

/// The most a probe reads from a response.
const MAX_RESPONSE: u64 = 64 * 1024;
use std::net::{TcpStream, ToSocketAddrs};
use std::time::Duration;

#[derive(Debug, Clone, PartialEq)]
pub struct Response {
    pub status: u16,
    pub body: String,
}

#[derive(Debug, Clone, PartialEq)]
pub enum HttpError {
    /// Nothing listens on the port.
    Refused,
    /// Something accepted the connection but did not answer in time.
    Timeout,
    Other(String),
}

/// Windows retries a refused loopback connection for about two seconds before reporting it, so
/// connecting gets this much longer than the answer.
const CONNECT_GRACE: Duration = Duration::from_secs(3);

/// GET `path` from `host:port` (`host` as in a URL, IPv6 in brackets); `timeout` bounds the answer.
pub fn get(host: &str, port: u16, path: &str, timeout: Duration) -> Result<Response, HttpError> {
    request("GET", host, port, path, None, timeout)
}

/// POST a JSON `body` to `path` with the server's control-write header (`X-Dashboard-Control`).
pub fn post_control(host: &str, port: u16, path: &str, body: &str, timeout: Duration) -> Result<Response, HttpError> {
    request("POST", host, port, path, Some(body), timeout)
}

/// The request text for `method`: a body brings its JSON headers.
pub fn request_text(method: &str, authority: &str, path: &str, body: Option<&str>) -> String {
    let mut text = format!("{method} {path} HTTP/1.1\r\nHost: {authority}\r\nAccept: application/json\r\nConnection: close\r\n");
    match body {
        Some(body) => text
            .push_str(&format!("Content-Type: application/json\r\nX-Dashboard-Control: 1\r\nContent-Length: {}\r\n\r\n{body}", body.len())),
        None => text.push_str("\r\n"),
    }
    text
}

fn request(method: &str, host: &str, port: u16, path: &str, body: Option<&str>, timeout: Duration) -> Result<Response, HttpError> {
    let authority = format!("{host}:{port}");
    let addr = authority
        .to_socket_addrs()
        .map_err(|e| HttpError::Other(e.to_string()))?
        .next()
        .ok_or_else(|| HttpError::Other(format!("no address for {authority}")))?;
    let mut stream = TcpStream::connect_timeout(&addr, timeout + CONNECT_GRACE).map_err(|e| match e.kind() {
        ErrorKind::ConnectionRefused => HttpError::Refused,
        ErrorKind::TimedOut | ErrorKind::WouldBlock => HttpError::Timeout,
        _ => HttpError::Other(e.to_string()),
    })?;
    let io = |e: std::io::Error| match e.kind() {
        ErrorKind::TimedOut | ErrorKind::WouldBlock => HttpError::Timeout,
        _ => HttpError::Other(e.to_string()),
    };
    stream.set_read_timeout(Some(timeout)).map_err(io)?;
    stream.set_write_timeout(Some(timeout)).map_err(io)?;
    stream.write_all(request_text(method, &authority, path, body).as_bytes()).map_err(io)?;
    // A health answer is tiny; never buffer an endless body from whatever holds the port.
    let mut raw = Vec::new();
    stream.take(MAX_RESPONSE).read_to_end(&mut raw).map_err(io)?;
    parse_response(&raw).ok_or_else(|| HttpError::Other("malformed HTTP response".into()))
}

/// Status and body of a complete response (chunked bodies decoded).
pub fn parse_response(raw: &[u8]) -> Option<Response> {
    let split = raw.windows(4).position(|w| w == b"\r\n\r\n")?;
    let head = std::str::from_utf8(&raw[..split]).ok()?;
    let body = &raw[split + 4..];
    let mut lines = head.split("\r\n");
    let status = lines.next()?.split_whitespace().nth(1)?.parse().ok()?;
    let chunked = lines.any(|l| {
        let (name, value) = l.split_once(':').unwrap_or((l, ""));
        name.trim().eq_ignore_ascii_case("transfer-encoding") && value.to_ascii_lowercase().contains("chunked")
    });
    let body = if chunked { decode_chunked(body)? } else { body.to_vec() };
    Some(Response { status, body: String::from_utf8_lossy(&body).into_owned() })
}

fn decode_chunked(mut data: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    loop {
        let end = data.windows(2).position(|w| w == b"\r\n")?;
        let size_line = std::str::from_utf8(&data[..end]).ok()?;
        let size = usize::from_str_radix(size_line.split(';').next()?.trim(), 16).ok()?;
        data = &data[end + 2..];
        if size == 0 {
            return Some(out);
        }
        out.extend_from_slice(data.get(..size)?);
        data = data.get(size + 2..)?;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_a_plain_response() {
        let r = parse_response(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}").unwrap();
        assert_eq!(r, Response { status: 200, body: "{}".into() });
    }

    #[test]
    fn decodes_chunked_bodies() {
        let raw = b"HTTP/1.1 404 Not Found\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n2\r\nde\r\n0\r\n\r\n";
        let r = parse_response(raw).unwrap();
        assert_eq!(r.status, 404);
        assert_eq!(r.body, "abcde");
    }

    #[test]
    fn a_get_has_no_body_and_a_post_carries_the_control_headers() {
        assert_eq!(
            request_text("GET", "127.0.0.1:3922", "/api/x", None),
            "GET /api/x HTTP/1.1\r\nHost: 127.0.0.1:3922\r\nAccept: application/json\r\nConnection: close\r\n\r\n"
        );
        let post = request_text("POST", "127.0.0.1:3922", "/api/control/setup", Some("{}"));
        assert!(post.starts_with("POST /api/control/setup HTTP/1.1\r\n"));
        assert!(post.contains("Content-Type: application/json\r\n") && post.contains("X-Dashboard-Control: 1\r\n"));
        assert!(post.ends_with("Content-Length: 2\r\n\r\n{}"));
    }

    #[test]
    fn post_control_sends_the_body_and_reads_the_answer() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let (mut conn, _) = listener.accept().unwrap();
            let mut buf = [0u8; 2048];
            let n = conn.read(&mut buf).unwrap();
            conn.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 15\r\n\r\n{\"state\":\"ok\"}\n").unwrap();
            String::from_utf8_lossy(&buf[..n]).into_owned()
        });
        let r = post_control("127.0.0.1", port, "/api/control/setup", r#"{"action":"request"}"#, Duration::from_secs(2)).unwrap();
        assert_eq!(r.status, 200);
        assert!(r.body.contains("ok"));
        let seen = server.join().unwrap();
        assert!(seen.starts_with("POST /api/control/setup HTTP/1.1"));
        assert!(seen.contains("X-Dashboard-Control: 1") && seen.ends_with(r#"{"action":"request"}"#));
    }

    #[test]
    fn rejects_garbage() {
        assert!(parse_response(b"hello").is_none());
    }

    #[test]
    fn refused_when_nothing_listens() {
        // Bound but never listening, held until the end: a port bound and dropped can be handed to another
        // test's listener (the tests run in parallel) before the connection lands.
        let socket = socket2::Socket::new(socket2::Domain::IPV4, socket2::Type::STREAM, None).unwrap();
        socket.bind(&std::net::SocketAddr::from(([127, 0, 0, 1], 0)).into()).unwrap();
        let port = socket.local_addr().unwrap().as_socket().unwrap().port();
        let r = get("127.0.0.1", port, "/", Duration::from_millis(500));
        assert_eq!(r, Err(HttpError::Refused));
        drop(socket);
    }
}
