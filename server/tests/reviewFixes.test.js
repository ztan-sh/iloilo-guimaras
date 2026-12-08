const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const Booking = require("../models/Booking");
const FerrySchedule = require("../models/FerrySchedule");
const FerryClosure = require("../models/FerryClosure");
const VesselPricing = require("../models/VesselPricing");
const DiscountRequest = require("../models/DiscountRequest");
const Notification = require("../models/Notification");
const User = require("../models/User");
const paymentRoutes = require("../routes/paymentRoutes");
const bookingRoutes = require("../routes/bookingRoutes");
const validateObjectIdParam = require("../middleware/validateObjectId");
const { expirePendingBookings } = require("../jobs/expireReservations");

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

test("a receipt already used by another passenger's booking is refused", async t => {
    const { save } = mockCheckout(t, { receiptBooking: { userId: other, status: "PENDING PAYMENT VERIFICATION", paymentStatus: "PENDING VERIFICATION" } });
    const res = response();
    await createBooking({ user: { userId: owner }, body: body() }, res);
    assert.equal(res.statusCode, 409);
    assert.equal(save.mock.callCount(), 0);
});

test("re-sending the same receipt returns the booking it already created", async t => {
    const existing = { userId: owner, bookingReference: "GG-ABCDEFGHJK", status: "PENDING PAYMENT VERIFICATION", paymentStatus: "PENDING VERIFICATION" };
    const { save } = mockCheckout(t, { receiptBooking: existing });
    const res = response();
    await createBooking({ user: { userId: owner }, body: body() }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.booking.bookingReference, "GG-ABCDEFGHJK");
    assert.equal(save.mock.callCount(), 0);
});

test("a receipt claimed by a simultaneous checkout is refused inside the transaction", async t => {
    const { save } = mockCheckout(t, { claimed: false });
    const res = response();
    await createBooking({ user: { userId: owner }, body: body() }, res);
    assert.equal(res.statusCode, 409);
    assert.equal(save.mock.callCount(), 0);
});

test("a passenger cannot hold more than 3 unverified bookings", async t => {
    const { save } = mockCheckout(t, { pending: 3 });
    const res = response();
    await createBooking({ user: { userId: owner }, body: body() }, res);
    assert.equal(res.statusCode, 429);
    assert.equal(save.mock.callCount(), 0);
});

test("the server makes the booking reference and claims the receipt for it", async t => {
    const { claims } = mockCheckout(t);
    const res = response();
    await createBooking({ user: { userId: owner }, body: { ...body(), bookingReference: "GG-123456" } }, res);
    assert.equal(res.statusCode, 201, res.body?.message);
    const reference = res.body.booking.bookingReference;
    assert.match(reference, /^GG-[A-Z2-9]{10}$/);
    assert.equal(claims.length, 1);
    assert.equal(claims[0].update.$set["metadata.bookingReference"], reference);
});

test("the same passenger cannot be listed twice to repeat a discount", async t => {
    const { save } = mockCheckout(t);
    const res = response();
    const people = [{ id: owner, name: "Ana", age: 24, gender: "Female" }, { id: owner, name: "Ana", age: 24, gender: "Female" }];
    await createBooking({ user: { userId: owner }, body: { ...body(), passengers: 2, passengerDetails: people } }, res);
    assert.equal(res.statusCode, 400);
    assert.match(res.body.message, /only be listed once/);
    assert.equal(save.mock.callCount(), 0);
});

test("motorcycle fare covers the driver: no seat charge and no driver discount", async t => {
    mockCheckout(t, { category: "Student" });
    t.mock.method(DiscountRequest, "findOne", () => ({ lean: async () => ({ _id: new mongoose.Types.ObjectId(), status: "approved" }) }));
    const people = [{ id: owner, name: "Ana", age: 24, gender: "Female", category: "Student" }, { id: "rider-2", name: "Bea", age: 20, gender: "Female", category: "Student" }];
    const res = response();
    await createBooking({ user: { userId: owner }, body: { ...body(), passengers: 2, passengerDetails: people, vehicleType: "Motorcycle", motorcycleType: "standard", plateNumber: "ABC 123" } }, res);
    assert.equal(res.statusCode, 201, res.body?.message);
    const saved = res.body.booking;
    // One rider seat (35) + motorcycle 285 + stamp 5 + PPA 65 - rider's 20% (7).
    assert.equal(saved.passengerFare, 35);
    assert.equal(saved.discountAmount, 7);
    assert.equal(saved.requiredAmount, 383);
});

test("a passenger can only open bookings they own by reference", async t => {
    const lookup = handlerFor(bookingRoutes, "/reference/:bookingReference");
    const find = t.mock.method(Booking, "findOne", async () => null);
    const res = response();
    await lookup({ params: { bookingReference: "GG-W-1234ABCD" }, user: { userId: owner } }, res);
    assert.equal(res.statusCode, 404);
    assert.deepEqual(find.mock.calls[0].arguments[0], { bookingReference: "GG-W-1234ABCD", userId: owner });
});

test("malformed record ids are rejected with 400", () => {
    const res = response(); let passed = false;
    validateObjectIdParam({}, res, () => { passed = true; }, "not-an-id");
    assert.equal(res.statusCode, 400); assert.equal(passed, false);
    validateObjectIdParam({}, response(), () => { passed = true; }, owner);
    assert.equal(passed, true);
});

test("unverified bookings expire one hour after their ferry leaves", async t => {
    const now = new Date("2026-12-09T06:00:00Z"); // 2:00 PM Manila
    const rows = [
        { _id: "a", userId: owner, bookingReference: "GG-OLD", date: "12/9/2026", time: "12:30" },      // left 1.5 h ago
        { _id: "b", userId: owner, bookingReference: "GG-SOON", date: "2026-12-09", departureTime: "13:30" }, // left 30 min ago
        { _id: "c", userId: owner, bookingReference: "GG-LATER", date: "2026-12-10", departureTime: "09:00" }
    ];
    t.mock.method(Booking, "find", () => ({ select: () => ({ lean: async () => rows }) }));
    const update = t.mock.method(Booking, "findOneAndUpdate", async filter => ({ ...rows.find(r => r._id === filter._id) }));
    const notify = t.mock.method(Notification, "create", async () => ({}));
    assert.equal(await expirePendingBookings(now), 1);
    assert.equal(update.mock.calls[0].arguments[0]._id, "a");
    assert.equal(update.mock.calls[0].arguments[0].paymentStatus, "PENDING VERIFICATION");
    assert.equal(update.mock.calls[0].arguments[1].$set.status, "CANCELLED");
    assert.equal(notify.mock.callCount(), 1);
});
