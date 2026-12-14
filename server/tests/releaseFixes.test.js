// Pass/fail checks for the 13 Dec 2026 release review fixes.
// Run with: npm test (from the server folder).
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Booking = require("../models/Booking");
const FerrySchedule = require("../models/FerrySchedule");
const FerryClosure = require("../models/FerryClosure");
const VesselPricing = require("../models/VesselPricing");
const Notification = require("../models/Notification");
const User = require("../models/User");
const AuditLog = require("../models/AuditLog");
const paymentRoutes = require("../routes/paymentRoutes");
const bookingRoutes = require("../routes/bookingRoutes");
const notificationRoutes = require("../routes/notificationRoutes");
const bookingController = require("../controllers/bookingController");
const { checkOnlineAvailability } = require("../utils/onlineAvailability");
const { CAPACITY_BOOKING_FIELDS } = require("../controllers/ferryScheduleController");

const handlerFor = (router, path) => router.stack.find(layer => layer.route?.path === path).route.stack.at(-1).handle;
const createBooking = handlerFor(paymentRoutes, "/create-booking");
const owner = "507f1f77bcf86cd799439011";
const other = "507f1f77bcf86cd799439022";
const departure = {
    _id: new mongoose.Types.ObjectId(), date: "2099-10-14", departureTime: "09:30", arrivalTime: "10:00",
    route: "Iloilo → Guimaras", vesselName: "MV Halili", passengerCapacity: 100, motorcycleCapacity: 10, queueCounter: 0
};
const pricing = { vesselName: "MV Halili", solo: 35, motorcycle: 285, smallBikeStamp: 5, bigBike: 353, bigBikeStamp: 7, student: 20, pwd: 20, senior: 20, ppa: 65 };
const body = () => ({
    origin: "Iloilo", destination: "Guimaras", ferryId: String(departure._id), date: departure.date, time: "09:30",
    passengerName: "Ana", passengerAge: 24, passengerGender: "Female", passengers: 1, vehicleType: "No Motorcycle",
    passengerFare: 0, motorcycleFare: 0, ppaFee: 0, requiredAmount: 0, paymentMethod: "Maya / QRPh",
    paymentProof: { fileName: "payment-proof-1.png" }
});
const response = () => ({ statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } });

// Database stand-ins for checkout. `state` lets each test choose how the
// receipt claim, the receipt lookup and the pending count behave.
const mockCheckout = (t, state = {}) => {
    const receipt = { _id: "receipt-1", length: 100, metadata: { contentType: "image/png", userId: owner } };
    const claims = [];
    const files = {
        find: () => ({ sort() { return this; }, next: async () => receipt }),
        updateOne: async (filter, update) => { claims.push({ filter, update }); return { matchedCount: state.claimed === false ? 0 : 1 }; }
    };
    const hadDb = Object.getOwnPropertyDescriptor(mongoose.connection, "db");
    Object.defineProperty(mongoose.connection, "db", { value: { collection: () => files }, configurable: true, writable: true });
    t.after(() => { if (hadDb) Object.defineProperty(mongoose.connection, "db", hadDb); else delete mongoose.connection.db; });
    t.mock.method(console, "log", () => {});
    t.mock.method(FerrySchedule, "findOne", async () => departure);
    t.mock.method(FerrySchedule, "findOneAndUpdate", async () => ({ ...departure, queueCounter: 1 }));
    t.mock.method(VesselPricing, "findOne", () => ({ lean: async () => pricing }));
    t.mock.method(User, "findById", () => ({ select: () => ({ lean: async () => ({ fullName: "Ana", age: 24, gender: "Female", category: state.category || "Regular" }) }) }));
    t.mock.method(Booking, "find", () => ({ session: () => ({ lean: async () => [] }) }));
    t.mock.method(Booking, "findOne", () => ({ lean: async () => state.receiptBooking || null }));
    t.mock.method(Booking, "countDocuments", () => Object.assign(Promise.resolve(state.pending || 0), { session: async () => state.pendingInTransaction ?? state.pending ?? 0 }));
    t.mock.method(FerryClosure, "findOne", () => ({ lean: async () => null }));
    t.mock.method(mongoose, "startSession", async () => ({ withTransaction: async fn => fn(), endSession: async () => {} }));
    const save = t.mock.method(Booking.prototype, "save", async function () { await this.validate(); return this; });
    return { claims, save };
};


// ---------------------------------------------------------------------------
// Checkout (POST /api/payment/create-booking)
// ---------------------------------------------------------------------------

test("PASS: a normal one-passenger booking is still accepted", async t => {
    mockCheckout(t);
    const res = response();
    await createBooking({ user: { userId: owner }, body: body() }, res);
    assert.equal(res.statusCode, 201, res.body?.message);
});

