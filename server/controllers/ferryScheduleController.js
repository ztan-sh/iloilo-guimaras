const FerrySchedule = require("../models/FerrySchedule");
const Booking = require("../models/Booking");
const FerryClosure = require("../models/FerryClosure");
const Notification = require("../models/Notification");
const ScheduleDayControl = FerryClosure.ScheduleDayControl;
const { belongsToTrip, hasMotorcycle } = require("../utils/staffTrip");

const notifySchedulePassengers = async (schedule, { type, title, message }) => {
    const bookings = await Booking.find({ ferryId: String(schedule._id), userId: { $ne: null }, status: { $ne: "CANCELLED" } })
        .select("_id userId bookingReference")
        .lean();
    if (!bookings.length) return 0;
    await Notification.insertMany(bookings.map(booking => ({
        userId: booking.userId, type, title, message,
        bookingId: booking._id, bookingReference: booking.bookingReference
    })));
    return bookings.length;
};

const PASSENGER_CAPACITY = 100;
const MOTORCYCLE_CAPACITY = 10;
const ACTIVE_VESSELS = ["MV Halili", "MV FastCraft", "MV Felipe"];
const LEGACY_VESSELS = ["MV Felipe III"];

const normalizeText = (value) =>
    String(value || "")
        .trim()
        .toLowerCase()
        .replace(/\s+/g, " ");

const canonicalVesselName = (value) => {
    const normalized = normalizeText(value);
    if (normalized === "mv felipe iii") return "MV Felipe";
    return ACTIVE_VESSELS.find(name => normalizeText(name) === normalized) || "";
};

const vesselNamesFor = (value) => {
    const canonical = canonicalVesselName(value);
    return canonical === "MV Felipe" ? [canonical, ...LEGACY_VESSELS] : [canonical];
};

const normalizeDate = (value) => {
    const text = String(value || "").trim();

    if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
        return text;
    }

    const slashMatch = text.match(
        /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/
    );

    if (slashMatch) {
        return `${slashMatch[3]}-${String(slashMatch[1]).padStart(2, "0")}-${String(slashMatch[2]).padStart(2, "0")}`;
    }

    return "";
};

const normalizeTime = (value) => {
    const text = String(value || "").trim();

    if (/^\d{2}:\d{2}$/.test(text)) {
        const [hour, minute] = text.split(":").map(Number);
        return hour <= 23 && minute <= 59 ? text : "";
    }

    const match = text.match(
        /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i
    );

    if (!match) {
        return "";
    }

    let hour = Number(match[1]);
    const minute = Number(match[2]);
    const period = match[3].toUpperCase();

    if (period === "AM" && hour === 12) {
        hour = 0;
    }

    if (period === "PM" && hour !== 12) {
        hour += 12;
    }

    if (hour > 23 || minute > 59) {
        return "";
    }

    return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
};

const isAllowedDepartureTime = (value) => {
    return Boolean(normalizeTime(value));
};

const isAllowedArrivalTime = (value) => {
    if (!value) {
        return true;
    }

    const normalized = normalizeTime(value);

    if (!normalized) {
        return false;
    }

    return Boolean(normalized);
};

const formatTime = (value) => {
    const normalized = normalizeTime(value);

    if (!normalized) {
        return "";
    }

    const [hourText, minuteText] = normalized.split(":");

    let hour = Number(hourText);

    const period =
        hour >= 12
            ? "PM"
            : "AM";

    hour %= 12;

    if (hour === 0) {
        hour = 12;
    }

    return `${hour}:${minuteText} ${period}`;
};

