# Second computer: booking gateway (prototype, not enabled)

Status: prototype with sample data. Nothing in the app starts it. No client release.

## What it does
Reception books on one computer; the doctor's computer shows the same booking with the intake details
(name, date of birth, phone, address, emergency contact, and for clinical roles allergies, conditions and
medications) and the reason for the visit that reception wrote. The reason is the booking note and type. It is
not a diagnosis. Diagnoses, dental chart, clinical notes, invoices, stock, users and backups are not reachable.

## Shape
One computer (the host, normally reception) keeps the only database. It runs `BookingGateway`
(`src/main/lan/BookingGateway.ts`). The second computer is a client of that gateway only.

Routes (everything else is 404; there is no generic IPC over the network):
- POST /v1/pair, POST /v1/login, POST /v1/logout
- GET /v1/patients/search, GET /v1/dentists, GET /v1/appointments?from&to, GET /v1/appointments/:id
- POST /v1/appointments (Administrator, Receptionist), POST /v1/appointments/:id/cancel (same)
Reads: all three roles; the medical lists only for Administrator and Dentist.

## Security
- TLS 1.2+ only, self-signed certificate made on the host; plain HTTP is not served.
- Pairing: an Administrator opens pairing on the host and reads out an 8-digit one-time code (5 minutes, 5 tries).
  The code is never sent. Both sides send an HMAC over (nonce, certificate fingerprint). A man in the middle with
  another certificate cannot produce a proof the host accepts. The client then trusts only that certificate.
- Device token: 256-bit random, stored hashed on the host, revocable.
- Staff sign in with their own username and password inside the channel. A session works only from the device that
  made it and is checked against the role on every call. Five wrong passwords lock the device for 5 minutes.
- Request body limit 32 KB, date range limit 31 days, fixed response shapes.

## Tests (src/main/lan/BookingGateway.test.ts, real TLS on localhost, sample data)
14 tests: no HTTP, nothing before pairing, wrong and exhausted codes, man in the middle, one-time code, pinned client
rejects another certificate, login lock, reception books with intake, doctor sees booking and intake, forbidden
fields absent, receptionist sees no medical lists, doctor cannot book or cancel, every other area is 404, bad input,
revoked device.

## Before anything ships
1. Client mode in the app: pairing screen, certificate pinning, calendar and booking screens that call the gateway.
2. Host screens (Administrator only): open pairing, show code, list and revoke devices, turn the gateway on or off.
3. Network: confirm the clinic network is private (not shared with patients); Windows Firewall rule on the host;
   the host address must be stable (router reservation or name).
4. Host uptime: the second computer works only while the host is on. Decide what the doctor does otherwise.
5. If the doctor must also chart, write notes and treat on computer 2, add explicit clinical routes (not generic IPC),
   each with the role rules in `src/main/security/ipcPolicy.ts`, plus tests.
6. Installer test on real Windows machines (both PCs).
