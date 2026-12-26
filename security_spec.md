# Security Specification — QR Check-In & Fixed Booking QR

## Data Invariants
1. `qrCheckins/{token}`: Never listable; unguessable token (16–128 chars); immutable station/rates/createdAt/e2eeKeyId/e2eePublicJwk; terminal states `started` and `cancelled`.
2. `clubMeta/liveStatus`: Zero PII. Only exact doc `liveStatus` is readable/writable (never listable). Rates must be positive numbers `<= 100000`; `updatedAt == request.time`. May carry optional `e2eeKeyId` and public-only `e2eePublicJwk`.
3. `bookingSlots/{slotKey}`: Zero PII (never stores customer name, phone, or booking doc ID). Strict 16-char ID format `^s[12]_[0-9]{8}_([01][0-9]|2[0-3])(00|30)$`. Only valid transitions: create with `status == 'booked'`, `booked -> cancelled`, or `cancelled -> booked`. List queries strictly require `dateKey` string (length 10).
4. `bookings/{bookingId}`: Strict ID (16–128 chars), strict schema with `hasAll`/`hasOnly`, bounded `slotKeys` array (`size() >= 1 && size() <= 4`, first element string), `durationMinutes in [30, 60, 90, 120]`, `customerName` 1–80 chars, `customerPhone` 7–24 chars, `createdAt == request.time`, `updatedAt == request.time`. Supports optional `e2ee` envelope (`keyId`, `ek`, `iv`, `ct`) so customer PII is encrypted client-side before Firestore write while placeholder strings satisfy field checks. Only valid transitions: `confirmed -> started` or `confirmed -> cancelled`. `started` and `cancelled` are **terminal states**. No deletes allowed.
5. **Zero-Knowledge E2EE Key Invariant**: `isValidPublicJwk(jwk)` enforces `hasAll` & `hasOnly(['kty', 'n', 'e', 'alg', 'ext'])` with `kty == 'RSA'` and `alg == 'RSA-OAEP-256'`. Private RSA parameters (`d`, `p`, `q`, `dp`, `dq`, `qi`) are mathematically rejected by Firestore rules. Owner private keys stay exclusively on owner devices and transfer only via PBKDF2-SHA-256 (120,000 iterations) + AES-256-GCM passphrase-locked bundles.
6. Note: Because this local-PIN app does not require Firebase Auth login, `bookings` list queries are guarded by `dateKey` and `stationId` constraints; owners should review rules and consider Firebase Authentication before broad public deployment.

## Dirty Dozen+ Payloads (Must All Return `PERMISSION_DENIED`)
1. `list /qrCheckins` -> Denied (`allow list: if false`).
2. `list /clubMeta` -> Denied (`allow list: if false`).
3. `create /clubMeta/otherDoc` -> Denied (`docId == 'liveStatus'`).
4. `create /clubMeta/liveStatus` with private JWK field `{ d: '...' }` -> Denied (`isValidPublicJwk` `hasOnly`).
5. `create /bookingSlots/bad_id` -> Denied (`slotKey` regex mismatch).
6. `create /bookingSlots/s1_20261226_1800` with PII field `{ customerPhone: '03001234567' }` -> Denied (`hasOnly`).
7. `update /bookingSlots/s1_20261226_1800` changing `dateKey` or `stationId` -> Denied (immutable fields).
8. `create /bookings/abc` (short ID) -> Denied (`isValidId`).
9. `create /bookings/{id}` with `status: 'started'` -> Denied (must be `'confirmed'`).
10. `create /bookings/{id}` with malformed `e2ee` envelope (extra field or oversized `ct`) -> Denied (`isValidE2eeEnvelope`).
11. `create /bookings/{id}` with client-forged `createdAt` -> Denied (`== request.time`).
12. `update /bookings/{id}` mutating `customerName`, `e2ee`, or updating a `cancelled` booking -> Denied (terminal lock + `affectedKeys().hasOnly(['status', 'updatedAt'])`).
13. `delete` on any collection -> Denied (`allow delete: if false`).