const resetSchedulesForDate = async (req, res) => {
    try {
        const date = normalizeDate(req.query.date || req.body?.date);
        if (!date) {
            return res.status(400).json({ success: false, message: "Choose a valid travel date to reset." });
        }

        const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
        const todayParts = Object.fromEntries(parts.filter(part => part.type !== "literal").map(part => [part.type, part.value]));
        const today = `${todayParts.year}-${todayParts.month}-${todayParts.day}`;

        if (date >= today) {
            const activeBookings = await Booking.countDocuments({
                date,
                status: { $nin: ["CANCELLED"] },
                paymentStatus: { $nin: ["REJECTED", "CANCELLED"] }
            });
            if (activeBookings > 0) {
                return res.status(409).json({
                    success: false,
                    message: `This date has ${activeBookings} active booking${activeBookings === 1 ? "" : "s"}. Resolve those bookings before resetting trips so passengers are not left without their scheduled crossing.`
                });
            }
        }

        await ScheduleDayControl.findOneAndUpdate(
            { date }, { $set: { suppressDefaults: true } },
            { upsert: true, new: true, setDefaultsOnInsert: true }
        );

        const [schedules, closures] = await Promise.all([
            FerrySchedule.deleteMany({ date }),
            FerryClosure.deleteMany({ date })
        ]);

        return res.status(200).json({
            success: true, date,
            removedTrips: schedules.deletedCount || 0,
            removedClosures: closures.deletedCount || 0,
            message: "The selected day's schedules were reset. Booking and payment records were kept."
        });
    } catch (error) {
        console.error("Reset ferry schedules error:", error);
        return res.status(500).json({ success: false, message: "Unable to reset schedules for this date." });
    }
};
// True when a FerryClosure record closes online booking for this departure.
// Mirrors the per-schedule query below so a day's closures can be loaded once.
const closureMatchesSchedule = (closure, schedule) =>
    Boolean(closure) &&
    closure.isClosed === true &&
    closure.date === schedule.date &&
    (
        closure.ferryId === schedule._id.toString() ||
        closure.ferryId === schedule.vesselName ||
        vesselNamesFor(schedule.vesselName).includes(closure.ferryName)
    );

// Booking fields used by capacity counting (belongsToTrip, hasMotorcycle and
// the passenger count). Loading only these keeps the schedule response fast
// as the number of bookings per day grows.
const CAPACITY_BOOKING_FIELDS =
    "date time departureTime origin destination vesselName ferryName ferryId passengers numberOfPassengers passengerCount vehicleType ticketSource";

