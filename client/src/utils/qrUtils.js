// =========================================================
// QR CODE UTILITIES
// =========================================================
//
// Boarding pass QR codes are created and signed on the server
// (server/utils/boardingPass.js). The QR does NOT contain the
// raw booking reference. It contains:
//
//   payload = "GGO1" | ticketUUID | tripID | departureTimestamp | passengerHash
//   QR data = payload | HMAC-SHA256(payload, secretKey)
//
// The secret key exists only on the server, so the apps never
// sign or trust a QR on their own: the passenger app shows the
// `boardingPassQr` value it receives with each confirmed booking,
// and the staff scanner sends scanned codes to
// POST /api/staff/bookings/verify-qr, where the signature is checked.
//

export const SIGNED_PASS_VERSION = "GGO1";

// Reads the public fields of a signed boarding pass. This does not prove the
// pass is genuine; only the server's signature check does that.
export const parseSignedBoardingPass = (qrText) => {
    const parts = String(qrText || "").trim().split("|");
    if (parts.length !== 6 || parts[0] !== SIGNED_PASS_VERSION) return null;
    const [, ticketUuid, tripId, departure, passengerHash, signature] = parts;
    if (!ticketUuid || !tripId || !/^\d+$/.test(departure) || !passengerHash || !signature) return null;
    return { ticketUuid, tripId, departureTimestamp: Number(departure), passengerHash, signature };
};

export const isSignedBoardingPass = (qrText) => parseSignedBoardingPass(qrText) !== null;
