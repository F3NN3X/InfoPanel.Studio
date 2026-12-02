-- Steam (steam/sessions.rs): the games played, as Steam's player summary showed them, and the achievement schemas fetched.
-- Times are epoch ms. One open session per account at most (`ended_at` NULL); `last_seen` is when it was last seen running,
-- so a session left open by a stop or a crash is closed at that time on the next start.

CREATE TABLE steam_sessions (
    steam_id TEXT NOT NULL,
    app_id BIGINT NOT NULL,
    name TEXT NOT NULL,
    started_at BIGINT NOT NULL,
    last_seen BIGINT NOT NULL,
    ended_at BIGINT,
    PRIMARY KEY (steam_id, started_at)
);

-- GetSchemaForGame's answer for a game (its achievements' names and icons), fetched again after a week.
CREATE TABLE steam_app_schema (
    app_id BIGINT PRIMARY KEY,
    fetched_at BIGINT NOT NULL,
    json TEXT NOT NULL
);