// `closures` is optional: pass the day's closed FerryClosure records (as
// getSchedulesForDate does) to avoid one database query per departure.
const calculateScheduleCapacity = async (schedule, bookings, closures) => {
    // Count only the bookings for THIS departure (date, time, direction and
    // vessel). A vessel makes several crossings a day, so matching by vessel
    // name alone made every crossing share one day-wide count.
    const matchingBookings = bookings.filter((booking) => belongsToTrip(booking, schedule));

    const passengers =
        matchingBookings.reduce(
            (total, booking) => {
                const count =
                    Number(
                        booking.passengers ||
                        booking.numberOfPassengers ||
                        booking.passengerCount ||
                        1
                    );

                return (
                    total +
                    (
                        Number.isFinite(count)
                            ? Math.max(1, count)
                            : 1
                    )
                );
            },
            0
        );

    // hasMotorcycle treats "No Motorcycle" correctly (a plain
    // includes("motorcycle") check counted passenger-only bookings).
    const motorcycleBookings = matchingBookings.filter(hasMotorcycle);
    const motorcycles = motorcycleBookings.length;
    const walkInMotorcycles = motorcycleBookings.filter(booking => booking.ticketSource === "WALK_IN").length;
    const onlineMotorcycles = motorcycles - walkInMotorcycles;

    const passengerCapacity =
        Number(schedule.passengerCapacity) || PASSENGER_CAPACITY;

    const motorcycleCapacity =
        Number(schedule.motorcycleCapacity ?? MOTORCYCLE_CAPACITY);

    // Part of the motorcycle space can be reserved for terminal (walk-in)
    // sales. Online passengers may only use the rest.
    const walkInMotorcycleCapacity = Math.min(
        motorcycleCapacity,
        Math.max(0, Number(schedule.walkInMotorcycleCapacity) || 0)
    );
    const onlineMotorcycleCapacity = motorcycleCapacity - walkInMotorcycleCapacity;
    const onlineMotorcycleRemaining = Math.max(0, Math.min(
        onlineMotorcycleCapacity - onlineMotorcycles,
        motorcycleCapacity - motorcycles
    ));

    const manualClosure = Array.isArray(closures)
        ? closures.find(closure => closureMatchesSchedule(closure, schedule))
        : await FerryClosure.findOne({
            date: schedule.date,

            $or: [
                {
                    ferryId:
                        schedule._id.toString()
                },
                {
                    ferryId:
                        schedule.vesselName
                },
                {
                ferryName:
                    { $in: vesselNamesFor(schedule.vesselName) }
                }
            ],

            isClosed: true
        }).lean();

    const passengerFull =
        passengers >= passengerCapacity;

    const bookingClosed =
        Boolean(manualClosure) ||
        passengerFull;

    return {
        id:
            schedule._id.toString(),

        ferryId:
            schedule._id.toString(),

        vesselName:
            canonicalVesselName(schedule.vesselName),

        ferryName:
            canonicalVesselName(schedule.vesselName),

        route:
            schedule.route,

        origin:
            schedule.route.startsWith(
                "Guimaras"
            )
                ? "Guimaras"
                : "Iloilo",

        destination:
            schedule.route.startsWith(
                "Guimaras"
            )
                ? "Iloilo"
                : "Guimaras",

        date:
            schedule.date,

        departureTime:
            formatTime(
                schedule.departureTime
            ),

        time:
            schedule.time ||
            schedule.departureTime,

        arrivalTime:
            formatTime(
                schedule.arrivalTime
            ),

        passengers,

        passengerCapacity,
        passengerRemaining: Math.max(0, passengerCapacity - passengers),
        vehicles: motorcycles,
        motorcycles,
        vehicleCapacity: motorcycleCapacity,
        motorcycleCapacity,
        walkInMotorcycleCapacity,
        onlineMotorcycleCapacity,
        onlineMotorcycles,
        // Remaining space that an online passenger can still book.
        vehicleRemaining: onlineMotorcycleRemaining,
        motorcycleRemaining: onlineMotorcycleRemaining,
        manualClosed: Boolean(manualClosure),
        passengerFull,
        motorcycleFull: onlineMotorcycleRemaining <= 0,
        automaticallyFull: passengerFull,
        bookingClosed,

        isDefault:
            Boolean(
                schedule.isDefault
            )
    };
};

const getSchedulesForDate = async (
    req,
    res
) => {
    try {
        const requestedDate =
            normalizeDate(
                req.query.date ||
                new Date()
                    .toISOString()
                    .slice(0, 10)
            );

        if (!requestedDate) {
            return res.status(400).json({
                success: false,
                message:
                    "A valid date is required (YYYY-MM-DD)."
            });
        }
        /*
         * IMPORTANT:
         * Both Admin and Passenger use this
         * controller.
         *
         * Only schedules belonging to the
         * requested date are returned.
         */
        const schedules =
            await FerrySchedule.find({
                date: requestedDate,
                vesselName: { $in: [...ACTIVE_VESSELS, ...LEGACY_VESSELS] },
                // Exclude legacy placeholder trips created by older versions.
                isDefault: { $ne: true },

                /*
                 * Existing schedules remain visible
                 * unless explicitly disabled.
                 */
                active: {
                    $ne: false
                }
            }).sort({
                departureTime: 1
            });

        // Query only this day's bookings. Loading every booking and filtering
        // in Node made the passenger schedule increasingly slow as the
        // database grew. Accept legacy slash-formatted dates as well.
        const [year, month, day] = requestedDate.split("-");
        const dateFormats = [
            requestedDate,
            `${Number(month)}/${Number(day)}/${year}`,
            `${month}/${day}/${year}`
        ];
        // Load the day's bookings and closures once, in parallel, instead of
        // one closure query per departure (that ran one after another and
        // made the passenger dashboard wait for every round trip).
        const [dateBookings, dayClosures] = await Promise.all([
            Booking.find({
                date: { $in: dateFormats },
                status: { $ne: "CANCELLED" },
                paymentStatus: { $ne: "REJECTED" }
            }).select(CAPACITY_BOOKING_FIELDS).lean(),
            FerryClosure.find({
                date: requestedDate,
                isClosed: true
            }).lean()
        ]);

        const capacities = await Promise.all(
            schedules.map(schedule =>
                calculateScheduleCapacity(
                    schedule,
                    dateBookings,
                    dayClosures
                )
            )
        );

        return res.status(200).json({
            success: true,

            date:
                requestedDate,

            schedules:
                capacities,

            /*
             * Keep capacities as well because
             * existing frontend code may use it.
             */
            capacities
        });

    } catch (error) {
        console.error(
            "Get ferry schedules error:",
            error
        );

        return res.status(500).json({
            success: false,
            message:
                "Unable to retrieve ferry schedules."
        });
    }
};

