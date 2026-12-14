const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const Booking = require("../models/Booking");
const AuditLog = require("../models/AuditLog");
const pass = require("../utils/boardingPass");
const { verifyBoardingPassQrForStaff, getBookingByReferenceForStaff } = require("../controllers/staffController");

process.env.QR_SIGNING_SECRET = "test-qr-signing-secret";

const booking = {
    _id: "507f1f77bcf86cd799439012", ticketUuid: "3f2c8a3e-6a8b-4f43-9a5b-0d6b1f1f2a10", bookingReference: "GG-ABCDEFGHJK",
    userId: "507f1f77bcf86cd799439055", passengerName: "Maria Santos", date: "2026-12-20", time: "09:30",
    origin: "Iloilo", destination: "Guimaras", vesselName: "MV Halili", paymentStatus: "VERIFIED", status: "CONFIRMED", boardingStatus: "NOT BOARDED"
};
const staff = { staffId: "507f1f77bcf86cd799439099", name: "Ava", email: "ava@example.com" };
const response = () => ({ statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(body) { this.body = body; return this; } });
test.beforeEach(t => { t.mock.method(AuditLog, "create", async () => ({})); });

test("QR follows the adviser's format: payload | HMAC-SHA256(payload, secret)", () => {
    const qr = pass.createBoardingPassQr(booking);
    const parts = qr.split("|");
    assert.equal(parts.length, 6);
    assert.equal(parts[0], "GGO1");
    assert.equal(parts[1], booking.ticketUuid);
    assert.equal(parts[3], String(Date.parse("2026-12-20T09:30:00+08:00") / 1000));
    const payload = parts.slice(0, 5).join("|");
    assert.equal(parts[5], crypto.createHmac("sha256", "test-qr-signing-secret").update(payload).digest("base64url"));
    // The raw booking reference and passenger name are not in the QR.
    assert.equal(qr.includes(booking.bookingReference), false);
    assert.equal(qr.toLowerCase().includes("maria"), false);
});

test("a changed field or a wrong key fails the signature check", () => {
    const qr = pass.createBoardingPassQr(booking);
    assert.equal(pass.readBoardingPassQr(qr).valid, true);
    const parts = qr.split("|");
    const later = [...parts]; later[3] = String(Number(parts[3]) + 3600);
    assert.deepEqual(pass.readBoardingPassQr(later.join("|")), { valid: false, reason: "signature" });
    const other = [...parts]; other[1] = "11111111-2222-4333-8444-555555555555";
    assert.equal(pass.readBoardingPassQr(other.join("|")).valid, false);
    process.env.QR_SIGNING_SECRET = "another-secret";
    assert.equal(pass.readBoardingPassQr(qr).valid, false);
    process.env.QR_SIGNING_SECRET = "test-qr-signing-secret";
    assert.equal(pass.readBoardingPassQr("GG-ABCDEFGHJK").valid, false);
});

test("a rescheduled or renamed ticket no longer matches its old QR", () => {
    const decoded = pass.readBoardingPassQr(pass.createBoardingPassQr(booking));
    assert.equal(pass.matchesBooking(decoded, booking), true);
    for (const change of [{ time: "11:00" }, { date: "2026-12-21" }, { passengerName: "Juan Cruz" }, { vesselName: "MV Felipe" }]) {
        assert.equal(pass.matchesBooking(decoded, { ...booking, ...change }), false);
    }
});

test("only confirmed, paid tickets get a boarding pass", async () => {
    assert.equal((await pass.withBoardingPass(Booking, booking)).boardingPassQr.startsWith("GGO1|"), true);
    assert.equal((await pass.withBoardingPass(Booking, { ...booking, paymentStatus: "PENDING VERIFICATION" })).boardingPassQr, undefined);
    assert.equal((await pass.withBoardingPass(Booking, { ...booking, boardingStatus: "REJECTED" })).boardingPassQr, undefined);
});

test("older bookings get a ticket UUID once, then keep it", async t => {
    const updates = [];
    t.mock.method(Booking, "updateOne", async (filter, update) => { updates.push({ filter, update }); return {}; });
    t.mock.method(Booking, "findById", () => ({ select: () => ({ lean: async () => ({ ticketUuid: updates[0].update.$set.ticketUuid }) }) }));
    const result = await pass.withBoardingPass(Booking, { ...booking, ticketUuid: undefined });
    assert.equal(updates.length, 1);
    assert.match(result.ticketUuid, /^[0-9a-f-]{36}$/);
    assert.equal(result.boardingPassQr.split("|")[1], result.ticketUuid);
});

test("new bookings are given a ticket UUID", async () => {
    const created = new Booking({});
    await created.validate().catch(() => {});
    assert.match(created.ticketUuid, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test("staff scan accepts a valid signed QR", async t => {
    t.mock.method(Booking, "findOne", async filter => (filter.ticketUuid === booking.ticketUuid ? booking : null));
    const res = response();
    await verifyBoardingPassQrForStaff({ body: { qr: pass.createBoardingPassQr(booking) }, staff, headers: {} }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.verification, "signed-qr");
    assert.equal(res.body.booking, booking);
});

test("staff scan rejects forged, unsigned and outdated QR codes", async t => {
    const qr = pass.createBoardingPassQr(booking);
    t.mock.method(Booking, "findOne", async () => ({ ...booking, time: "11:00" }));
    const forged = qr.slice(0, -2) + (qr.endsWith("AA") ? "BB" : "AA");
    for (const [value, status, code] of [[forged, 400, "INVALID_SIGNATURE"], ["GG-ABCDEFGHJK", 400, "UNSIGNED_QR"], [JSON.stringify({ type: "FERRY_TICKET", bookingReference: "GG-ABCDEFGHJK" }), 400, "UNSIGNED_QR"], [qr, 409, "OUTDATED_QR"]]) {
        const res = response();
        await verifyBoardingPassQrForStaff({ body: { qr: value }, staff, headers: {} }, res);
        assert.equal(res.statusCode, status, code);
        assert.equal(res.body.code, code);
        assert.equal(res.body.booking, undefined);
    }
});

test("manual reference lookup still works and is marked as manual", async t => {
    t.mock.method(Booking, "findOne", async () => booking);
    const res = response();
    await getBookingByReferenceForStaff({ params: { bookingReference: booking.bookingReference }, staff, headers: {} }, res);
    assert.equal(res.body.verification, "manual");
});
