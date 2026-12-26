# Security Specification — QR Self Check-In (`qrCheckins`)

## Data Invariants
1. No collection can ever be listed (`allow list: if false`) so customer names/phones cannot be scraped.
2. Document IDs (`token`) must be unguessable IDs matching `^[a-zA-Z0-9_\-]+$` with length between 16 and 128 characters.
3. Creating a ticket must start with `status == 'open'`, empty customer fields (`''`), positive rates, and `createdAt == request.time`.
4. Only valid state transitions are allowed:
   - `open -> submitted` (requires non-empty `customerName`, `submittedAt == request.time`, and only customer fields + `status` + `submittedAt` modified).
   - `submitted -> started` (only `status` modified).
   - `open | submitted -> cancelled` (only `status` modified).
5. `started` and `cancelled` are **terminal states** — no further updates or deletes allowed.
6. Immutable fields (`token`, `stationId`, `stationName`, `clubName`, `currencyPrefix`, `single30`, `single60`, `double30`, `double60`, `createdAt`, `expiresAtMillis`) can never be changed on update.
7. Ghost/shadow fields are strictly rejected via `hasOnly()`.

## Dirty Dozen Payloads (Must All Return `PERMISSION_DENIED`)
1. `list /qrCheckins` query -> Denied (`allow list: if false`).
2. `create` with short/poisoned token ID `"abc"` -> Denied (`token.size() >= 16`).
3. `create` with ghost field `{ isAdmin: true }` -> Denied (`hasOnly`).
4. `create` with `status: 'started'` -> Denied (must be `'open'`).
5. `create` with client-forged `createdAt` timestamp -> Denied (`== request.time`).
6. `create` with negative/zero rate `{ single30: -50 }` -> Denied (`> 0`).
7. `update` mutating `single30` pricing rate during submit -> Denied (`affectedKeys().hasOnly(...)`).
8. `update` from `open` directly to `started` (skipping submit) -> Denied.
9. `update` submitting empty `customerName: ''` -> Denied (`size() >= 1`).
10. `update` modifying a `started` terminal ticket -> Denied.
11. `update` injecting 500-char `customerName` -> Denied (`size() <= 80`).
12. `delete /qrCheckins/{token}` -> Denied (`allow delete: if false`).
