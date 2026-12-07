const jwt = require("jsonwebtoken");
const User = require("../models/User");
const { readCookie, assertCookieMutationOrigin, isPassengerClaims, isCurrentSession } = require("../utils/authSession");

const protect = async (req, res, next) => {

    try {

        const authHeader = req.headers.authorization || "";
        const bearerToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
        const cookieToken = readCookie(req, "ggo_user_session");
        const token = bearerToken || cookieToken;
        if (!token) {
            return res.status(401).json({
                message:
                    "Authentication required."
            });
        }

        let sessionFromCookie = !bearerToken && Boolean(cookieToken);
        let decoded;
        let verifiedToken = token;
        try {
            decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
        } catch (error) {
            if (!cookieToken || !bearerToken) throw error;
            decoded = jwt.verify(cookieToken, process.env.JWT_SECRET, { algorithms: ["HS256"] });
            verifiedToken = cookieToken;
            sessionFromCookie = true;
        }

        if (sessionFromCookie && !assertCookieMutationOrigin(req)) {
            return res.status(403).json({ message: "Request origin could not be verified." });
        }

        // Only passenger tokens may use passenger routes. Staff and admin
        // tokens are signed with the same secret but carry their own role.
        if (!isPassengerClaims(decoded)) {
            return res.status(401).json({
                message:
                    "Invalid or expired authentication token."
            });
        }

        const account = await User.findById(decoded.userId).select("tokenVersion trustedSessionHash trustedSessionTv").lean();
        if (!account || !isCurrentSession(account, decoded, verifiedToken)) {
            return res.status(401).json({
                message:
                    "Your session has ended. Please sign in again."
            });
        }

        req.user = decoded;
        req.authToken = verifiedToken;

        next();

    } catch (error) {

        console.error(
            "Authentication Error:",
            error
        );

        return res.status(401).json({
            message:
                "Invalid or expired authentication token."
        });
    }
};

module.exports = protect;
