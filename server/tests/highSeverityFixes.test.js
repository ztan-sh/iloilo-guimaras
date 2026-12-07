const test = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-only-secret";

const User = require("../models/User");
const Admin = require("../models/Admin");
const Booking = require("../models/Booking");
const FerrySchedule = require("../models/FerrySchedule");
const FerryClosure = require("../models/FerryClosure");
const protect = require("../middleware/authMiddleware");
const adminAuth = require("../middleware/adminAuth");
const { hashSessionToken } = require("../utils/authSession");
const { verifyPayment, rejectPayment } = require("../controllers/bookingController");
const { checkOnlineAvailability } = require("../utils/onlineAvailability");

const response = () => ({
    statusCode: 200,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    setHeader() {}, set() { return this; }
});
const sign = claims => jwt.sign(claims, process.env.JWT_SECRET, { expiresIn: "1h" });
const bearer = token => ({ method: "GET", headers: { authorization: `Bearer ${token}` }, get: () => "" });
const lean = value => ({ select: () => ({ lean: async () => value }) });
const userId = new mongoose.Types.ObjectId().toString();

// ---------------------------------------------------------------
// Token roles (passenger routes)
// ---------------------------------------------------------------

test("passenger routes reject staff and admin tokens", async t => {
    t.mock.method(User, "findById", () => lean({ tokenVersion: 0 }));
    for (const claims of [{ staffId: "s1", role: "staff" }, { id: "a1", role: "ADMIN" }, { userId, role: "staff" }]) {
        const res = response();
        let called = false;
        await protect(bearer(sign(claims)), res, () => { called = true; });
        assert.equal(called, false);
        assert.equal(res.statusCode, 401);
    }
});

test("passenger routes accept current and legacy passenger tokens", async t => {
    t.mock.method(User, "findById", () => lean({ tokenVersion: 0 }));
    for (const claims of [{ userId, role: "PASSENGER", tv: 0 }, { userId, email: "a@b.c" }]) {
        const req = bearer(sign(claims));
        let called = false;
        await protect(req, response(), () => { called = true; });
        assert.equal(called, true);
        assert.equal(req.user.userId, userId);
    }
});

// ---------------------------------------------------------------
// Session revocation
// ---------------------------------------------------------------

test("a password change signs out other devices but keeps the device that made it", async t => {
    const changer = sign({ userId, role: "PASSENGER", tv: 0, n: 1 });
    const otherDevice = sign({ userId, role: "PASSENGER", tv: 0, n: 2 });
    t.mock.method(User, "findById", () => lean({ tokenVersion: 1, trustedSessionHash: hashSessionToken(changer), trustedSessionTv: 0 }));

    let called = false;
    await protect(bearer(changer), response(), () => { called = true; });
    assert.equal(called, true, "the device that changed the password stays signed in");

    const res = response();
    called = false;
    await protect(bearer(otherDevice), res, () => { called = true; });
    assert.equal(called, false);
    assert.equal(res.statusCode, 401);

    called = false;
    await protect(bearer(sign({ userId, role: "PASSENGER", tv: 1 })), response(), () => { called = true; });
    assert.equal(called, true, "the fresh session issued after the change is valid");
});

test("deleted passenger accounts lose access", async t => {
    t.mock.method(User, "findById", () => lean(null));
    const res = response();
    await protect(bearer(sign({ userId, role: "PASSENGER", tv: 0 })), res, () => assert.fail("should not continue"));
    assert.equal(res.statusCode, 401);
});

test("admin tokens stop working when the account is gone or revoked", async t => {
    const token = sign({ id: "admin-1", role: "ADMIN", tv: 0 });
    t.mock.method(Admin, "findById", () => lean(null));
    let res = response();
    await adminAuth(bearer(token), res, () => assert.fail("should not continue"));
    assert.equal(res.statusCode, 401);

    t.mock.restoreAll();
    t.mock.method(Admin, "findById", () => lean({ tokenVersion: 2 }));
    res = response();
    await adminAuth(bearer(token), res, () => assert.fail("should not continue"));
    assert.equal(res.statusCode, 401);
});

// ---------------------------------------------------------------
// Payment verification
// ---------------------------------------------------------------

const pendingBooking = (overrides = {}) => ({
    _id: new mongoose.Types.ObjectId(), bookingReference: "GG-1", passengerName: "Ana",
    paymentStatus: "PENDING VERIFICATION", status: "PENDING PAYMENT VERIFICATION",
    requiredAmount: 100, queueNumber: "MT-01", ...overrides
});

