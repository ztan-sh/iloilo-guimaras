const Booking = require("../models/Booking");
const Notification = require("../models/Notification");
const { normalizeDate, normalizeTime } = require("../utils/staffTrip");

// Online bookings wait in "PENDING PAYMENT VERIFICATION" until an admin checks
// the receipt. Once the departure has left, an unverified booking can never be
// used, so it is cancelled and the passenger is told. The receipt and payment
// status are kept, so an admin can still find the payment for a refund.
const GRACE_MS = 60 * 60 * 1000; // 1 hour after departure
const INTERVAL_MS = 15 * 60 * 1000;

const departureOf = booking => {
    const date = normalizeDate(booking.date);
    const time = normalizeTime(booking.departureTime || booking.time);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !time) return null;
    const departure = new Date(`${date}T${time}:00+08:00`);
    return Number.isFinite(departure.getTime()) ? departure : null;
};

const PENDING = { status: "PENDING PAYMENT VERIFICATION", paymentStatus: "PENDING VERIFICATION", ticketSource: { $ne: "WALK_IN" } };

async function expirePendingBookings(now = new Date()) {
    const pending = await Booking.find(PENDING).select("_id userId bookingReference date time departureTime").lean();
    let expired = 0;
    for (const booking of pending) {
        const departure = departureOf(booking);
        if (!departure || departure.getTime() + GRACE_MS > now.getTime()) continue;
        // Conditional update: an admin verifying at the same moment wins.
        const updated = await Booking.findOneAndUpdate({ _id: booking._id, ...PENDING }, { $set: { status: "CANCELLED" } }, { new: true });
        if (!updated) continue;
        expired += 1;
        if (updated.userId) {
            await Notification.create({
                userId: updated.userId, type: "booking_cancelled", title: "Booking expired",
                message: `Booking ${updated.bookingReference} was not verified before the ferry left, so it has expired. If you paid, contact the terminal with your receipt for a refund.`,
                bookingId: updated._id, bookingReference: updated.bookingReference
            }).catch(error => console.error("Expiry notification error:", error));
        }
    }
    return expired;
}

let timer = null;
function startReservationExpiry() {
    if (timer) return timer;
    const run = () => expirePendingBookings()
        .then(count => { if (count) console.log(`Expired ${count} unverified booking(s) after departure.`); })
        .catch(error => console.error("Booking expiry job error:", error));
    run();
    timer = setInterval(run, INTERVAL_MS);
    timer.unref?.();
    return timer;
}

module.exports = { expirePendingBookings, startReservationExpiry, departureOf };
