Test-only TLS material for `routes_connections.rs` (CA pinning): a throwaway CA, a certificate for 127.0.0.1 it signed, its key,
and an unrelated CA. Nothing trusts these outside the tests; the key is public on purpose.