for (const vehicleType of ["motorcycle", "MOTORCYCLE", "Big motorcycle", "Car", "", undefined]) {
    test(`FAIL: vehicle type ${JSON.stringify(vehicleType)} is refused`, async t => {
        const { save } = mockCheckout(t);
        const res = response();
        await createBooking({ user: { userId: owner }, body: { ...body(), vehicleType } }, res);
        assert.equal(res.statusCode, 400);
        assert.equal(save.mock.callCount(), 0);
    });
}

test("PASS: \"Motorcycle\" is still priced with the motorcycle fare", async t => {
    mockCheckout(t);
    const res = response();
    // 24 h motorcycle cutoff: the test departure is in 2099.
    await createBooking({ user: { userId: owner }, body: { ...body(), vehicleType: "Motorcycle", motorcycleType: "standard", plateNumber: "ABC 123" } }, res);
    assert.equal(res.statusCode, 201, res.body?.message);
    assert.equal(res.body.booking.motorcycleFare, 285);
});

test("FAIL: a 3-passenger booking without passenger details is refused", async t => {
    const { save } = mockCheckout(t);
    for (const passengerDetails of [undefined, []]) {
        const res = response();
        await createBooking({ user: { userId: owner }, body: { ...body(), passengers: 3, passengerDetails } }, res);
        assert.equal(res.statusCode, 400);
        assert.match(res.body.message, /every passenger/);
    }
    assert.equal(save.mock.callCount(), 0);
});

test("PASS: the primary passenger is saved from the checked passenger list, not the raw request", async t => {
    mockCheckout(t);
    const res = response();
    const people = [{ id: owner, name: "Someone Else", age: 99, gender: "Male" }];
    await createBooking({ user: { userId: owner }, body: { ...body(), passengerName: "<script>", passengerAge: -5, passengerGender: "x".repeat(500), passengerDetails: people } }, res);
    assert.equal(res.statusCode, 201, res.body?.message);
    // The account holder's saved profile wins (see mockCheckout: Ana, 24, Female).
    assert.equal(res.body.booking.passengerName, "Ana");
    assert.equal(res.body.booking.passengerAge, 24);
    assert.equal(res.body.booking.passengerGender, "Female");
});

// ---------------------------------------------------------------------------
// Performance: queries only read what they need
// ---------------------------------------------------------------------------

test("PASS: public capacity route reads only the requested day's bookings", async t => {
    const find = t.mock.method(Booking, "find", () => ({ lean: async () => [] }));
    t.mock.method(FerryClosure, "find", () => ({ lean: async () => [] }));
    t.mock.method(FerrySchedule, "find", () => ({ sort: () => ({ lean: async () => [] }), lean: async () => [] }));
    t.mock.method(console, "log", () => {});
    const res = response();
    await bookingController.getBookingCapacity({ query: { date: "2026-12-13" } }, res);
    assert.ok(find.mock.callCount() >= 1);
    const filter = find.mock.calls[0].arguments[0];
    assert.deepEqual(filter.date, { $in: ["2026-12-13", "12/13/2026", "12/13/2026"] });
});

test("FAIL: a malformed capacity date falls back to today's Philippine date", async t => {
    const find = t.mock.method(Booking, "find", () => ({ lean: async () => [] }));
    t.mock.method(FerryClosure, "find", () => ({ lean: async () => [] }));
    t.mock.method(FerrySchedule, "find", () => ({ sort: () => ({ lean: async () => [] }), lean: async () => [] }));
    t.mock.method(console, "log", () => {});
    await bookingController.getBookingCapacity({ query: { date: { $gt: "" } } }, response());
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date());
    assert.equal(find.mock.calls[0].arguments[0].date.$in[0], today);
});

test("PASS: admin booking lists return plain objects (lean) for faster polling", async t => {
    for (const handler of ["getAllBookings", "getPendingPayments", "getVerifiedPayments"]) {
        let leaned = false;
        const find = t.mock.method(Booking, "find", () => ({ sort: () => ({ lean: async () => { leaned = true; return []; } }) }));
        const res = response();
        await bookingController[handler]({}, res);
        assert.equal(res.statusCode, 200, handler);
        assert.equal(leaned, true, handler);
        find.mock.restore();
    }
});

test("PASS: the checkout capacity check loads only the counting fields", async t => {
    let projection;
    t.mock.method(Booking, "find", (filter, fields) => { projection = fields; return { session: () => ({ lean: async () => [] }) }; });
    t.mock.method(FerryClosure, "findOne", () => ({ lean: async () => null }));
    const issue = await checkOnlineAvailability({ schedule: { ...departure }, passengerCount: 1, motorcycle: false });
    assert.equal(issue, "");
    assert.equal(projection, CAPACITY_BOOKING_FIELDS);
});

