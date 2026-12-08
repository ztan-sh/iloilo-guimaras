const test = require("node:test");
const assert = require("node:assert/strict");
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-only-secret";

const User = require("../models/User");
const Booking = require("../models/Booking");
const FerrySchedule = require("../models/FerrySchedule");
const FerryClosure = require("../models/FerryClosure");
const { login } = require("../controllers/authController");
const { getSchedulesForDate, calculateScheduleCapacity } = require("../controllers/ferryScheduleController");

const response = () => ({
    statusCode: 200,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    cookie() { return this; },
    setHeader() {}, set() { return this; }
});

const departure = (time, vesselName = "MV Halili") => ({
    _id: new mongoose.Types.ObjectId(), route: "Iloilo → Guimaras", vesselName,
    date: "2026-12-20", departureTime: time, passengerCapacity: 100, motorcycleCapacity: 10
});

test("sign-in loads only the fields it needs, never the stored photos", async t => {
    const password = await bcrypt.hash("Correct#Horse1", 4);
    let selected = "";
    t.mock.method(User, "findOne", () => ({
        select(fields) {
            selected = fields;
            return { lean: async () => ({ _id: new mongoose.Types.ObjectId(), fullName: "Ana", email: "ana@example.com", phoneNumber: "0917", password, tokenVersion: 0 }) };
        }
    }));

    const res = response();
    await login({ body: { email: "Ana@Example.com ", password: "Correct#Horse1" }, get: () => "native" }, res);

    assert.equal(res.statusCode, 200);
    assert.ok(res.body.token);
    assert.equal(res.body.user.fullName, "Ana");
    assert.match(selected, /\bpassword\b/);
    assert.match(selected, /\btokenVersion\b/);
    assert.doesNotMatch(selected, /profilePicture|discountIdPhoto/);
});

test("the schedule list loads the day's closures once instead of once per departure", async t => {
    const trips = [departure("06:00"), departure("09:30"), departure("13:00", "MV FastCraft")];
    t.mock.method(FerrySchedule, "find", () => ({ sort: async () => trips }));
    t.mock.method(Booking, "find", () => ({ select: () => ({ lean: async () => [] }) }));
    const closuresQuery = t.mock.method(FerryClosure, "find", () => ({
        lean: async () => [{ date: "2026-12-20", ferryId: String(trips[1]._id), ferryName: "single departure", isClosed: true }]
    }));
    t.mock.method(FerryClosure, "findOne", () => assert.fail("must not query closures per departure"));

    const res = response();
    await getSchedulesForDate({ query: { date: "2026-12-20" } }, res);

    assert.equal(res.statusCode, 200);
    assert.equal(closuresQuery.mock.callCount(), 1);
    assert.deepEqual(res.body.schedules.map(s => s.manualClosed), [false, true, false]);
});

test("a preloaded closure matches by departure id, vessel id or vessel name exactly like the database query", async () => {
    const trip = departure("09:30");
    const cases = [
        [{ ferryId: String(trip._id), ferryName: "x" }, true],
        [{ ferryId: "MV Halili", ferryName: "x" }, true],
        [{ ferryId: "other", ferryName: "MV Halili" }, true],
        [{ ferryId: "other", ferryName: "MV FastCraft" }, false]
    ];
    for (const [closure, closed] of cases) {
        const capacity = await calculateScheduleCapacity(trip, [], [{ date: trip.date, isClosed: true, ...closure }]);
        assert.equal(capacity.manualClosed, closed, JSON.stringify(closure));
    }
    const otherDay = await calculateScheduleCapacity(trip, [], [{ date: "2026-12-21", isClosed: true, ferryId: "MV Halili", ferryName: "MV Halili" }]);
    assert.equal(otherDay.manualClosed, false);
});
