# Security Specification — QR Check-In & Fixed Booking QR

## Data Invariants
1. `qrCheckins/{token}`: Never listable; unguessable token (16–128 chars); immutable station/rates/createdAt/e2eeKeyId/e2eePublicJwk; terminal states `started` and `cancelled`.
2. `clubMeta/liveStatus`: Zero PII. Only exact doc `liveStatus` is readable/writable (never listable). Rates must be positive numbers `<= 100000`; `updatedAt == request.time`. Carries `e2eeKeyId`, strictly public-only `e2eePublicJwk`, and `e2eeIntegrated` (`bool`). Owners may switch to a new verified public key by updating `e2eeKeyId`, `e2eePublicJwk`, and `e2eeIntegrated: true` so the portal automatically binds to that account's web app.
3. `bookingSlots/{slotKey}`: Zero PII (never stores customer name, phone, or booking doc ID). Strict 16-char ID format `^s[12]_[0-9]{8}_([01][0-9]|2[0-3])(00|30)$`. Only valid transitions: create with `status == 'booked'`, `booked -> cancelled`, or `cancelled -> booked`. List queries strictly require `dateKey` string (length 10).
4. `bookings/{bookingId}`: Strict ID (16–128 chars), strict schema with `hasAll`/`hasOnly`, bounded `slotKeys` array (`size() >= 1 && size() <= 4`, first element string), `durationMinutes in [30, 60, 90, 120]`, `customerName` 1–80 chars, `customerPhone` 7–24 chars, `createdAt == request.time`, `updatedAt == request.time`. **Mandatory E2EE envelope on create** (`'e2ee' in incoming() && isValidE2eeEnvelope(incoming().e2ee)`) so customer PII is always encrypted client-side directly to the active integrated Owner public key before Firestore write. Only valid transitions: `confirmed -> started` or `confirmed -> cancelled`. `started` and `cancelled` are **terminal states**. No deletes allowed.
5. **Zero-Knowledge E2EE Key Invariant**: `isValidPublicJwk(jwk)` enforces `hasAll` & `hasOnly(['kty', 'n', 'e', 'alg', 'ext'])` with `kty == 'RSA'` and `alg == 'RSA-OAEP-256'`. Private RSA parameters (`d`, `p`, `q`, `dp`, `dq`, `qi`) are mathematically rejected by Firestore rules. Owner private keys stay exclusively on owner devices and transfer only via PBKDF2-SHA-256 (120,000 iterations) + AES-256-GCM passphrase-locked bundles. The public booking portal verifies private key ownership in memory when integrating or switching accounts and discards the private key without persisting it.
6. **Zero-Knowledge Encrypted Club Cloud Vault (`/clubVault/{docId}`)**: Stores full club backups as AES-256-GCM ciphertext chunks (`chunk_0..chunk_19`) plus a `manifest` pointing to the RSA-OAEP-wrapped AES key. Never listable; no deletes; strict `hasAll`/`hasOnly`; monotonic `version` prevents stale overwrites; zero plaintext ever written to Firestore.
7. Note: Because this local-PIN app does not require Firebase Auth login, `bookings` list queries are guarded by `dateKey` and `stationId` constraints; owners should review rules and consider Firebase Authentication before broad public deployment.

## Dirty Dozen+ Payloads (Must All Return `PERMISSION_DENIED`)
1. `list /qrCheckins` -> Denied (`allow list: if false`).
2. `list /clubMeta` -> Denied (`allow list: if false`).
3. `list /clubVault` -> Denied (`allow list: if false`).
4. `create /clubVault/evil` -> Denied (`docId` must be `manifest` or `chunk_0..19`).
5. `update /clubVault/manifest` with lower/equal `version` -> Denied (`incoming().version > existing().version`).
6. `create /clubMeta/otherDoc` -> Denied (`docId == 'liveStatus'`).
7. `create /clubMeta/liveStatus` with private JWK field `{ d: '...' }` -> Denied (`isValidPublicJwk` `hasOnly`).
8. `update /clubMeta/liveStatus` with un-integrated `e2eeIntegrated: false` after integration or invalid `e2eePublicJwk` -> Denied (`isValidPublicJwk` & monotonic `e2eeIntegrated == true` once integrated).
9. `create /bookingSlots/bad_id` -> Denied (`slotKey` regex mismatch).
10. `create /bookingSlots/s1_20261226_1800` with PII field `{ customerPhone: '03001234567' }` -> Denied (`hasOnly`).
11. `update /bookingSlots/s1_20261226_1800` changing `dateKey` or `stationId` -> Denied (immutable fields).
12. `create /bookings/abc` (short ID) -> Denied (`isValidId`).
13. `create /bookings/{id}` with `status: 'started'` -> Denied (must be `'confirmed'`).
14. `create /bookings/{id}` without `e2ee` or with malformed `e2ee` envelope -> Denied (mandatory `isValidE2eeEnvelope`).
15. `create /bookings/{id}` with client-forged `createdAt` -> Denied (`== request.time`).
16. `update /bookings/{id}` mutating `customerName`, `e2ee`, or updating a `cancelled` booking -> Denied.
17. `delete` on any collection -> Denied (`allow delete: if false`).
