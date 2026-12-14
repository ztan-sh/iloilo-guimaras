// One-off fix: upcoming trips that reserve ALL motorcycle space for walk-in
// sales leave 0 slots online, so passengers cannot book with a motorcycle.
// This sets their walk-in reserve to 0 so every motorcycle slot can be booked
// online (staff can still sell walk-in motorcycles while space is left).
//
// Usage (from the server folder, with MONGO_URI in server/.env):
//   node scripts/openOnlineMotorcycleSlots.js          -> preview only, changes nothing
//   node scripts/openOnlineMotorcycleSlots.js --apply  -> updates the trips
require("dotenv").config();
const mongoose = require("mongoose");
const FerrySchedule = require("../models/FerrySchedule");
const { manilaDate } = require("../utils/staffTrip");

const filter = () => ({
    date: { $gte: manilaDate() },
    motorcycleCapacity: { $gt: 0 },
    $expr: { $gte: ["$walkInMotorcycleCapacity", "$motorcycleCapacity"] }
});

const run = async () => {
    const apply = process.argv.includes("--apply");
    await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000 });
    try {
        const trips = await FerrySchedule.find(filter()).select("date vesselName departureTime motorcycleCapacity walkInMotorcycleCapacity").sort({ date: 1, departureTime: 1 }).lean();
        console.log(`${trips.length} upcoming trip(s) have no online motorcycle slots.`);
        trips.slice(0, 20).forEach(trip => console.log(`  ${trip.date} ${trip.departureTime} ${trip.vesselName}: walk-in ${trip.walkInMotorcycleCapacity} of ${trip.motorcycleCapacity}`));
        if (trips.length > 20) console.log(`  ...and ${trips.length - 20} more`);
        if (!apply) {
            console.log("Preview only. Run again with --apply to open these slots for online booking.");
            return;
        }
        const result = await FerrySchedule.updateMany(filter(), { $set: { walkInMotorcycleCapacity: 0 } });
        console.log(`Updated ${result.modifiedCount} trip(s). Online motorcycle booking is now open on them.`);
    } finally {
        await mongoose.disconnect();
    }
};

run().catch(error => { console.error(error.message); process.exitCode = 1; });
