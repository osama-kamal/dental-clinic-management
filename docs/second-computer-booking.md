# Second computer: booking gateway (prototype, not enabled)

Status: prototype with sample data. Nothing in the app starts it. No client release.

## What it does
Reception books on one computer; the doctor's computer shows the same booking with the intake details
(name, date of birth, phone, address, emergency contact, and for clinical roles allergies, conditions and
medications) and the reason for the visit that reception wrote. The reason is the appointment's own reason, kept
apart from any clinical diagnosis.

The doctor also works on the second computer: the dental chart (read and save), opening and closing the visit for
a booking, and clinical notes. The doctor sees the payment status of the patient's invoices as figures only. There
is no route on this gateway that takes, changes or reverses a payment, and reception is refused every clinical
route. Stock, users, backups and generic IPC are not reachable.

## Shape
One computer (the host, normally reception) keeps the only database. It runs `BookingGateway`
(`src/main/lan/BookingGateway.ts`). The second computer is a client of that gateway only.

Routes (everything else is 404; there is no generic IPC over the network):
- POST /v1/pair, POST /v1/login, POST /v1/logout
- GET /v1/clinic (name and currency, so money reads the same on both computers)
- GET /v1/patients/search, GET /v1/dentists, GET /v1/appointments?from&to, GET /v1/appointments/:id
- GET /v1/appointments/:id/visit (the visit opened for a booking, so a reloaded screen does not open a second one)
- POST /v1/appointments (Administrator, Receptionist), POST /v1/appointments/:id/cancel (same)
- GET /v1/patients/:id/chart, PUT /v1/patients/:id/chart (Administrator, Dentist)
- POST /v1/visits, POST /v1/visits/:id/close (same)
- GET /v1/patients/:id/notes, POST /v1/patients/:id/notes (same)
- GET /v1/patients/:id/billing (same) - invoice figures only, read only
- GET /v1/visits/:id/treatments, POST /v1/visits/:id/treatments (same) - the work done in the visit;
  reception bills those same rows, so nothing is typed twice. A recording carries a request id, so a
  retry after a lost answer is the same treatment and not a second one.
Reads: all three roles; the medical lists only for Administrator and Dentist.
Chart saves carry the revision the client last saw. A chart someone else saved meanwhile answers 409, so the
client resolves it instead of writing over the other edit.

## Security
- TLS 1.2+ only, self-signed certificate made on the host; plain HTTP is not served.
- Pairing: an Administrator opens pairing on the host and reads out an 8-digit one-time code (5 minutes, 5 tries).
  The code is never sent. Both sides send an HMAC over (nonce, certificate fingerprint). A man in the middle with
  another certificate cannot produce a proof the host accepts. The client then trusts only that certificate.
- Device token: 256-bit random, stored hashed on the host, revocable.
- Staff sign in with their own username and password inside the channel. A session works only from the device that
  made it and is checked against the role on every call. Five wrong passwords lock the device for 5 minutes.
- Request body limit 32 KB, date range limit 31 days, fixed response shapes.

## In the app
The main computer: Settings > "جهاز تاني في العيادة" (Administrator only) turns the gateway on or off, shows the
address and port to type on the second computer, opens pairing with an 8-digit code, and lists or revokes devices.
The setting lives in the database (`gateway_settings`, migration 14), so the computer comes back the same way after a
restart. `paired_devices` is part of the schema now, not created on first start.

The second computer: the sign-in screen has "الجهاز ده تابع لجهاز الاستقبال؟ اربطه من هنا". Pairing asks for the
address, port and the code; after that the app starts in second-computer mode and remembers the host. Staff sign in
with their own username and password through the gateway. The screens are: the day's bookings, the booking's intake
details, and for the doctor the visit, the dental chart, clinical notes and the payment status as figures. There is
no payment action anywhere on this side, and the receptionist on a second computer gets no clinical tab.

Unpairing is a button on the second computer. Revoking the device on the main computer is what actually takes the
access away; unpairing only forgets the host on that machine.

## Tests (src/main/lan/*.test.ts, real TLS on localhost, sample data)
37 tests in three files. BookingGateway.test.ts (18): no HTTP, nothing before pairing, wrong and exhausted codes, man in the middle, one-time code, pinned client
rejects another certificate, login lock, reception books with intake, doctor sees booking and intake, forbidden
fields absent, receptionist sees no medical lists, doctor cannot book or cancel, doctor charts and reads back,
stale chart revision is a conflict, reception refused the chart, visits and notes, doctor opens and closes a visit
and writes a note, doctor reads payment status and reception cannot, no route takes a payment, every other area is
404, bad input, revoked device.

GatewayClient.test.ts (14) runs the app's own client against the real gateway: nothing before pairing, wrong code,
pinning at pairing, the token stored hashed, sign-in through the gateway, the day list and booking detail, the clinic
currency, chart save and a stale revision as a conflict, visit open/find/close, notes, payment figures with no way to
pay, the receptionist refused the clinical routes, a revoked device refused, an unreachable host reported as a lost
answer rather than a refusal, and unpairing.

GatewayHost.test.ts (5): off by default, the schema owns the setting and the device table, pairing needs the gateway
running, turning it on reports address and port and is remembered, a device can be revoked, turning it off stops it.

## Before anything ships
1. Network: Windows Firewall rule on the host; the host address must be stable (router reservation or name). The
   gateway listens on all interfaces on its port, so the rule is what limits who can reach it.
2. Host uptime: the second computer works only while the host is on. Reception is the host, so the doctor's machine
   has no record while reception is off.
3. Installer test on real Windows machines (both PCs).
4. A real two-PC run: the checks above are one machine, two app instances on localhost.
5. Open: who picks the stock a treatment used. A treatment recorded during a visit goes in as completed,
   and its materials leave stock only when someone names the item and quantity - today that is the
   visit screen on the main computer, which is Administrator work. The doctor's computer records the
   treatment without materials, so nothing is deducted there. Whether that is a fixed treatment-to-item
   mapping, the administrator's stock adjustment afterwards, or something else is the clinic's call.