const createSchedule = async (
    req,
    res
) => {
    try {
        const {
            vesselName,
            route,
            date,
            departureTime,
            arrivalTime,
            passengerCapacity,
            motorcycleCapacity,
            walkInMotorcycleCapacity
        } = req.body || {};

        const canonicalVessel = canonicalVesselName(vesselName);
        if (!canonicalVessel) return res.status(400).json({ success: false, message: "Choose MV Halili, MV FastCraft or MV Felipe." });

        const normalizedDate =
            normalizeDate(date);

        const normalizedDeparture =
            normalizeTime(
                departureTime
            );

        const normalizedArrival =
            arrivalTime
                ? normalizeTime(
                    arrivalTime
                )
                : "";

        if (
            !isAllowedDepartureTime(
                normalizedDeparture
            )
        ) {
            return res.status(400).json({
                success: false,
                message:
                    "Enter a valid departure time."
            });
        }

        if (
            !isAllowedArrivalTime(
                normalizedArrival
            )
        ) {
            return res.status(400).json({
                success: false,
                message:
                    "Enter a valid arrival time."
            });
        }

        if (normalizedArrival) {
            const [
                departureHour,
                departureMinute
            ] =
                normalizedDeparture
                    .split(":")
                    .map(Number);

            const [
                arrivalHour,
                arrivalMinute
            ] =
                normalizedArrival
                    .split(":")
                    .map(Number);

            const departureTotal =
                departureHour * 60 +
                departureMinute;

            const arrivalTotal =
                arrivalHour * 60 +
                arrivalMinute;

            if (
                arrivalTotal <=
                departureTotal
            ) {
                return res.status(400).json({
                    success: false,
                    message:
                        "Arrival time must be later than departure time."
                });
            }
        }

        if (
            !String(
                vesselName || ""
            ).trim()
        ) {
            return res.status(400).json({
                success: false,
                message:
                    "Ferry/vessel name is required."
            });
        }

        if (
            !normalizedDate ||
            !normalizedDeparture
        ) {
            return res.status(400).json({
                success: false,
                message:
                    "Travel date and departure time are required."
            });
        }

        if (
            ![
                "Iloilo → Guimaras",
                "Guimaras → Iloilo"
            ].includes(route)
        ) {
            return res.status(400).json({
                success: false,
                message:
                    "A valid ferry route is required."
            });
        }

        const existing =
            await FerrySchedule.findOne({
                date:
                    normalizedDate,

                vesselName: { $in: vesselNamesFor(canonicalVessel) },

                departureTime:
                    normalizedDeparture
            });

        if (existing) {
            return res.status(409).json({
                success: false,
                message:
                    "A ferry schedule with the same vessel, date, and departure time already exists."
            });
        }

        const schedule = await FerrySchedule.create({
            vesselName: canonicalVessel,
            route,
            date: normalizedDate,
            departureTime: normalizedDeparture,
            time: normalizedDeparture,
            arrivalTime: normalizedArrival,
            passengerCapacity:
                Math.max(1, Number(passengerCapacity) || PASSENGER_CAPACITY),
           motorcycleCapacity: Math.max(
    0,
    Number.isFinite(Number(motorcycleCapacity))
        ? Number(motorcycleCapacity)
        : MOTORCYCLE_CAPACITY
),

walkInMotorcycleCapacity: Math.min(
    Math.max(
        0,
        Number.isFinite(Number(walkInMotorcycleCapacity))
            ? Number(walkInMotorcycleCapacity)
            : (
                Number(motorcycleCapacity) ||
                MOTORCYCLE_CAPACITY
            )
    ),
    Math.max(
        0,
        Number.isFinite(Number(motorcycleCapacity))
            ? Number(motorcycleCapacity)
            : MOTORCYCLE_CAPACITY
    )
),
            // Explicitly mark admin-created schedules as active so they are
            // always returned by the schedule query after a refresh.
            active: true
        });

        return res.status(201).json({
            success: true,

            message:
                "Ferry trip added successfully.",

            schedule
        });

    } catch (error) {
        console.error(
            "Create ferry schedule error:",
            error
        );

        return res.status(500).json({
            success: false,
            message:
                "Unable to create ferry schedule."
        });
    }
};

