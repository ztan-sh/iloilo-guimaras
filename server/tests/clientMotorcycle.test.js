const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Booking = require('../models/Booking');
const FerrySchedule = require('../models/FerrySchedule');
const FerryClosure = require('../models/FerryClosure');
const VesselPricing = require('../models/VesselPricing');
const User = require('../models/User');
const paymentRoutes = require('../routes/paymentRoutes');

const createBooking = paymentRoutes.stack.find(layer => layer.route?.path === '/create-booking').route.stack.at(-1).handle;
const owner = '507f1f77bcf86cd799439011';
const departure = {
    _id: new mongoose.Types.ObjectId(), date: '2099-10-14', departureTime: '09:30', arrivalTime: '10:00',
    route: 'Iloilo → Guimaras', vesselName: 'MV Halili', passengerCapacity: 100, motorcycleCapacity: 10, queueCounter: 0
};
// Fares come from the admin's saved vessel pricing, never from the client.
const pricing = { vesselName: 'MV Halili', solo: 40, motorcycle: 150, smallBikeStamp: 0, bigBike: 150, bigBikeStamp: 0, ppa: 65 };
const body = {
    bookingReference: 'GG-UI-CHECK', origin: 'Iloilo', destination: 'Guimaras', ferryId: String(departure._id),
    date: departure.date, time: '09:30', passengerName: 'Test Passenger',
    passengerAge: 24, passengerGender: 'Female', passengers: 1,
    vehicleType: 'Motorcycle', plateNumber: 'TEST 123', passengerFare: 40,
    motorcycleFare: 150, ppaFee: 65, requiredAmount: 255, paymentMethod: 'Maya / QRPh',
    paymentProof: { fileName: 'payment-proof-test.png' }
};
const response = () => ({ statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(value) { this.body = value; return this; } });

// Stand-ins for the database pieces checkout depends on: the owner's
// uploaded receipt (GridFS), the departure, pricing, the account and a
// transaction session.
const mockCheckoutDependencies = t => {
    const receipt = { length: 100, metadata: { contentType: 'image/png', userId: owner, originalName: 'test.png' } };
    const files = { find: () => ({ sort() { return this; }, next: async () => receipt }), updateOne: async () => ({ matchedCount: 1 }), s: {} };
    const hadDb = Object.getOwnPropertyDescriptor(mongoose.connection, 'db');
    Object.defineProperty(mongoose.connection, 'db', { value: { collection: () => files }, configurable: true, writable: true });
    t.after(() => { if (hadDb) Object.defineProperty(mongoose.connection, 'db', hadDb); else delete mongoose.connection.db; });

    t.mock.method(console, 'log', () => {});
    t.mock.method(FerrySchedule, 'findOne', async () => departure);
    t.mock.method(FerrySchedule, 'findOneAndUpdate', async () => ({ ...departure, queueCounter: 1, _id: departure._id }));
    t.mock.method(VesselPricing, 'findOne', () => ({ lean: async () => pricing }));
    t.mock.method(User, 'findById', () => ({ select: () => ({ lean: async () => ({ fullName: 'Test Passenger', age: 24, gender: 'Female', category: 'Regular' }) }) }));
    t.mock.method(Booking, 'find', () => ({ session: () => ({ lean: async () => [] }) }));
    t.mock.method(FerryClosure, 'findOne', () => ({ lean: async () => null }));
    t.mock.method(mongoose, 'startSession', async () => ({ withTransaction: async fn => fn(), endSession: async () => {} }));
    // No other booking uses this receipt and the passenger has no pending bookings.
    t.mock.method(Booking, 'countDocuments', () => Object.assign(Promise.resolve(0), { session: async () => 0 }));
};

test('client motorcycle answers are stored without changing fares, ownership, or payment state', async t => {
    mockCheckoutDependencies(t);
    t.mock.method(Booking, 'findOne', () => ({ lean: async () => null }));
    t.mock.method(Booking.prototype, 'save', async function () { await this.validate(); return this; });
    for (const motorcycleType of ['standard', 'big-bike']) {
        const res = response();
        await createBooking({ user: { userId: owner }, body: { ...body, motorcycleType, userId: 'ignored-client-owner' } }, res);
        assert.equal(res.statusCode, 201, res.body?.message);
        const saved = res.body.booking.toObject();
        assert.equal(saved.motorcycleType, motorcycleType);
        assert.equal(saved.vehicleType, 'Motorcycle');
        assert.equal(String(saved.userId), owner);
        assert.equal(saved.motorcycleFare, 150);
        // The motorcycle fare covers the driver: 150 + 0 stamp + 65 PPA.
        assert.equal(saved.passengerFare, 0);
        assert.equal(saved.requiredAmount, 215);
        assert.match(saved.bookingReference, /^GG-[A-Z2-9]{10}$/);
        assert.notEqual(saved.bookingReference, 'GG-UI-CHECK');
        assert.equal(saved.paymentStatus, 'PENDING VERIFICATION');
        assert.equal(saved.totalPaid, null);
    }
    const legacy = response();
    await createBooking({ user: { userId: owner }, body: { ...body } }, legacy);
    assert.equal(legacy.statusCode, 201, legacy.body?.message);
    assert.equal(legacy.body.booking.motorcycleType, 'standard');
    const passengerOnly = response();
    await createBooking({ user: { userId: owner }, body: { ...body, vehicleType: 'No Motorcycle', motorcycleType: 'big-bike', motorcycleFare: 0, requiredAmount: 40 } }, passengerOnly);
    assert.equal(passengerOnly.statusCode, 201, passengerOnly.body?.message);
    assert.equal(passengerOnly.body.booking.motorcycleType, '');
    // No motorcycle: the passenger pays only their fare (no PPA fee).
    assert.equal(passengerOnly.body.booking.requiredAmount, 40);
    assert.equal(passengerOnly.body.booking.ppaFee, 0);
});

test('invalid motorcycle answers are rejected before reserving or saving a booking', async t => {
    mockCheckoutDependencies(t);
    const find = t.mock.method(Booking, 'findOne', () => ({ lean: async () => null }));
    const save = t.mock.method(Booking.prototype, 'save', async function () { return this; });
    const res = response();
    await createBooking({ user: { userId: owner }, body: { ...body, motorcycleType: 'car' } }, res);
    assert.equal(res.statusCode, 400);
    assert.equal(find.mock.callCount(), 0);
    assert.equal(save.mock.callCount(), 0);
});