test("a cancelled booking cannot be confirmed by verifying its payment", async t => {
    const booking = pendingBooking({ status: "CANCELLED" });
    t.mock.method(Booking, "findById", async () => booking);
    const update = t.mock.method(Booking, "findOneAndUpdate", async () => assert.fail("must not update"));
    const res = response();
    await verifyPayment({ params: { id: String(booking._id) }, admin: {} }, res);
    assert.equal(res.statusCode, 409);
    assert.equal(update.mock.callCount(), 0);
});

test("payment verification is a single conditional update", async t => {
    const booking = pendingBooking();
    t.mock.method(Booking, "findById", async () => booking);
    const update = t.mock.method(Booking, "findOneAndUpdate", async () => null);
    const res = response();
    await verifyPayment({ params: { id: String(booking._id) }, admin: {} }, res);
    assert.equal(res.statusCode, 409, "losing a race reports a conflict");
    const [filter, change] = update.mock.calls[0].arguments;
    assert.equal(filter.paymentStatus, "PENDING VERIFICATION");
    assert.deepEqual(filter.status, { $ne: "CANCELLED" });
    assert.equal(change.$set.status, "CONFIRMED");
});

test("payment rejection is a single conditional update", async t => {
    const booking = pendingBooking();
    t.mock.method(Booking, "findById", async () => booking);
    const update = t.mock.method(Booking, "findOneAndUpdate", async () => null);
    const res = response();
    await rejectPayment({ params: { id: String(booking._id) }, body: { reason: "Blurry receipt" }, admin: {} }, res);
    assert.equal(res.statusCode, 409);
    assert.equal(update.mock.calls[0].arguments[0].paymentStatus, "PENDING VERIFICATION");
});

test("invalid booking ids return 400 instead of a server error", async () => {
    const res = response();
    await verifyPayment({ params: { id: "not-an-id" }, admin: {} }, res);
    assert.equal(res.statusCode, 400);
});

// ---------------------------------------------------------------
// Online capacity and closures
// ---------------------------------------------------------------

const trip = {
    _id: new mongoose.Types.ObjectId(), date: "2026-12-20", departureTime: "09:30", route: "Iloilo → Guimaras",
    vesselName: "MV Halili", passengerCapacity: 5, motorcycleCapacity: 1
};
const bookingsQuery = rows => ({ session: () => ({ lean: async () => rows }) });

test("online checkout is refused when the departure is closed", async t => {
    t.mock.method(Booking, "find", () => bookingsQuery([]));
    t.mock.method(FerryClosure, "findOne", () => ({ lean: async () => ({ isClosed: true }) }));
    const issue = await checkOnlineAvailability({ schedule: trip, passengerCount: 1, motorcycle: false });
    assert.match(issue, /closed/i);
});

test("online checkout is refused when the seats or motorcycle space would be exceeded", async t => {
    const sameDeparture = { vesselName: "MV Halili", date: "2026-12-20", time: "09:30", origin: "Iloilo", destination: "Guimaras" };
    const existing = [
        { ...sameDeparture, passengers: 4, vehicleType: "Motorcycle" }
    ];
    t.mock.method(Booking, "find", () => bookingsQuery(existing));
    t.mock.method(FerryClosure, "findOne", () => ({ lean: async () => null }));
    assert.equal(await checkOnlineAvailability({ schedule: trip, passengerCount: 1, motorcycle: false }), "");
    assert.match(await checkOnlineAvailability({ schedule: trip, passengerCount: 2, motorcycle: false }), /Only 1 passenger seat/);
    assert.match(await checkOnlineAvailability({ schedule: trip, passengerCount: 1, motorcycle: true }), /Motorcycle space/);
});


// ---------------------------------------------------------------
// Passenger count must match what was priced
// ---------------------------------------------------------------