const createSchedulesBulk = async (req, res) => {
    try {
        const trips = Array.isArray(req.body?.trips) ? req.body.trips : [];
        if (!trips.length || trips.length > 2500) {
            return res.status(400).json({ success: false, message: "Provide between 1 and 2,500 trips to generate." });
        }

        const validRoutes = ["Iloilo → Guimaras", "Guimaras → Iloilo"];
        const docs = [];
        for (const trip of trips) {
            const vesselName = canonicalVesselName(trip?.vesselName);
            const date = normalizeDate(trip?.date);
            const departureTime = normalizeTime(trip?.departureTime);
            const arrivalTime = normalizeTime(trip?.arrivalTime);
            if (!vesselName || !date || !departureTime || !isAllowedDepartureTime(departureTime) || !arrivalTime || !isAllowedArrivalTime(arrivalTime) || !validRoutes.includes(trip?.route)) {
                return res.status(400).json({ success: false, message: "One or more generated trips have invalid vessel, date, route, or time details." });
            }
            const [departureHour, departureMinute] = departureTime.split(":").map(Number);
            const [arrivalHour, arrivalMinute] = arrivalTime.split(":").map(Number);
            if (arrivalHour * 60 + arrivalMinute <= departureHour * 60 + departureMinute) {
                return res.status(400).json({ success: false, message: "Each trip arrival must be later than its departure." });
            }
            const motorcycleCapacity = Math.max(0, Number.isFinite(Number(trip.motorcycleCapacity)) ? Number(trip.motorcycleCapacity) : MOTORCYCLE_CAPACITY);
            docs.push({
                vesselName,
                route: trip.route,
                date,
                departureTime,
                time: departureTime,
                arrivalTime,
                passengerCapacity: Math.max(1, Number(trip.passengerCapacity) || PASSENGER_CAPACITY),
                motorcycleCapacity,
                walkInMotorcycleCapacity: Math.min(Math.max(0, Number.isFinite(Number(trip.walkInMotorcycleCapacity)) ? Number(trip.walkInMotorcycleCapacity) : motorcycleCapacity), motorcycleCapacity),
                active: true
            });
        }

        const dates = [...new Set(docs.map(trip => trip.date))];
        const vesselNames = [...new Set(docs.flatMap(trip => vesselNamesFor(trip.vesselName)))];
        const existing = await FerrySchedule.find({ date: { $in: dates }, vesselName: { $in: vesselNames } }).select("date vesselName departureTime").lean();
        const keyFor = trip => `${trip.date}\u0000${canonicalVesselName(trip.vesselName)}\u0000${trip.departureTime}`;
        const known = new Set(existing.map(keyFor));
        const fresh = docs.filter(trip => {
            const key = keyFor(trip);
            if (known.has(key)) return false;
            known.add(key);
            return true;
        });
        const skipped = docs.length - fresh.length;
        if (!fresh.length) return res.status(200).json({ success: true, created: 0, skipped });

        const created = await FerrySchedule.insertMany(fresh, { ordered: false });
        return res.status(201).json({ success: true, created: created.length, skipped });
    } catch (error) {
        if (error.code === 11000) {
            const inserted = Array.isArray(error.insertedDocs) ? error.insertedDocs.length : Number(error.result?.insertedCount) || 0;
            const duplicates = Array.isArray(error.writeErrors) ? error.writeErrors.filter(item => item.code === 11000).length : 0;
            if (!error.writeErrors?.some(item => item.code !== 11000)) {
                return res.status(200).json({ success: true, created: inserted, skipped: duplicates, message: "Some duplicate departures were skipped." });
            }
        }
        console.error("Bulk ferry schedule generation error:", error);
        return res.status(500).json({ success: false, message: "Unable to generate ferry schedules." });
    }
};

