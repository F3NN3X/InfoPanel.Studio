// The Steam routes (see the top of steam/mod.rs). The writes are guarded like Twitch's and YouTube's (POST, this machine unless
// remote editing is on, `X-Dashboard-Control`); the callback is a plain GET navigation, answered to this machine only and only
// for the state we issued. Nothing here carries the key.

use axum::body::Body;
use axum::http::{Method, Response};
use serde_json::{json, Value};

use super::NAMESPACE;
use crate::config::now_ms;
use crate::http::{self, Req};
use crate::twitch::routes::guarded_body;
use crate::App;

/// /api/steam and below.
pub async fn handle(app: &App, mut req: Req) -> std::io::Result<Response<Body>> {
    let steam = &app.steam;
    Ok(match req.path.as_str() {
        // the account and the last error only to this computer (or with remote editing on): a kiosk reads `/events/steam`
        "/api/steam" if req.method == Method::GET => http::json(200, &steam.status(app.refuse_remote_edit(&req).is_none())),
        "/api/steam" => http::empty(405),
        "/api/steam/accounts" => {
            if req.method != Method::GET {
                return Ok(http::empty(405));
            }
            // persona names from this PC's Steam client: not for a kiosk on the LAN
            if let Some(response) = app.refuse_remote_edit(&req) {
                return Ok(response);
            }
            // the registry and a file: off the async workers
            let detecting = std::sync::Arc::clone(steam);
            let found = tokio::task::spawn_blocking(move || detecting.detect()).await.unwrap_or_default();
            let accounts: Vec<Value> = found
                .accounts
                .iter()
                .map(|a| json!({ "steamId": a.steam_id, "personaName": a.persona_name, "active": a.active, "mostRecent": a.most_recent }))
                .collect();
            http::json(200, &json!({ "installed": found.installed, "accounts": accounts }))
        }
        "/api/steam/resolve" => {
            let body = match guarded_body(app, &mut req).await {
                Ok(body) => body,
                Err(response) => return Ok(response),
            };
            let Some(body) = crate::json::parse(&body).filter(Value::is_object) else {
                return Ok(http::text(400, "expected a JSON object"));
            };
            let input = body.get("input").and_then(Value::as_str).unwrap_or("");
            let key = body.get("key").and_then(Value::as_str).map(str::trim);
            match steam.resolve(input, key).await {
                Ok(id) => http::json(200, &json!({ "steamId": id })),
                Err((status, why)) => http::text(status, why),
            }
        }
        "/api/steam/signin" => {
            if let Err(response) = guarded_body(app, &mut req).await {
                return Ok(response);
            }
            if !steam.enabled() {
                return Ok(http::text(403, "Steam is off on this server (STEAM=off)."));
            }
            http::json(200, &json!({ "authUrl": steam.signin(app.port, now_ms()).as_str() }))
        }
        "/api/steam/callback" => {
            if req.method != Method::GET {
                return Ok(http::empty(405));
            }
            if !req.is_loopback() {
                return Ok(http::text(403, "The Steam sign-in finishes on the PC running InfoPanel Studio."));
            }
            let query = req.search.strip_prefix('?').unwrap_or(&req.search);
            let params: Vec<(String, String)> = url::form_urlencoded::parse(query.as_bytes()).into_owned().collect();
            match steam.callback(&params, now_ms()).await {
                Ok(id) => match app.extras.integrations.set_steam_id(&id) {
                    Ok(()) => crate::youtube::routes::page(
                        200,
                        "Signed in through Steam — you can close this tab",
                        "InfoPanel Studio now reads this account.",
                    ),
                    Err(e) => crate::youtube::routes::page(500, "The account could not be saved", &e.to_string()),
                },
                Err(why) => crate::youtube::routes::page(400, "Steam sign-in didn't finish", &why),
            }
        }
        _ => http::empty(404),
    })
}

/// GET /events/steam?prefix=...: the readings under the prefix (all of `steam.` when none), then what changes.
pub fn handle_events(app: &App, req: &Req) -> Response<Body> {
    crate::weather::events(app, app.steam.subscribe(), req, NAMESPACE, "steam")
}
