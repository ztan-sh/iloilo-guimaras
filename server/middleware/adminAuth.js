const jwt = require("jsonwebtoken");
const { attachMutationAudit } = require("../utils/activityAudit");
const Admin = require("../models/Admin");
const { readCookie, assertCookieMutationOrigin, isCurrentSession } = require("../utils/authSession");

const adminAuth = async (req, res, next) => {

    try {

        const authHeader = req.headers.authorization || "";
        const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
        const cookieToken = readCookie(req, "ggo_admin_session");
        if (!bearerToken && !cookieToken) {
            return res.status(401).json({
                success: false,
                message: "Authentication required."
            });
        }

        let sessionFromCookie = !bearerToken && Boolean(cookieToken);
        let decoded;
        try {
            decoded = jwt.verify(bearerToken || cookieToken, process.env.JWT_SECRET, { algorithms: ["HS256"] });
        } catch (error) {
            if (!cookieToken || !bearerToken) throw error;
            decoded = jwt.verify(cookieToken, process.env.JWT_SECRET, { algorithms: ["HS256"] });
            sessionFromCookie = true;
        }

        if (sessionFromCookie && !assertCookieMutationOrigin(req)) {
            return res.status(403).json({ success: false, message: "Request origin could not be verified." });
        }

        if (decoded.role !== "ADMIN") {
            return res.status(403).json({
                success: false,
                message: "Admin access required."
            });
        }

        // A removed administrator, or one whose sessions were revoked,
        // must not keep using an unexpired token.
        const account = decoded.id
            ? await Admin.findById(decoded.id).select("tokenVersion").lean()
            : null;
        if (!account || !isCurrentSession(account, decoded)) {
            return res.status(401).json({
                success: false,
                message: "Your administrator session has ended. Please sign in again."
            });
        }

        req.admin = decoded;
        attachMutationAudit(req, res, "admin", decoded);

        next();

    } catch (error) {

        console.error(
            "Admin authentication error:",
            error
        );

        return res.status(401).json({
            success: false,
            message:
                "Invalid or expired admin session."
        });
    }
};

module.exports = adminAuth;