const updateSchedule = async (
    req,
    res
) => {
    try {
        const schedule =
            await FerrySchedule.findById(
                req.params.id
            );

        if (!schedule) {
            return res.status(404).json({
                success: false,
                message:
                    "Ferry schedule not found."
            });
        }

        const originalSchedule = {
            vesselName: schedule.vesselName,
            route: schedule.route,
            date: schedule.date,
            departureTime: schedule.departureTime,
            arrivalTime: schedule.arrivalTime || ""
        };

        const {
            vesselName,
            route,
            date,
            departureTime,
            arrivalTime,
            passengerCapacity,
            motorcycleCapacity,
            walkInMotorcycleCapacity
        } = req.body || {};

        const canonicalVessel = canonicalVesselName(vesselName);
        if (!canonicalVessel) return res.status(400).json({ success: false, message: "Choose MV Halili, MV FastCraft or MV Felipe." });

        const normalizedDate =
            normalizeDate(date);

        const normalizedDeparture =
            normalizeTime(
                departureTime
            );

        const normalizedArrival =
            arrivalTime
                ? normalizeTime(
                    arrivalTime
                )
                : "";

        if (
            !isAllowedDepartureTime(
                normalizedDeparture
            )
        ) {
            return res.status(400).json({
                success: false,
                message:
                    "Enter a valid departure time."
            });
        }

        if (
            !isAllowedArrivalTime(
                normalizedArrival
            )
        ) {
            return res.status(400).json({
                success: false,
                message:
                    "Enter a valid arrival time."
            });
        }

        if (normalizedArrival) {
            const [
                departureHour,
                departureMinute
            ] =
                normalizedDeparture
                    .split(":")
                    .map(Number);

            const [
                arrivalHour,
                arrivalMinute
            ] =
                normalizedArrival
                    .split(":")
                    .map(Number);

            const departureTotal =
                departureHour * 60 +
                departureMinute;

            const arrivalTotal =
                arrivalHour * 60 +
                arrivalMinute;

            if (
                arrivalTotal <=
                departureTotal
            ) {
                return res.status(400).json({
                    success: false,
                    message:
                        "Arrival time must be later than departure time."
                });
            }
        }

        if (
            !String(
                vesselName || ""
            ).trim() ||
            !normalizedDate ||
            !normalizedDeparture
        ) {
            return res.status(400).json({
                success: false,
                message:
                    "Vessel, date, and departure time are required."
            });
        }

        if (
            ![
                "Iloilo → Guimaras",
                "Guimaras → Iloilo"
            ].includes(route)
        ) {
            return res.status(400).json({
                success: false,
                message:
                    "A valid ferry route is required."
            });
        }

        const duplicate =
            await FerrySchedule.findOne({
                _id: {
                    $ne:
                        schedule._id
                },

                date:
                    normalizedDate,

                vesselName: { $in: vesselNamesFor(canonicalVessel) },

                departureTime:
                    normalizedDeparture,

                active: {
                    $ne: false
                }
            });

        if (duplicate) {
            return res.status(409).json({
                success: false,
                message:
                    "Another ferry schedule already uses this vessel, date, and departure time."
            });
        }

        schedule.vesselName =
            canonicalVessel;

        schedule.route =
            route;

        schedule.date =
            normalizedDate;

        schedule.departureTime =
            normalizedDeparture;

        schedule.time =
            normalizedDeparture;

        schedule.arrivalTime =
            normalizedArrival;

        schedule.passengerCapacity =
            Math.max(
                1,
                Number(
                    passengerCapacity
                ) ||
                PASSENGER_CAPACITY
            );
schedule.motorcycleCapacity = Math.max(
    0,
    Number.isFinite(Number(motorcycleCapacity))
        ? Number(motorcycleCapacity)
        : MOTORCYCLE_CAPACITY
);

schedule.walkInMotorcycleCapacity = Math.min(
    schedule.motorcycleCapacity,
    Math.max(
        0,
        Number.isFinite(Number(walkInMotorcycleCapacity))
            ? Number(walkInMotorcycleCapacity)
            : Number(
                schedule.walkInMotorcycleCapacity ??
                schedule.motorcycleCapacity
            )
    )
);

schedule.active = true;

        await schedule.save();

        const scheduleChanged =
            canonicalVesselName(originalSchedule.vesselName) !== canonicalVessel ||
            String(originalSchedule.route) !== String(route) ||
            String(originalSchedule.date) !== String(normalizedDate) ||
            String(originalSchedule.departureTime) !== String(normalizedDeparture) ||
            String(originalSchedule.arrivalTime) !== String(normalizedArrival);
        let notificationsCreated = 0;
        if (scheduleChanged) {
            try {
                const isDelay = String(originalSchedule.departureTime || "") && normalizedDeparture > String(originalSchedule.departureTime);
                const type = isDelay ? "trip_delayed" : "trip_rescheduled";
                const title = isDelay ? "Trip departure delayed" : "Trip schedule updated";
                const message = `${schedule.vesselName} · ${schedule.route} · ${schedule.date}. Departure: ${formatTime(normalizedDeparture)}${normalizedArrival ? `, arrival: ${formatTime(normalizedArrival)}` : ""}.`;
                notificationsCreated = await notifySchedulePassengers(schedule, { type, title, message });
            } catch (notificationError) {
                console.error("Schedule passenger notification error:", notificationError);
            }
        }

        return res.status(200).json({
            success: true,

            message:
                "Ferry schedule updated successfully.",
            notificationsCreated,

            schedule
        });

    } catch (error) {
        console.error(
            "Update ferry schedule error:",
            error
        );

        return res.status(500).json({
            success: false,
            message:
                "Unable to update ferry schedule."
        });
    }
};