test("PASS: notifications return at most the newest 100", async t => {
    let limit;
    const chain = { sort() { return chain; }, limit(n) { limit = n; return chain; }, lean: async () => [] };
    t.mock.method(Notification, "find", () => chain);
    const res = response();
    await handlerFor(notificationRoutes, "/")({ user: { userId: owner } }, res);
    assert.equal(res.body.success, true);
    assert.equal(limit, 100);
});

test("PASS: an index covers the pending-payment list and the expiry job", () => {
    const keys = Booking.schema.indexes().map(([fields]) => Object.keys(fields).join(","));
    assert.ok(keys.includes("paymentStatus,status,createdAt"));
});

// ---------------------------------------------------------------------------
// Admin actions
// ---------------------------------------------------------------------------

const cancel = handlerFor(bookingRoutes, "/:id/cancel");

test("PASS: admin cancel is one atomic update that skips cancelled bookings", async t => {
    const id = new mongoose.Types.ObjectId();
    const update = t.mock.method(Booking, "findOneAndUpdate", async () => ({ _id: id, userId: null, bookingReference: "GG-1", status: "CANCELLED" }));
    const res = response();
    await cancel({ params: { id: String(id) }, body: { reason: "Weather" } }, res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(update.mock.calls[0].arguments[0], { _id: String(id), status: { $ne: "CANCELLED" } });
    assert.equal(update.mock.calls[0].arguments[1].$set.status, "CANCELLED");
});

test("FAIL: cancelling an already-cancelled booking returns 409 and sends no notification", async t => {
    t.mock.method(Booking, "findOneAndUpdate", async () => null);
    t.mock.method(Booking, "exists", async () => ({ _id: "x" }));
    const notify = t.mock.method(Notification, "create", async () => ({}));
    const res = response();
    await cancel({ params: { id: owner }, body: { reason: "Weather" } }, res);
    assert.equal(res.statusCode, 409);
    assert.equal(notify.mock.callCount(), 0);
});

test("FAIL: cancelling a booking that does not exist returns 404", async t => {
    t.mock.method(Booking, "findOneAndUpdate", async () => null);
    t.mock.method(Booking, "exists", async () => null);
    const res = response();
    await cancel({ params: { id: owner }, body: { reason: "Weather" } }, res);
    assert.equal(res.statusCode, 404);
});

test("PASS: verify gives queue numbers in the same MT-05 format as checkout", async t => {
    const id = new mongoose.Types.ObjectId();
    const current = { _id: id, ferryId: String(departure._id), paymentStatus: "PENDING VERIFICATION", status: "PENDING PAYMENT VERIFICATION", requiredAmount: 100, queueNumber: "" };
    t.mock.method(Booking, "findById", () => Object.assign(Promise.resolve(current), { lean: async () => current }));
    t.mock.method(FerrySchedule, "findOneAndUpdate", async () => ({ queueCounter: 5 }));
    let saved;
    t.mock.method(Booking, "findOneAndUpdate", async (filter, update) => { saved = update; return { ...current, ...update.$set }; });
    t.mock.method(Notification, "create", async () => ({}));
    t.mock.method(AuditLog, "create", async () => ({}));
    t.mock.method(console, "log", () => {});
    const res = response();
    await bookingController.verifyPayment({ params: { id: String(id) }, admin: { id: owner }, body: {} }, res);
    assert.equal(saved?.$set?.queueNumber, "MT-05", res.body?.message);
});

// ---------------------------------------------------------------------------
// 14 Dec 2026: motorcycle bookings and the PPA fee
// ---------------------------------------------------------------------------
const { createSchedule, createSchedulesBulk, calculateScheduleCapacity } = require("../controllers/ferryScheduleController");
const { walkInFare } = require("../utils/fares");

test("PASS: a passenger without a motorcycle pays only the passenger fare (no PPA fee)", async t => {
    mockCheckout(t);
    const res = response();
    await createBooking({ user: { userId: owner }, body: body() }, res);
    assert.equal(res.statusCode, 201, res.body?.message);
    assert.equal(res.body.booking.ppaFee, 0);
    assert.equal(res.body.booking.requiredAmount, 35);
});

test("FAIL: a passenger without a motorcycle is never charged the ₱65 PPA fee", async t => {
    mockCheckout(t);
    const res = response();
    await createBooking({ user: { userId: owner }, body: { ...body(), ppaFee: 65, requiredAmount: 100 } }, res);
    assert.equal(res.statusCode, 201, res.body?.message);
    assert.notEqual(res.body.booking.requiredAmount, 100);
    assert.equal(res.body.booking.ppaFee, 0);
});

test("PASS: a motorcycle booking still includes the PPA fee", async t => {
    mockCheckout(t);
    const res = response();
    await createBooking({ user: { userId: owner }, body: { ...body(), vehicleType: "Motorcycle", motorcycleType: "standard", plateNumber: "ABC 123" } }, res);
    assert.equal(res.statusCode, 201, res.body?.message);
    assert.equal(res.body.booking.ppaFee, 65);
    // 285 motorcycle (covers the driver) + 5 stamp + 65 PPA
    assert.equal(res.body.booking.requiredAmount, 355);
});

test("PASS: walk-in passenger-only tickets have no PPA fee; motorcycle tickets keep it", () => {
    assert.deepEqual(walkInFare(1, false), { passengerFare: 35, motorcycleFare: 0, stampFee: 0, ppaFee: 0, requiredAmount: 35 });
    assert.equal(walkInFare(2, true).ppaFee, 65);
    assert.equal(walkInFare(2, true).requiredAmount, 390);
});

test("PASS: a new trip without a walk-in reserve keeps every motorcycle slot open online", async t => {
    let saved = null;
    t.mock.method(FerrySchedule, "findOne", async () => null);
    t.mock.method(FerrySchedule, "create", async doc => { saved = doc; return { ...doc, _id: "new" }; });
    const res = response();
    await createSchedule({ body: { vesselName: "MV Halili", route: "Iloilo → Guimaras", date: "2099-10-14", departureTime: "09:30", arrivalTime: "10:00", motorcycleCapacity: 10 } }, res);
    assert.equal(res.statusCode, 201, res.body?.message);
    assert.equal(saved.walkInMotorcycleCapacity, 0);
});

test("PASS: generated trips without a walk-in reserve keep motorcycle slots open online", async t => {
    let inserted = [];
    t.mock.method(FerrySchedule, "find", () => ({ select: () => ({ lean: async () => [] }) }));
    t.mock.method(FerrySchedule, "insertMany", async docs => { inserted = docs; return docs; });
    const res = response();
    await createSchedulesBulk({ body: { trips: [{ vesselName: "MV Halili", route: "Iloilo → Guimaras", date: "2099-10-14", departureTime: "09:30", arrivalTime: "10:00", motorcycleCapacity: 10 }] } }, res);
    assert.equal(res.statusCode, 201, res.body?.message);
    assert.equal(inserted[0].walkInMotorcycleCapacity, 0);
});

test("FAIL: a trip whose whole motorcycle space is reserved for walk-ins shows 0 online slots", async () => {
    const trip = { ...departure, walkInMotorcycleCapacity: 10 };
    const full = await calculateScheduleCapacity(trip, [], []);
    assert.equal(full.motorcycleRemaining, 0);
    assert.equal(full.motorcycleFull, true);
    const open = await calculateScheduleCapacity({ ...departure, walkInMotorcycleCapacity: 0 }, [], []);
    assert.equal(open.motorcycleRemaining, 10);
    assert.equal(open.motorcycleFull, false);
});

// ---------------------------------------------------------------------------
// Payment amount check (passenger confirms the amount before the receipt)
// ---------------------------------------------------------------------------

test("PASS: a declared amount equal to the server total is saved for the admin", async t => {
    mockCheckout(t);
    const res = response();
    // One regular passenger, no motorcycle: ₱35, no PPA fee.
    await createBooking({ user: { userId: owner }, body: { ...body(), declaredAmount: 35 } }, res);
    assert.equal(res.statusCode, 201, res.body?.message);
    assert.equal(res.body.booking.declaredAmount, 35);
    assert.equal(res.body.booking.requiredAmount, 35);
});

for (const declaredAmount of [30, 40, 35.01, "abc", -35]) {
    test(`FAIL: a declared amount of ${JSON.stringify(declaredAmount)} that is not the server total is refused`, async t => {
        const { save } = mockCheckout(t);
        const res = response();
        await createBooking({ user: { userId: owner }, body: { ...body(), declaredAmount } }, res);
        assert.equal(res.statusCode, 400);
        assert.equal(save.mock.callCount(), 0);
    });
}

test("FAIL: an edited client total cannot lower the amount the server expects", async t => {
    const { save } = mockCheckout(t);
    const res = response();
    await createBooking({ user: { userId: owner }, body: { ...body(), requiredAmount: 1, declaredAmount: 1 } }, res);
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.code, "AMOUNT_MISMATCH");
    assert.equal(res.body.requiredAmount, 35);
    assert.equal(save.mock.callCount(), 0);
});

test("PASS: older app versions without a declared amount still book (saved as not provided)", async t => {
    mockCheckout(t);
    const res = response();
    await createBooking({ user: { userId: owner }, body: body() }, res);
    assert.equal(res.statusCode, 201, res.body?.message);
    assert.equal(res.body.booking.declaredAmount, null);
});
