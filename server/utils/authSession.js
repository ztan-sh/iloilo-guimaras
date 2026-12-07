const cookieNames = {
    user: "ggo_user_session",
    admin: "ggo_admin_session",
    staff: "ggo_staff_session"
};

const isNativeClient = req => String(req.get?.("x-client-platform") || "").toLowerCase() === "native";

const cookieOptions = () => ({
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: process.env.NODE_ENV === "production" ? "none" : "lax",
    path: "/",
    maxAge: 24 * 60 * 60 * 1000
});

const issueSession = (req, res, token, role) => {
    if (isNativeClient(req)) return { token };
    res.cookie(cookieNames[role], token, cookieOptions());
    return {};
};

const clearSession = (res, role) => {
    const { maxAge, ...options } = cookieOptions();
    res.clearCookie(cookieNames[role], options);
};

const readCookie = (req, name) => {
    const raw = req.headers.cookie || "";
    for (const item of raw.split(";")) {
        const separator = item.indexOf("=");
        if (separator < 0 || item.slice(0, separator).trim() !== name) continue;
        try { return decodeURIComponent(item.slice(separator + 1).trim()); } catch { return ""; }
    }
    return "";
};

const assertCookieMutationOrigin = req => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return true;
    const origin = req.get?.("origin") || "";
    const allowed = new Set([
        "https://iloilo-guimaras.vercel.app",
        "http://localhost:5173",
        "http://localhost:5174",
        "http://localhost",
        "https://localhost",
        ...(process.env.WEB_ORIGINS || "").split(",").map(value => value.trim()).filter(Boolean)
    ]);
    return Boolean(origin && allowed.has(origin));
};

// Passenger tokens issued before roles were added carry no role claim.
const PASSENGER_ROLE = "PASSENGER";
const isPassengerClaims = decoded => Boolean(decoded && decoded.userId && (!decoded.role || decoded.role === PASSENGER_ROLE));

// Tokens issued before session versions were added carry no "tv" claim and
// count as version 0, so existing sign-ins keep working until the account's
// version is increased (for example by a password change).
//
// When a passenger changes their password, the device that made the change is
// remembered by a hash of its token, so that device stays signed in (older app
// versions keep using the token they already have) while every other device
// is signed out.
const hashSessionToken = token => require("crypto").createHash("sha256").update(String(token || "")).digest("hex");
const isCurrentSession = (account, decoded, rawToken) => {
    const tokenVersion = Number(decoded?.tv || 0);
    if (Number(account?.tokenVersion || 0) === tokenVersion) return true;
    return Boolean(
        rawToken &&
        account?.trustedSessionHash &&
        account.trustedSessionHash === hashSessionToken(rawToken) &&
        Number(account.trustedSessionTv || 0) === tokenVersion
    );
};

module.exports = { PASSENGER_ROLE, isPassengerClaims, isCurrentSession, hashSessionToken, cookieNames, isNativeClient, issueSession, clearSession, readCookie, assertCookieMutationOrigin };