test("online checkout rejects passenger counts outside 1 to 10 before reserving anything", async t => {
    const paymentRoutes = require("../routes/paymentRoutes");
    const createBooking = paymentRoutes.stack.find(layer => layer.route?.path === "/create-booking").route.stack.at(-1).handle;
    // Minimal stand-in for the GridFS collections: the uploaded receipt belongs to this user.
    const receipt = { length: 10, metadata: { contentType: "image/png", userId } };
    const fakeCollection = { find: () => ({ sort() { return this; }, next: async () => receipt }), s: {} };
    const hadDb = Object.getOwnPropertyDescriptor(mongoose.connection, "db");
    Object.defineProperty(mongoose.connection, "db", { value: { collection: () => fakeCollection }, configurable: true, writable: true });
    t.after(() => {
        if (hadDb) Object.defineProperty(mongoose.connection, "db", hadDb); else delete mongoose.connection.db;
    });
    const departure = { _id: new mongoose.Types.ObjectId(), date: "2099-01-01", departureTime: "09:30", route: "Iloilo → Guimaras", vesselName: "MV Halili" };
    t.mock.method(FerrySchedule, "findOne", async () => departure);
    const VesselPricing = require("../models/VesselPricing");
    t.mock.method(VesselPricing, "findOne", () => ({ lean: async () => ({ vesselName: "MV Halili" }) }));
    const reserve = t.mock.method(FerrySchedule, "findOneAndUpdate", async () => assert.fail("must not reserve a queue number"));

    for (const passengers of [0, 11, 200, 2.5, "lots"]) {
        const res = response();
        await createBooking({
            user: { userId },
            body: {
                bookingReference: "GG-TEST", origin: "Iloilo", destination: "Guimaras", date: departure.date, time: "09:30",
                ferryId: String(departure._id), passengerName: "Ana", passengerAge: 30, passengerGender: "Female",
                passengers, vehicleType: "No Motorcycle", passengerFare: 0, motorcycleFare: 0, ppaFee: 0, requiredAmount: 0,
                paymentMethod: "GCash", paymentProof: { fileName: "payment-proof-1.png" }
            }
        }, res);
        assert.equal(res.statusCode, 400, `passengers=${passengers}`);
        if (passengers !== 0) assert.match(res.body.message, /between 1 and 10/);
    }
    assert.equal(reserve.mock.callCount(), 0);
});

test("capacity is counted per departure, not per vessel per day", async t => {
    const later = { vesselName: "MV Halili", date: "2026-12-20", time: "11:30", origin: "Iloilo", destination: "Guimaras" };
    const returnTrip = { vesselName: "MV Halili", date: "2026-12-20", time: "09:30", origin: "Guimaras", destination: "Iloilo" };
    t.mock.method(Booking, "find", () => bookingsQuery([
        { ...later, passengers: 5, vehicleType: "Motorcycle" },
        { ...returnTrip, passengers: 5, vehicleType: "Motorcycle" }
    ]));
    t.mock.method(FerryClosure, "findOne", () => ({ lean: async () => null }));
    assert.equal(await checkOnlineAvailability({ schedule: trip, passengerCount: 5, motorcycle: true }), "");
});

test("passenger-only bookings do not use motorcycle space", async t => {
    const sameDeparture = { vesselName: "MV Halili", date: "2026-12-20", time: "09:30", origin: "Iloilo", destination: "Guimaras" };
    t.mock.method(Booking, "find", () => bookingsQuery([{ ...sameDeparture, passengers: 1, vehicleType: "No Motorcycle" }]));
    t.mock.method(FerryClosure, "findOne", () => ({ lean: async () => null }));
    assert.equal(await checkOnlineAvailability({ schedule: trip, passengerCount: 1, motorcycle: true }), "");
});

test("motorcycle space reserved for walk-in sales is not sold online", async t => {
    const reservedTrip = { ...trip, motorcycleCapacity: 3, walkInMotorcycleCapacity: 1 };
    const sameDeparture = { vesselName: "MV Halili", date: "2026-12-20", time: "09:30", origin: "Iloilo", destination: "Guimaras" };
    t.mock.method(Booking, "find", () => bookingsQuery([
        { ...sameDeparture, passengers: 1, vehicleType: "Motorcycle" },
        { ...sameDeparture, passengers: 1, vehicleType: "Motorcycle" }
    ]));
    t.mock.method(FerryClosure, "findOne", () => ({ lean: async () => null }));
    assert.match(await checkOnlineAvailability({ schedule: reservedTrip, passengerCount: 1, motorcycle: true }), /Motorcycle space/);
});

test("walk-in cash tickets save without age, gender or a receipt, but online bookings still need them", async () => {
    const base = {
        bookingReference: "GG-W-TEST", origin: "Iloilo", destination: "Guimaras", date: "2026-12-20", time: "09:30",
        passengerName: "Alex", passengers: 1, vehicleType: "No Motorcycle", passengerFare: 40, motorcycleFare: 0, ppaFee: 65, requiredAmount: 105
    };
    const walkIn = new Booking({ ...base, ticketSource: "WALK_IN", recordedBy: "staff-1", paymentMethod: "Cash" });
    await walkIn.validate();
    assert.equal(walkIn.ticketSource, "WALK_IN");
    assert.equal(walkIn.recordedBy, "staff-1");
    await assert.rejects(new Booking({ ...base }).validate(), /passengerAge|passengerGender|paymentProof/);
});
