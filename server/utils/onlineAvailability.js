const Booking = require("../models/Booking");
const { calculateScheduleCapacity, CAPACITY_BOOKING_FIELDS } = require("../controllers/ferryScheduleController");

// Server-side availability rule for online checkout. It uses the same
// calculation (and closure records) that the public schedule endpoint shows
// passengers, so a trip that looks bookable in the app is accepted here and a
// closed or full trip cannot be booked by calling the API directly.
const checkOnlineAvailability = async ({ schedule, passengerCount, motorcycle, session }) => {
    const [year, month, day] = String(schedule.date || "").split("-");
    const dateFormats = [schedule.date, `${Number(month)}/${Number(day)}/${year}`, `${month}/${day}/${year}`];
    const dateBookings = await Booking.find({
        date: { $in: dateFormats },
        status: { $ne: "CANCELLED" },
        paymentStatus: { $ne: "REJECTED" }
    }, CAPACITY_BOOKING_FIELDS).session(session || null).lean(); // only the fields the count needs
    const capacity = await calculateScheduleCapacity(schedule, dateBookings);
    if (capacity.manualClosed) return "Online booking is closed for this departure. Please choose another trip.";
    if (capacity.passengers + passengerCount > capacity.passengerCapacity) {
        return capacity.passengerRemaining > 0
            ? `Only ${capacity.passengerRemaining} passenger seat${capacity.passengerRemaining === 1 ? "" : "s"} remain on this departure.`
            : "This departure is fully booked. Please choose another trip.";
    }
    // Motorcycle space reserved for walk-in (terminal) sales is not available online.
    if (motorcycle && capacity.motorcycleRemaining < 1) {
        return "Motorcycle space on this departure is fully booked. Please choose another trip.";
    }
    return "";
};

module.exports = { checkOnlineAvailability };
