# Security Specification — QR Check-In & Fixed Booking QR

## Data Invariants
1. `qrCheckins/{token}`: Never listable; unguessable token (16–128 chars); immutable station/rates/createdAt/e2eeKeyId/e2eePublicJwk; terminal states `started` and `cancelled`.
2. `clubMeta/liveStatusV2`: Zero PII. Only exact doc `liveStatusV2` is readable/writable (never listable). Rates must be positive numbers `<= 100000`; `updatedAt == request.time`. May carry optional `e2eeKeyId`, public-only `e2eePublicJwk`, and permanent one-time lock `e2eeIntegrated` (`bool`). Once `existing().e2eeIntegrated == true`, `e2eeIntegrated`, `e2eeKeyId`, and `e2eePublicJwk` are **permanently immutable forever**.
3. `bookingSlotsV2/{slotKey}`: Zero PII (never stores customer name, phone, or booking doc ID). Strict 16-char ID format `^s[12]_[0-9]{8}_([01][0-9]|2[0-3])(00|30)$`. Only valid transitions: create with `status == 'booked'`, `booked -> cancelled`, or `cancelled -> booked`. List queries strictly require `dateKey` string (length 10).
4. `bookingsV2/{bookingId}`: Strict ID (16–128 chars), strict schema with `hasAll`/`hasOnly`, bounded `slotKeys` array (`size() >= 1 && size() <= 4`, first element string), `durationMinutes in [30, 60, 90, 120]`, `customerName` 1–80 chars, `customerPhone` 7–24 chars, `createdAt == request.time`, `updatedAt == request.time`. **Mandatory E2EE envelope on create** (`'e2ee' in incoming() && isValidE2eeEnvelope(incoming().e2ee)`) so customer PII is always encrypted client-side directly to the integrated Owner public key before Firestore write. Only valid transitions: `confirmed -> started` or `confirmed -> cancelled`. `started` and `cancelled` are **terminal states**. No deletes allowed.
5. **Zero-Knowledge E2EE Key Invariant**: `isValidPublicJwk(jwk)` enforces `hasAll` & `hasOnly(['kty', 'n', 'e', 'alg', 'ext'])` with `kty == 'RSA'` and `alg == 'RSA-OAEP-256'`. Private RSA parameters (`d`, `p`, `q`, `dp`, `dq`, `qi`) are mathematically rejected by Firestore rules. Owner private keys stay exclusively on owner devices and transfer only via PBKDF2-SHA-256 (120,000 iterations) + AES-256-GCM passphrase-locked bundles. The public booking portal's one-time integration verifies private key ownership in memory and discards the private key without persisting it.
6. **Zero-Knowledge Encrypted Club Cloud Vault (`/clubVault/{docId}`)**: Stores full club backups as AES-256-GCM ciphertext chunks (`chunk_0..chunk_19`) plus a `manifest` pointing to the RSA-OAEP-wrapped AES key. Never listable; no deletes; strict `hasAll`/`hasOnly`; monotonic `version` prevents stale overwrites; zero plaintext ever written to Firestore.
7. Note: Because this local-PIN app does not require Firebase Auth login, `bookingsV2` list queries are guarded by `dateKey` and `stationId` constraints; owners should review rules and consider Firebase Authentication before broad public deployment.

## Dirty Dozen+ Payloads (Must All Return `PERMISSION_DENIED`)
1. `list /qrCheckins` -> Denied (`allow list: if false`).
2. `list /clubMeta` -> Denied (`allow list: if false`).
3. `list /clubVault` -> Denied (`allow list: if false`).
4. `create /clubVault/evil` -> Denied (`docId` must be `manifest` or `chunk_0..19`).
5. `update /clubVault/manifest` with lower/equal `version` -> Denied (`incoming().version > existing().version`).
6. `create /clubMeta/otherDoc` -> Denied (`docId == 'liveStatusV2'`).
7. `create /clubMeta/liveStatusV2` with private JWK field `{ d: '...' }` -> Denied (`isValidPublicJwk` `hasOnly`).
8. `update /clubMeta/liveStatusV2` changing `e2eeIntegrated`, `e2eeKeyId`, or `e2eePublicJwk` after `e2eeIntegrated == true` -> Denied (permanent one-time server lock).
9. `create /bookingSlotsV2/bad_id` -> Denied (`slotKey` regex mismatch).
10. `create /bookingSlotsV2/s1_20261226_1800` with PII field `{ customerPhone: '03001234567' }` -> Denied (`hasOnly`).
11. `update /bookingSlotsV2/s1_20261226_1800` changing `dateKey` or `stationId` -> Denied (immutable fields).
12. `create /bookingsV2/abc` (short ID) -> Denied (`isValidId`).
13. `create /bookingsV2/{id}` with `status: 'started'` -> Denied (must be `'confirmed'`).
14. `create /bookingsV2/{id}` without `e2ee` or with malformed `e2ee` envelope -> Denied (mandatory `isValidE2eeEnvelope`).
15. `create /bookingsV2/{id}` with client-forged `createdAt` -> Denied (`== request.time`).
16. `update /bookingsV2/{id}` mutating `customerName`, `e2ee`, or updating a `cancelled` booking -> Denied.
17. `delete` on any collection -> Denied (`allow delete: if false`).
