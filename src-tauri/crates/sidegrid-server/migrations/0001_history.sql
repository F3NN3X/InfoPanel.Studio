-- Sensor history (history_store.rs): the readings of the keys a graph or an alert rule reads, in three tiers. Times are
-- epoch ms. Keys are stored once, by an id the server assigns (no AUTOINCREMENT), so a row is a few bytes, not the key's.
-- WITHOUT ROWID is the one SQLite-only word here: the (key_id, ts) primary key is then the table itself, not a second copy.
-- The file is made with auto_vacuum=INCREMENTAL (db.rs, before this runs), so pruned pages go back to the disk.

CREATE TABLE history_keys (
    id BIGINT PRIMARY KEY,
    key TEXT NOT NULL UNIQUE
);

-- A reading when its value changed, or every 30 s while it holds (at most one a second); kept a few hours.
CREATE TABLE history_raw (
    key_id BIGINT NOT NULL,
    ts BIGINT NOT NULL,
    value DOUBLE PRECISION NOT NULL,
    PRIMARY KEY (key_id, ts)
) WITHOUT ROWID;

-- The raw readings rolled up per minute (ts: the minute's start), kept some days. `avg` is time-weighted (each reading
-- counts for as long as it held), `min` and `max` are the readings' own, `n` counts the readings and `ms` is the time
-- they cover: the weight of `avg` when minutes roll up into hours or a read joins them.
CREATE TABLE history_1m (
    key_id BIGINT NOT NULL,
    ts BIGINT NOT NULL,
    avg DOUBLE PRECISION NOT NULL,
    min DOUBLE PRECISION NOT NULL,
    max DOUBLE PRECISION NOT NULL,
    n BIGINT NOT NULL,
    ms BIGINT NOT NULL,
    PRIMARY KEY (key_id, ts)
) WITHOUT ROWID;

-- The minutes rolled up per hour, the same columns, kept.
CREATE TABLE history_1h (
    key_id BIGINT NOT NULL,
    ts BIGINT NOT NULL,
    avg DOUBLE PRECISION NOT NULL,
    min DOUBLE PRECISION NOT NULL,
    max DOUBLE PRECISION NOT NULL,
    n BIGINT NOT NULL,
    ms BIGINT NOT NULL,
    PRIMARY KEY (key_id, ts)
) WITHOUT ROWID;

-- How far each roll-up has run: every bucket before `done_until` is in its tier.
CREATE TABLE history_rollup (
    tier TEXT PRIMARY KEY,
    done_until BIGINT NOT NULL
);
