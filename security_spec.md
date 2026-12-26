# Security Specification — QR Check-In & Fixed Booking QR

## Data Invariants
1. `qrCheckins/{token}`: Never listable; unguessable token (16–128 chars); immutable station/rates/createdAt; terminal states `started` and `cancelled`.
2. `clubMeta/liveStatus`: Zero PII. Only exact doc `liveStatus` is readable/writable (never listable). Rates must be positive numbers `<= 100000`; `updatedAt == request.time`.
3. `bookingSlots/{slotKey}`: Zero PII (never stores customer name, phone, or booking doc ID). Strict 16-char ID format `^s[12]_[0-9]{8}_([01][0-9]|2[0-3])(00|30)$`. Only valid transitions: create with `status == 'booked'`, `booked -> cancelled`, or `cancelled -> booked`. List queries strictly require `dateKey` string (length 10).
4. `bookings/{bookingId}`: Strict ID (16–128 chars), strict schema with `hasAll`/`hasOnly`, bounded `slotKeys` array (`size() >= 1 && size() <= 4`, first element string), `durationMinutes in [30, 60, 90, 120]`, `customerName` 1–80 chars, `customerPhone` 7–24 chars, `createdAt == request.time`, `updatedAt == request.time`. Only valid transitions: `confirmed -> started` or `confirmed -> cancelled`. `started` and `cancelled` are **terminal states**. No deletes allowed.
5. Note: Because this local-PIN app does not require Firebase Auth login, `bookings` list queries are guarded by `dateKey` and `stationId` constraints; users are advised to review rules and consider owner authentication before broad public deployment.

## Dirty Dozen Payloads (Must All Return `PERMISSION_DENIED`)
1. `list /qrCheckins` -> Denied (`allow list: if false`).
2. `list /clubMeta` -> Denied (`allow list: if false`).
3. `create /clubMeta/otherDoc` -> Denied (`docId == 'liveStatus'`).
4. `create /bookingSlots/bad_id` -> Denied (`slotKey` regex mismatch).
5. `create /bookingSlots/s1_20261226_1800` with PII field `{ customerPhone: '03001234567' }` -> Denied (`hasOnly`).
6. `update /bookingSlots/s1_20261226_1800` changing `dateKey` or `stationId` -> Denied (immutable fields).
7. `create /bookings/abc` (short ID) -> Denied (`isValidId`).
8. `create /bookings/{id}` with `status: 'started'` -> Denied (must be `'confirmed'`).
9. `create /bookings/{id}` with `durationMinutes: 15` or `slotKeys` length 10 -> Denied.
10. `create /bookings/{id}` with client-forged `createdAt` -> Denied (`== request.time`).
11. `update /bookings/{id}` mutating `customerName` or `estimatedPrice` or updating a `cancelled` booking -> Denied (terminal lock + `affectedKeys().hasOnly(['status', 'updatedAt'])`).
12. `delete` on any collection -> Denied (`allow delete: if false`).