const deleteSchedule = async (
    req,
    res
) => {
    try {
        const schedule =
            await FerrySchedule.findOneAndUpdate(
                { _id: req.params.id, active: { $ne: false } },
                { $set: { active: false } },
                { new: true }
            );

        if (!schedule) {
            return res.status(404).json({
                success: false,
                message:
                    "Ferry schedule not found."
            });
        }

        let notificationsCreated = 0;
        try {
            notificationsCreated = await notifySchedulePassengers(schedule, {
                type: "trip_cancelled",
                title: "Trip cancelled",
                message: `${schedule.vesselName} · ${schedule.route} · ${schedule.date}, departing ${formatTime(schedule.departureTime)}, has been cancelled. Please contact the terminal for assistance.`
            });
        } catch (notificationError) {
            console.error("Trip cancellation notification error:", notificationError);
        }

        // Deactivate defaults and admin-created trips alike. Keep the record
        // for existing bookings, but remove it from schedule availability.

        return res.status(200).json({
            success: true,
            message:
                "Ferry schedule deleted successfully.",
            notificationsCreated
        });

    } catch (error) {
        console.error(
            "Delete ferry schedule error:",
            error
        );

        return res.status(500).json({
            success: false,
            message:
                "Unable to remove ferry schedule."
        });
    }
};

module.exports = {
    getSchedulesForDate,
    createSchedule,
    createSchedulesBulk,
    updateSchedule,
    deleteSchedule,
    resetSchedulesForDate,
    calculateScheduleCapacity,
    CAPACITY_BOOKING_FIELDS
};
