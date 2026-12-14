// =========================================================
// SIGNED BOARDING PASS QR CODES (HMAC-SHA256)
// =========================================================
//
// A boarding pass QR code no longer carries the raw booking reference.
// It carries a signed payload:
//
//   payload = "GGO1" | ticketUUID | tripID | departureTimestamp | passengerHash
//   QR data = payload | HMAC-SHA256(payload, secretKey)
//
// - ticketUUID:          random UUID stored on the booking (not the reference).
// - tripID:              short fingerprint of the exact crossing
//                        (date, departure time, route and vessel).
// - departureTimestamp:  departure time in Unix seconds (Asia/Manila).
// - passengerHash:       SHA-256 fingerprint of the passenger's name and account.
// - signature:           HMAC-SHA256 of the payload with QR_SIGNING_SECRET,
//                        which only the server knows.
//
// Anyone can read a QR code, but nobody can change a field or create a new
// pass without the secret key: the signature would no longer match.
// The server also compares every field with the booking as it is now, so a
// screenshot of an old pass (for example after a reschedule) is rejected.
//
// =========================================================

const crypto = require("crypto");
const { normalizeDate, normalizeTime } = require("./staffTrip");

const VERSION = "GGO1";
const SEPARATOR = "|";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let warnedAboutFallback = false;

// The signing key comes from QR_SIGNING_SECRET. Older deployments that have not
// set it yet use a key derived from JWT_SECRET, so passes keep working; a
// separate secret is still recommended so the two keys can be rotated apart.
const signingKey = () => {
    const secret = String(process.env.QR_SIGNING_SECRET || "").trim();
    if (secret) return secret;
    const jwtSecret = String(process.env.JWT_SECRET || "").trim();
    if (!jwtSecret) throw new Error("QR_SIGNING_SECRET is not configured.");
    if (!warnedAboutFallback) {
        warnedAboutFallback = true;
        console.warn("QR_SIGNING_SECRET is not set; boarding passes are signed with a key derived from JWT_SECRET.");
    }
    return crypto.createHmac("sha256", jwtSecret).update("guimarasgo-boarding-pass-qr").digest("hex");
};

const sha256 = value => crypto.createHash("sha256").update(String(value)).digest("hex");
const clean = value => String(value || "").trim().toLowerCase().replace(/\s+/g, " ");

const tripIdFor = booking => sha256([
    normalizeDate(booking.date),
    normalizeTime(booking.time || booking.departureTime),
    clean(booking.origin),
    clean(booking.destination),
    clean(booking.vesselName || booking.ferryName || booking.ferryId)
].join(SEPARATOR)).slice(0, 16);

// Departure in Unix seconds, using Philippine time (UTC+8, no daylight saving).
const departureTimestampFor = booking => {
    const date = normalizeDate(booking.date);
    const time = normalizeTime(booking.time || booking.departureTime) || "00:00";
    const value = Date.parse(`${date}T${time}:00+08:00`);
    return Number.isFinite(value) ? Math.floor(value / 1000) : 0;
};

const passengerHashFor = booking => sha256([clean(booking.passengerName), String(booking.userId || "")].join(SEPARATOR)).slice(0, 16);

const sign = payload => crypto.createHmac("sha256", signingKey()).update(payload).digest("base64url");

const payloadFor = booking => [
    VERSION,
    String(booking.ticketUuid || "").toLowerCase(),
    tripIdFor(booking),
    String(departureTimestampFor(booking)),
    passengerHashFor(booking)
].join(SEPARATOR);

const createBoardingPassQr = booking => {
    if (!booking || !UUID_PATTERN.test(String(booking.ticketUuid || ""))) return "";
    const payload = payloadFor(booking);
    return `${payload}${SEPARATOR}${sign(payload)}`;
};

const isSignedBoardingPass = text => String(text || "").trim().startsWith(`${VERSION}${SEPARATOR}`);

// Checks the format and the signature. Returns the decoded fields, or
// { valid: false, reason } when the QR was changed or was not made by us.
const readBoardingPassQr = text => {
    const parts = String(text || "").trim().split(SEPARATOR);
    if (parts.length !== 6 || parts[0] !== VERSION) return { valid: false, reason: "format" };
    const [, ticketUuid, tripId, departure, passengerHash, signature] = parts;
    if (!UUID_PATTERN.test(ticketUuid) || !/^[0-9a-f]{16}$/.test(tripId) || !/^\d{1,12}$/.test(departure) || !/^[0-9a-f]{16}$/.test(passengerHash)) {
        return { valid: false, reason: "format" };
    }
    const expected = Buffer.from(sign(parts.slice(0, 5).join(SEPARATOR)));
    const received = Buffer.from(signature);
    // Constant-time comparison, so the signature cannot be guessed byte by byte.
    if (expected.length !== received.length || !crypto.timingSafeEqual(expected, received)) return { valid: false, reason: "signature" };
    return { valid: true, ticketUuid: ticketUuid.toLowerCase(), tripId, departureTimestamp: Number(departure), passengerHash };
};

// The signed fields must still describe the booking as it is now.
const matchesBooking = (decoded, booking) => Boolean(decoded?.valid && booking
    && String(booking.ticketUuid || "").toLowerCase() === decoded.ticketUuid
    && tripIdFor(booking) === decoded.tripId
    && departureTimestampFor(booking) === decoded.departureTimestamp
    && passengerHashFor(booking) === decoded.passengerHash);

const canIssueBoardingPass = booking => Boolean(booking
    && booking.paymentStatus === "VERIFIED"
    && booking.status === "CONFIRMED"
    && booking.boardingStatus !== "REJECTED");

const newTicketUuid = () => crypto.randomUUID();

// Older bookings were saved before ticket UUIDs existed. Give each one a UUID
// once (the update only applies while the field is still empty), then return
// the stored value.
const ensureTicketUuid = async (Booking, booking) => {
    if (!booking || booking.ticketUuid) return booking;
    await Booking.updateOne({ _id: booking._id, $or: [{ ticketUuid: { $exists: false } }, { ticketUuid: null }, { ticketUuid: "" }] }, { $set: { ticketUuid: newTicketUuid() } });
    const saved = await Booking.findById(booking._id).select("ticketUuid").lean();
    booking.ticketUuid = saved?.ticketUuid || "";
    return booking;
};

// Adds `boardingPassQr` to a confirmed booking that belongs to the caller.
const withBoardingPass = async (Booking, booking) => {
    if (!booking) return booking;
    const plain = typeof booking.toObject === "function" ? booking.toObject() : { ...booking };
    if (!canIssueBoardingPass(plain)) return plain;
    try {
        await ensureTicketUuid(Booking, plain);
        return { ...plain, boardingPassQr: createBoardingPassQr(plain) };
    } catch (error) {
        // A missing key must never block a sale or the ticket list; the pass
        // appears once the server is configured.
        console.error("Boarding pass QR could not be signed:", error.message);
        return plain;
    }
};

module.exports = {
    VERSION,
    tripIdFor,
    departureTimestampFor,
    passengerHashFor,
    createBoardingPassQr,
    isSignedBoardingPass,
    readBoardingPassQr,
    matchesBooking,
    canIssueBoardingPass,
    newTicketUuid,
    ensureTicketUuid,
    withBoardingPass
};
