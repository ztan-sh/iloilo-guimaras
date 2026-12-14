const VesselPricing = require("../models/VesselPricing");

// Same defaults as the admin fare list (routes/pricingRoutes.js) and online checkout.
const DEFAULT_PRICES = Object.freeze({
    solo: 35, motorcycle: 285, smallBikeStamp: 5, bigBike: 353, bigBikeStamp: 7,
    companion: 70, student: 20, pwd: 20, senior: 20, ppa: 65
});

const VESSEL_ALIASES = {
    "mv halili": "MV Halili", halili: "MV Halili",
    "mv fastcraft": "MV FastCraft", fastcraft: "MV FastCraft",
    "mv felipe": "MV Felipe", felipe: "MV Felipe", "felipe iii": "MV Felipe", "mv felipe iii": "MV Felipe"
};
const normalizeVesselName = value => {
    const name = String(value || "").trim().replace(/\s+/g, " ");
    return VESSEL_ALIASES[name.toLowerCase()] || name;
};
const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Admin-managed prices for a vessel, falling back to the default fare list.
const getVesselPrices = async vesselName => {
    const name = normalizeVesselName(vesselName);
    const saved = name
        ? await VesselPricing.findOne({ vesselName: { $regex: `^${escapeRegex(name)}$`, $options: "i" } }).lean()
        : null;
    return Object.fromEntries(Object.keys(DEFAULT_PRICES).map(key => [key, Number(saved?.[key] ?? DEFAULT_PRICES[key])]));
};

const round = value => Math.round(value * 100) / 100;

// Terminal (walk-in) fare, using the same rule as the app: the motorcycle fare
// covers the driver, so only riders behind the driver pay a passenger fare.
// Walk-in sales record small motorcycles (250cc and below).
const walkInFare = (passengers, motorcycle, prices = DEFAULT_PRICES) => {
    const billable = motorcycle ? Math.max(0, passengers - 1) : passengers;
    const passengerFare = round(billable * Number(prices.solo));
    const motorcycleFare = motorcycle ? round(Number(prices.motorcycle)) : 0;
    const stampFee = motorcycle ? round(Number(prices.smallBikeStamp)) : 0;
    // PPA fee applies to motorcycle tickets only.
    const ppaFee = motorcycle ? round(Number(prices.ppa)) : 0;
    return { passengerFare, motorcycleFare, stampFee, ppaFee, requiredAmount: round(passengerFare + motorcycleFare + stampFee + ppaFee) };
};

// Fares the staff screen needs to show the same total the server checks.
const terminalFares = prices => ({
    passenger: Number(prices.solo), motorcycle: Number(prices.motorcycle),
    stamp: Number(prices.smallBikeStamp), ppa: Number(prices.ppa)
});

module.exports = { DEFAULT_PRICES, normalizeVesselName, getVesselPrices, walkInFare, terminalFares };
