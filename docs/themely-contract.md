<!-- Mirrored from themely.dev's repository, _docs/contracts/infopanel-package-api.md at 32f79b66 (main, PR #161). Themely owns this
     document: change it there, then copy it here. The package format it refers to is this repository's docs/package-format.md. -->

# Themely ↔ InfoPanel Studio: the package API contract

**Contract 1.** This document is the HTTP contract between themely.dev and InfoPanel Studio for
widget and theme packages. It is mirrored to InfoPanel Studio as `docs/themely-contract.md`, so it
stands alone. The two sides own different things:

- **InfoPanel Studio owns the package format** (`docs/package-format.md`, implemented by the
  `ips-package` crate): manifests, archive rules, grants, the signed manifest, the statement and
  the catalog schema. When this document repeats any of that, the format document wins.
- **Themely owns the HTTP API**: the endpoints, auth, JSON shapes, error codes, sequence and expiry
  rules, and keys.

Base URL: `https://themely.dev/api/v1`. Every response is JSON unless noted. Every path segment that
is a package id or a version is URL-encoded.

## Contents

- [Trust model](#trust-model)
- [Signing](#signing)
- [Keys and rotation](#keys-and-rotation)
- [The catalog](#the-catalog)
- [The revoke list](#the-revoke-list)
- [Packages](#packages)
- [Auth: tokens and the device sign-in](#auth-tokens-and-the-device-sign-in)
- [Submissions](#submissions)
- [Errors](#errors)
- [Rate limits](#rate-limits)
- [Changes needed in InfoPanel Studio](#changes-needed-in-infopanel-studio)
- [Changing this contract](#changing-this-contract)

## Trust model

The app trusts only what it verifies itself:

| Data | Trusted because |
| --- | --- |
| `catalog.json` | Themely's `ED` minisign signature with a pinned key, a `sequence` at least the highest seen, an `expiresAt` in the future |
| A package ZIP | Its SHA-256 equals the catalog's `sha256` for that version, and the grants the app computes equal the listed `grants` |
| `themely.json` | Themely's signature, a `manifestSha256` that matches the files, and a `grantsHash` that matches the grants |
| `revoked.json` | Themely's signature, a `version` not lower than the last held, an `expires` in the future |
| Display data (`/packages/{id}`, `/search`) | **Never trusted.** Shown only. |

The app installs only bytes it verified itself. No endpoint redirects a download.

## Signing

Every signature is minisign's pre-hashed `ED` algorithm: Ed25519 over the BLAKE2b-512 of the
message. The global signature covers the signature and the trusted comment. The legacy `Ed`
algorithm is never used. **Canonical JSON** is `ips_package::sign::canonical_json`:
- object keys sorted (ASCII only);
- no whitespace;
- strings escaped as `JSON.stringify` does;
- numbers whole and non-negative.

| What | Signed bytes | Trusted comment |
| --- | --- | --- |
| `catalog.json` | `"infopanel-studio catalog 1\n"` + **the file's exact bytes** | `catalog <sequence>` |
| `themely.json`'s `statement` | `"infopanel-studio package review 1\n"` + canonical JSON of the statement | `<packageId> <version> <reviewLevel>` |
| `revoked.json`'s `list` | `"infopanel-studio pack revocations 1\n"` + canonical JSON of the list | `revocations <sequence>` |
| A publisher's `package.minisig` (not Themely's) | `"infopanel-studio package 1\n"` + canonical signed manifest | the publisher's choice |

Trusted comments are informational. Verify the bytes, never the comment.

**The statement** has exactly these fields, and a verifier refuses any other:

```json
{
  "kind": "widget",
  "packageId": "plugin.alice.gpu-temps",
  "version": "1.0.0",
  "manifestSha256": "<sha256 of the signed manifest's bytes, domain included>",
  "grantsHash": "<sha256 of the sorted grants joined with \\n>",
  "publisherKeyId": "6DA7AFC0E2929A2E",
  "checksVersion": 1,
  "reviewLevel": "reviewed",
  "sourceHash": "<sha256 of the ZIP Themely serves>",
  "issuedAt": "2026-12-01T12:00:00Z"
}
```

- `publisherKeyId` is `null`, and `themely.json`'s `publisherKey` is `null`, when the package has
  no publisher signature. The author's Themely account vouches for them instead.
- When it is set, Themely verified `package.minisig` against one of the author's registered keys
  at ingest.
- `reviewLevel` is `automated` (checks only) or `reviewed` (a person reviewed these exact files and
  grants).
- `sourceHash` equals the catalog's `sha256` for the version.
- Themely countersigns only packages in the new format (`widget.json` / `theme.json`), never legacy
  `pack.json` packs.

**Test vectors.** Themely's tests reproduce and verify InfoPanel Studio's fixtures:
- `tests/fixtures/widgets/canonical-vector.json`;
- `tests/fixtures/packages/canonical-vector.json`;
- `tests/fixtures/packages/{verified,checked}/themely.json`;
- `tests/fixtures/packages/catalog.json` with its `.minisig`.

They live in Themely's `lib/packages/signing.test.ts`. Ed25519 is deterministic: Themely's signer,
given the seed and id of InfoPanel's Rust test signer (`testing::Signer::new(n)`: 32 and 8 bytes
of `n`), writes the same `.minisig` text.

## Keys and rotation

- **Format.** Themely's keys are minisign Ed25519 keys. The public key is the usual line
  `RW…` (base64 of `"Ed"`, the 8-byte id and the 32-byte key). Its id is printed as minisign
  prints it: 16 hex digits, the id read little-endian.
- **Pinning.** The app pins a **list** of Themely public keys (`ips_package::Ring.themely`) and
  accepts a signature from any of them. It never fetches keys at runtime.
- **Published for reference.** `GET /keys.json` answers
  `{ "keys": [{ "keyId", "key", "status": "active" | "next" }] }`. It is for people and CI only:
  the app ignores it.
- **Rotation:**
  1. Themely generates the next key and configures it as standby
     (`THEMELY_SIGNING_KEY_NEXT`). It then appears in `keys.json` as `next`.
  2. InfoPanel Studio ships a release that pins both keys.
  3. Once that release is widely installed, Themely makes the next key active. The catalog, new
     statements and the revoke list are signed with it from the next rebuild.
  4. The old public key stays pinned while statements it signed are still installed. Re-signing
     a version produces a new statement with the new key.
- **Compromise.** The app's update-shipped revoke list removes a leaked key. Themely rotates at
  once.

## The catalog

```
GET /catalog.json
GET /catalog.json.minisig
GET /catalog/{sequence}.json
GET /catalog/{sequence}.json.minisig
```

The shape is InfoPanel Studio's catalog schema 1:

```json
{
  "schema": 1,
  "sequence": 418,
  "issuedAt": "2026-12-01T12:00:00Z",
  "expiresAt": "2026-12-31T12:00:00Z",
  "packages": [{
    "id": "plugin.alice.gpu-temps",
    "kind": "widget",
    "title": "GPU temperatures",
    "author": { "login": "alice", "verified": true },
    "latest": "1.0.0",
    "versions": [{
      "version": "1.0.0", "minAppVersion": "1.5.0",
      "sha256": "<sha256 of the ZIP>", "size": 18233,
      "grants": ["permission:storage", "sensors:libre.gpu."],
      "grantsHash": "…", "reviewLevel": "reviewed",
      "download": "/api/v1/packages/plugin.alice.gpu-temps/1.0.0.zip",
      "statement": "/api/v1/packages/plugin.alice.gpu-temps/1.0.0/themely.json"
    }],
    "pulled": [{ "version": "0.9.0", "reason": "Sent sensor names to an outside host", "at": "2026-11-20T09:00:00Z" }]
  }]
}
```

- **What is listed.** Packages whose Themely product is published and not archived, plus any
  package with a pulled version, whatever happened to its product since. Such an entry has
  `versions: []` and `latest: ""`, so the app keeps disabling the pulled versions. `versions`
  holds every signed, unpulled version whose file is kept, newest first. `latest` is the first of
  them, or `""` when every version is pulled. `minAppVersion` may be `null`.
- **Login.** `author.login` is the publisher name in the package ids.
- **Download paths.** `download` and `statement` are paths relative to the catalog's origin.
- **Sequence.** It is stored with each snapshot and strictly rising, allocated under a lock, so no
  two catalogs share one. Snapshots are kept unchanged forever: `/catalog/{sequence}.json` always
  returns the bytes signed for that sequence.
- **Expiry.** `expiresAt` is `issuedAt` + 30 days. Themely re-signs at least weekly (hourly job;
  a catalog older than 7 days is re-signed even when nothing changed), so a current catalog always
  has more than 3 weeks left. An expired catalog still applies `pulled` but offers no installs or
  updates.
- **Rebuilds.** A rebuild follows each publish, approval, review upgrade and pull. A product's
  publish or unpublish is picked up within an hour. Content changes give a new `sequence`;
  unchanged content doesn't.
- **Caching.** `catalog.json` and its `.minisig` are served with a strong `ETag` (the sha256 of the
  body), `304` on `If-None-Match`, `Cache-Control: public, max-age=60, s-maxage=300,
  stale-while-revalidate=60`, and `X-Catalog-Sequence`. The by-sequence files are `public,
  max-age=31536000, immutable`.
- **CDN races.** Behind a CDN, `catalog.json` and `catalog.json.minisig` can come from two
  different rebuilds. A catalog whose signature doesn't verify is then not an attack. Fetch
  `/catalog/{X-Catalog-Sequence}.json.minisig` (or keep the last good catalog) and retry.
- **Unknown fields.** Within schema 1, the app ignores fields it doesn't know, so Themely may add
  display fields. A field the app must act on needs schema 2.
- **No catalog yet.** `503 unavailable` while signing isn't set up.

## The revoke list

`GET /revoked.json` serves InfoPanel Studio's legacy revoke-list format (`pack_revocation.rs`).
It is signed with each catalog snapshot:

```json
{
  "list": {
    "format": 1,
    "version": 418,
    "expires": "2026-12-31T12:00:00Z",
    "keys": [{ "key": "RW…", "reason": "lost laptop" }],
    "packs": [{ "id": "plugin.alice.gpu-temps", "version": "0.9.0", "manifestSha256": "…", "reason": "…" }]
  },
  "minisign": "<signature over the revocations domain + canonical list>"
}
```

- `version` is the catalog sequence, so it only rises. `expires` is the catalog's `expiresAt`.
- `packs` lists every pulled version, for good, even after its product is unpublished, archived or
  deleted.
- `keys` lists the authors' revoked publisher keys, but only keys that signed a version Themely
  countersigned. An author proves a key is theirs when adding it, by signing a challenge bound to
  their account, so nobody can get someone else's key revoked.
- Caching: `public, max-age=300, s-maxage=900`.

## Packages

### `GET /packages/{id}`

Display data. It is unsigned and never trusted.

```json
{
  "id": "plugin.alice.gpu-temps", "kind": "widget", "title": "GPU temperatures",
  "description": "…", "shortDescription": "…",
  "url": "https://themely.dev/product/…",
  "icon": "https://…", "screenshots": ["https://…"],
  "author": { "login": "alice", "name": "Alice", "verified": true, "url": "https://themely.dev/authors/alice" },
  "price": 0, "isFree": true,
  "rating": { "average": 4.5, "count": 12 }, "downloads": 340,
  "latest": "1.0.0",
  "versions": [{ "version": "1.0.0", "minAppVersion": "1.5.0", "reviewLevel": "reviewed", "changelog": "…", "releasedAt": "…" }]
}
```

The author's `name` follows their privacy settings, and `url` is null for a private profile. The
response is `404 not_found` for an id that isn't a published package.

### `GET /packages/{id}/{version}.zip`

The archive, **streamed with no redirect**:
- `200` with `Content-Type: application/zip`, `Content-Length`, `X-Package-SHA256` (informational;
  check the catalog's), `Cache-Control: private, no-store`;
- `410 pulled` with `{ error, reason }` for a pulled version;
- `404 not_found` otherwise.

| Package | Request | Answer |
| --- | --- | --- |
| Free | no `Authorization` | 200 |
| Free | a `download` token | 200 (recorded as that user's) |
| Paid | no `Authorization` | `401 unauthorized`, `WWW-Authenticate: Bearer realm="themely", scope="download"` |
| Paid | a token of another scope | `403 insufficient_scope` |
| Paid | a `download` token, no unrefunded purchase | `403 not_purchased` |
| Paid | a `download` token and a purchase (or the author, or an admin) | 200 |
| Any | an unknown, revoked or expired token | `401 unauthorized` |

Every 200 is recorded in Themely's download counts. A purchase's download allowance applies, and
when it is used up the answer is `429 rate_limited`.

### `GET /packages/{id}/{version}/themely.json`

`{ "statement", "publisherKey", "minisign" }`. `publisherKey` is a minisign key line or `null`.

- A pulled version keeps its statement, so the app can recognise what it disables.
- After an `automated` → `reviewed` upgrade the document changes: it is a new statement with a new
  `issuedAt`.
- Caching: `public, max-age=300`.

### `GET /search?q=&kind=widget|theme`

`{ "results": [{ "id", "kind", "title", "shortDescription", "author" }] }`, at most 50 results,
matched on title or id. It is display data.

## Auth: tokens and the device sign-in

**Tokens.**
- A token is `thm_pub_<43 base64url chars>` (scope `publish`) or `thm_app_<43>` (scope
  `download`), sent as `Authorization: Bearer <token>`.
- Themely stores only its SHA-256.
- A token has exactly one scope. It can be revoked by its user at any time, and may expire
  (`download` tokens after a year).
- A `publish` token also needs its user to be a Themely author.

**The device sign-in** (RFC 8628). The app gets a `download` token.

```
POST /device/code            form or JSON: client_id=infopanel-studio[&scope=download]
→ 200 { "device_code", "user_code": "BCDF-2345", "verification_uri": "https://themely.dev/device",
        "verification_uri_complete": "https://themely.dev/device?code=BCDF-2345",
        "expires_in": 600, "interval": 5 }

POST /device/token           grant_type=urn:ietf:params:oauth:grant-type:device_code
                             &device_code=…&client_id=infopanel-studio
→ 200 { "access_token": "thm_app_…", "token_type": "Bearer", "scope": "download", "expires_in": 31536000 }
→ 400 { "error": "authorization_pending" | "slow_down" | "access_denied" | "expired_token"
                 | "invalid_grant" | "unsupported_grant_type", "error_description" }
→ 401 { "error": "invalid_client" }
```

- These two endpoints use RFC 8628's `{ error, error_description }` shape, not
  [Themely's](#errors).
- The user approves or denies at `/device` while signed in to Themely.
- **Polling:** poll no faster than `interval` seconds. A poll that is too fast answers `slow_down`
  and adds 5 seconds to the interval, as RFC 8628 says.
- **One-time redemption:** the device code is redeemed once. The next poll is `invalid_grant`.
- **Expiry:** an unapproved code expires after 10 minutes.
- Users see and revoke the app's tokens in Account settings › Security › Connected apps.
- The app keeps the token server-side.

## Submissions

```
POST /submissions            Authorization: Bearer thm_pub_…
  multipart/form-data: file=<package.zip> [changelog=<text>]
  or application/json: { "githubReleaseUrl": "https://github.com/<owner>/<repo>/releases/download/<tag>/<file>.zip", "changelog"? }
```

The pipeline:
1. **Limits.** The archive is at most 8 MiB. The request must carry a `Content-Length`, and the
   body is read under a cap whatever the header says.
2. **Checks.** Themely runs `ips-package check`, the same binary and rules as the app.
3. **Refusals.** It refuses the submission when:
   - the id's publisher isn't the author's publisher name;
   - the id belongs to another author's product;
   - the version isn't higher than every version on record;
   - the ZIP carries a `themely.json`;
   - its `package.minisig` doesn't verify with one of the author's registered publisher keys.
4. **Product.** A new id creates a draft Themely product. Otherwise the version is added to the
   id's product.
5. **Background.** A theme's content check and the virus scan run in the background.

**Answers.**
- `202` returns:

  ```json
  { "submission": { "id", "productId", "packageId", "version", "status": "pending",
                    "reviewLevel": null, "reviewNote": null,
                    "check": { "status": "passed" | "pending", "report": { "package": <ips-package report> } },
                    "scan": { "status": "pending" }, "pulled": null, "created": true, "sha256": "…" },
    "statusUrl": "https://themely.dev/api/v1/submissions/<id>" }
  ```

- A refusal answers with an error and, when the checker ran, `"report": <ips-package check --json>`:

  | Status | Codes |
  | --- | --- |
  | 400 | `bad_request` |
| 411 | `bad_request` (no `Content-Length`: the body must declare its size) |
  | 401 / 403 | auth |
  | 403 | `namespace_denied`, `forbidden` |
  | 409 | `version_rejected` (not higher, already exists, or one already waiting for review) |
  | 413 | `too_large`, `quota_exceeded` |
  | 415 | `bad_request` (not multipart or JSON) |
  | 422 | `invalid_package`, `id_mismatch`, `not_a_package`, `bad_signature` |
  | 503 | `checker_unavailable`, `signing_unavailable` |

**`GET /submissions/{id}`** (the same publish token, own submissions only) returns
`{ "submission": … }` as above, with `status` one of:
- `pending`: checks running, or waiting for review;
- `live`;
- `superseded`;
- `rejected`, with `reviewNote`.

A version goes live **signed `automated`** when its product is public, an earlier version is
signed and not pulled, it adds no grant, and Themely's version rules allow it. Otherwise a
moderator reviews it and it is signed **`reviewed`**.

## Errors

Every endpoint except the two device endpoints answers errors as
`{ "error": { "code", "message" } }`, sometimes with extra fields (`reason`, `report`), and
`Cache-Control: no-store`. The codes are:

| Code | HTTP | Meaning |
| --- | --- | --- |
| `bad_request` | 400 / 415 | The request is malformed |
| `unauthorized` | 401 | No token, or an unknown, revoked or expired one |
| `insufficient_scope` | 403 | The token's scope doesn't allow this |
| `not_purchased` | 403 | A paid package the user hasn't bought |
| `forbidden` | 403 | Not the user's product |
| `namespace_denied` | 403 | The id's publisher isn't the user's, or is reserved |
| `not_found` | 404 | No such published package, version, snapshot or submission |
| `version_rejected` | 409 | The version isn't accepted on this track |
| `pulled` | 410 | The version was pulled. `reason` says why |
| `too_large` / `quota_exceeded` | 413 | Over 8 MiB, or the author's storage is full |
| `invalid_package` / `id_mismatch` / `not_a_package` / `bad_signature` | 422 | The package was refused |
| `rate_limited` | 429 | See `Retry-After` |
| `unavailable` / `checker_unavailable` / `signing_unavailable` | 503 | No catalog signed yet, package checks are down, or signing isn't set up |

## Rate limits

Limits are counted per hashed client network unless noted. A `429` carries `Retry-After`.

| Endpoints | Limit |
| --- | --- |
| Catalog, revoke list, packages, statements, search, submission status | 120 a minute (`package_api`) |
| Anonymous ZIP downloads | Themely's anonymous download limits (default 30 an hour per network, 300 per IPv6 /48) |
| ZIP downloads with a token | 60 an hour per user and package (`package_download`) |
| `POST /device/code` | 10 an hour |
| `POST /device/token` | 30 a minute per device code |
| `POST /submissions` | 20 an hour per user |

A CDN in front absorbs most catalog traffic. The app should fetch the catalog with
`If-None-Match`.

## Changes needed in InfoPanel Studio

Themely implements the format exactly as `docs/package-format.md` and `ips-package` define it. No
format change was needed. What the app still needs to do:

1. **Pin Themely's public key lines** in `ips_package::Ring.themely` once Themely's owner generates
   them (`minisign -G -W`). They will be sent over. Until then, debug builds can use a test key.
2. **Turn on the revoke-list fetch.** `pack_revocation::URL` already points at
   `https://themely.dev/api/v1/revoked.json`. It stays off until the key is pinned.
3. **Device sign-in.** Use `client_id=infopanel-studio`, keep only the `download` token, and send it
   only to `themely.dev`.
4. **Downloads.** Treat a 3xx from `/packages/{id}/{version}.zip` as an error (Themely never sends
   one). Check the ZIP's SHA-256 against the catalog, not against `X-Package-SHA256`.
5. **CDN races.** On a catalog signature mismatch, refetch by `X-Catalog-Sequence`
   (`/catalog/{sequence}.json.minisig`), or keep the last good catalog.
6. **Phase 3.** `theme.json` support in `tools/packs/themely-check.mjs` and a self-contained
   checker build, so Themely's production server can run theme content checks without an
   InfoPanel checkout.

## Changing this contract

- **Additive changes.** New endpoints and new response fields are added without a version bump.
  Clients ignore what they don't know.
- **Breaking changes.** Anything that breaks a client gets a new path (`/api/v2`), and `/api/v1`
  stays until the app versions that use it are gone.
- **Format changes** (manifests, grants, signing bytes, catalog schema) start in InfoPanel Studio's
  `docs/package-format.md`. They reach Themely only after the app that reads them has shipped.
