const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const createRateLimiter = require("../middleware/rateLimitMiddleware");
const { issueSession, clearSession, readCookie, assertCookieMutationOrigin } = require("../utils/authSession");

const Admin = require("../models/Admin");
const Staff = require("../models/Staff");
const adminAuth = require("../middleware/adminAuth");
const { recordActivity } = require("../utils/activityAudit");
const { getAllRequests, getRequestPhoto, decideRequest } = require("../controllers/discountController");
const { getAdminActivity } = require("../controllers/activityAuditController");
const { isEmailConfigured, sendAdminPasswordResetEmail, sendAdminPasswordChangedEmail } = require("../services/emailService");
const Notification = require("../models/Notification");
const User = require("../models/User");
const {
    createStaff,
    getAllStaff,
    getStaffById,
    updateStaff,
    deactivateStaff,
    activateStaff,
    deleteStaff
} = require("../controllers/adminController");

const router = express.Router();
const validateObjectIdParam = require("../middleware/validateObjectId");
router.param("id", validateObjectIdParam);
const adminRegisterLimiter = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 5, message: "Too many admin registration attempts. Please try again later." });
const adminLoginLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 8, message: "Too many admin sign-in attempts. Please try again later." });
const adminResetRequestLimiter = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 5, message: "Too many password reset requests. Please try again later." });
const adminResetConfirmLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 10, message: "Too many password reset attempts. Please try again later." });
const provisionAdminLimiter = createRateLimiter({ windowMs: 60 * 60 * 1000, max: 10, message: "Too many administrator accounts created. Try again later." });
router.post("/logout", (req, res) => {
    if (readCookie(req, "ggo_admin_session") && !assertCookieMutationOrigin(req)) return res.status(403).json({ message: "Request origin could not be verified." });
    clearSession(res, "admin");
    return res.status(200).json({ success: true });
});
const safeSecretMatches = (provided, configured) => {
    if (typeof configured !== "string" || !configured || typeof provided !== "string") return false;
    const providedBytes = Buffer.from(provided);
    const configuredBytes = Buffer.from(configured);
    return providedBytes.length === configuredBytes.length && crypto.timingSafeEqual(providedBytes, configuredBytes);
};

router.get("/accounts", adminAuth, async (req, res) => {
    try {
        const [admins, staff] = await Promise.all([
            Admin.find().select("fullName email role createdAt").sort({ createdAt: -1 }).lean(),
            Staff.find().select("name email role isActive createdAt").sort({ createdAt: -1 }).lean()
        ]);
        const accounts = [
            ...admins.map(account => ({ ...account, name: account.fullName, role: "ADMIN", isActive: true })),
            ...staff.map(account => ({ ...account, role: "STAFF" }))
        ].sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
        return res.status(200).json({ success: true, accounts });
    } catch (error) {
        console.error("Get administrator accounts error:", error);
        return res.status(500).json({ success: false, message: "Unable to retrieve accounts." });
    }
});

router.post("/admins", adminAuth, provisionAdminLimiter, async (req, res) => {
    try {
        const fullName = typeof req.body?.fullName === "string" ? req.body.fullName.trim() : "";
        const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
        const password = req.body?.password;
        const confirmPassword = req.body?.confirmPassword;
        if (!fullName || fullName.length > 100 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || typeof password !== "string" || typeof confirmPassword !== "string") {
            return res.status(400).json({ success: false, message: "Enter a valid name, email, and password." });
        }
        if (password !== confirmPassword) return res.status(400).json({ success: false, message: "Passwords do not match." });
        if (password.length < 12 || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
            return res.status(400).json({ success: false, message: "Admin passwords need at least 12 characters with uppercase, lowercase, number, and symbol." });
        }
        const [existingAdmin, existingStaff] = await Promise.all([
            Admin.findOne({ email }).select("_id").lean(),
            Staff.findOne({ email }).select("_id").lean()
        ]);
        if (existingAdmin || existingStaff) return res.status(409).json({ success: false, message: "An account with this email already exists." });
        const admin = await Admin.create({ fullName, email, password: await bcrypt.hash(password, 12), role: "ADMIN" });
        await recordActivity({ req, actorRole: "admin", actorName: req.admin.fullName || "Administrator", actorEmail: req.admin.email, action: "Administrator account created", summary: `Created administrator account for ${email}`, entityType: "admin account", entityId: admin._id, subject: email });
        return res.status(201).json({ success: true, message: "Administrator account created successfully.", account: { id: admin._id, name: admin.fullName, email: admin.email, role: admin.role, isActive: true, createdAt: admin.createdAt } });
    } catch (error) {
        console.error("Create administrator account error:", error);
        return res.status(500).json({ success: false, message: "Unable to create administrator account." });
    }
});

router.get("/discount-requests", adminAuth, getAllRequests);
router.get("/discount-requests/:id/photo", adminAuth, getRequestPhoto);
router.put("/discount-requests/:id", adminAuth, decideRequest);
router.post("/notifications/announcements", adminAuth, async (req, res) => {
    const title = String(req.body?.title || "").trim();
    const message = String(req.body?.message || "").trim();
    if (!title || title.length > 160 || !message || message.length > 1200) {
        return res.status(400).json({ success: false, message: "Enter a title (up to 160 characters) and message (up to 1,200 characters)." });
    }
    try {
        const users = await User.find({}).select("_id").lean();
        if (users.length) await Notification.insertMany(users.map(user => ({ userId: user._id, type: "announcement", title, message })));
        return res.status(201).json({ success: true, delivered: users.length, message: `Announcement sent to ${users.length} passenger account${users.length === 1 ? "" : "s"}.` });
    } catch (error) {
        console.error("Create passenger announcement error:", error);
        return res.status(500).json({ success: false, message: "Unable to send this announcement." });
    }
});


// =========================================================
// ADMIN REGISTRATION
// =========================================================

router.post("/register", adminRegisterLimiter, async (req, res) => {

    try {

        const {
            fullName,
            email,
            password,
            confirmPassword,
            registrationCode
        } = req.body;


        // =====================================================
        // REQUIRED FIELDS
        // =====================================================

        if (
            !fullName ||
            !email ||
            !password ||
            !confirmPassword ||
            !registrationCode
        ) {

            return res.status(400).json({
                success: false,
                message:
                    "Please complete all required fields."
            });
        }


        // =====================================================
        // CHECK PASSWORD
        // =====================================================

        if (password !== confirmPassword) {

            return res.status(400).json({
                success: false,
                message:
                    "Passwords do not match."
            });
        }


        // =====================================================
        // PASSWORD LENGTH
        // =====================================================

        if (password.length < 12 || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password) || !/[^A-Za-z0-9]/.test(password)) {

            return res.status(400).json({
                success: false,
                message:
                    "Password must have at least 12 characters and include uppercase, lowercase, number, and symbol characters."
            });
        }


        // =====================================================
        // ADMIN REGISTRATION CODE
        // =====================================================

        if (!safeSecretMatches(registrationCode, process.env.ADMIN_REGISTRATION_CODE)) {

            return res.status(403).json({
                success: false,
                message:
                    "Invalid admin registration code."
            });
        }


        // =====================================================
        // CHECK EXISTING ADMIN
        // =====================================================

        const normalizedEmail =
            email.trim().toLowerCase();

        const existingAdmin =
            await Admin.findOne({
                email: normalizedEmail
            });

        if (existingAdmin) {

            return res.status(409).json({
                success: false,
                message:
                    "An administrator with this email already exists."
            });
        }


        // =====================================================
        // HASH PASSWORD
        // =====================================================

        const hashedPassword =
            await bcrypt.hash(password, 12);


        // =====================================================
        // CREATE ADMIN
        // =====================================================

        const admin =
            await Admin.create({

                fullName:
                    fullName.trim(),

                email:
                    normalizedEmail,

                password:
                    hashedPassword,

                role:
                    "ADMIN"
            });


        // =====================================================
        // RESPONSE
        // =====================================================

        return res.status(201).json({

            success: true,

            message:
                "Administrator account created successfully.",

            admin: {

                id:
                    admin._id,

                fullName:
                    admin.fullName,

                email:
                    admin.email,

                role:
                    admin.role
            }
        });

    } catch (error) {

        console.error(
            "Admin registration error:",
            error
        );

        return res.status(500).json({
            success: false,
            message:
                "Unable to create administrator account."
        });
    }
});


// =========================================================
// ADMIN LOGIN
// =========================================================

// =========================================================
// ADMIN FORGOT PASSWORD
// =========================================================
//
// 1. POST /password-reset/request { email }
//    Emails a one-time link (valid 30 minutes) through the configured
//    sender: the connected Gmail OAuth2 mailbox, or Resend as a fallback.
//    The response is the same whether or not the email belongs to an admin.
// 2. POST /password-reset/confirm { token, newPassword, confirmPassword }
//    Sets the new password, invalidates the link and signs the
//    administrator out on every device.

const ADMIN_RESET_TTL_MS = 30 * 60 * 1000;
const RESET_TOKEN_PATTERN = /^[a-f0-9]{64}$/i;
const hashResetToken = token => crypto.createHash("sha256").update(token).digest("hex");
const isStrongAdminPassword = password => typeof password === "string" && password.length >= 12 && password.length <= 128 &&
    /[a-z]/.test(password) && /[A-Z]/.test(password) && /\d/.test(password) && /[^A-Za-z0-9]/.test(password);
const adminClientUrl = () => (
    process.env.CLIENT_URL ||
    (process.env.NODE_ENV === "production" ? "https://iloilo-guimaras.vercel.app" : "http://localhost:5173")
).replace(/\/+$/, "");
const genericResetMessage = "If that email belongs to an administrator account, a reset link will arrive shortly. The link expires in 30 minutes.";

router.post("/password-reset/request", adminResetRequestLimiter, async (req, res) => {
    try {
        const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
            return res.status(400).json({ success: false, message: "Enter a valid email address." });
        }

        const clientUrl = adminClientUrl();
        const devLinkEnabled = process.env.ENABLE_DEV_PASSWORD_RESET_LINK === "true" &&
            process.env.NODE_ENV !== "production" &&
            /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(clientUrl);
        const emailConfigured = await isEmailConfigured();
        if (!emailConfigured && !devLinkEnabled) {
            return res.status(503).json({
                success: false,
                message: "Password reset email is not set up yet. Ask another administrator for help."
            });
        }

        const admin = await Admin.findOne({ email });
        if (admin) {
            const resetToken = crypto.randomBytes(32).toString("hex");
            await Admin.updateOne(
                { _id: admin._id },
                { $set: { passwordResetTokenHash: hashResetToken(resetToken), passwordResetExpiresAt: new Date(Date.now() + ADMIN_RESET_TTL_MS) } }
            );
            const resetUrl = `${clientUrl}/admin/reset-password?token=${encodeURIComponent(resetToken)}`;
            await recordActivity({ req, actorRole: "admin", actorId: admin._id, actorName: admin.fullName, actorEmail: admin.email,
                action: "Admin password reset requested", summary: `Password reset link requested for ${admin.email}`, entityType: "admin account", entityId: admin._id, subject: admin.email });

            if (devLinkEnabled && !emailConfigured) {
                return res.status(200).json({ success: true, message: "A local password reset link is ready.", devResetUrl: resetUrl });
            }
            // Send in the background so the response time does not reveal
            // whether the email belongs to an administrator.
            sendAdminPasswordResetEmail({ to: admin.email, adminName: admin.fullName, resetUrl })
                .then(result => { if (!result?.sent) console.error("Admin password reset email was not sent:", result?.reason); })
                .catch(error => console.error("Admin password reset email error:", error.message));
        }

        return res.status(200).json({ success: true, message: genericResetMessage });
    } catch (error) {
        console.error("Admin password reset request error:", error);
        return res.status(500).json({ success: false, message: "Unable to process the reset request right now. Please try again." });
    }
});

router.post("/password-reset/confirm", adminResetConfirmLimiter, async (req, res) => {
    try {
        const { token, newPassword, confirmPassword } = req.body || {};
        const invalidLink = "This reset link is invalid or has expired. Request a new one.";
        if (typeof token !== "string" || !RESET_TOKEN_PATTERN.test(token)) {
            return res.status(400).json({ success: false, message: invalidLink });
        }
        if (!isStrongAdminPassword(newPassword)) {
            return res.status(400).json({ success: false, message: "Password must have at least 12 characters and include uppercase, lowercase, number, and symbol characters." });
        }
        if (newPassword !== confirmPassword) {
            return res.status(400).json({ success: false, message: "Passwords do not match." });
        }

        const tokenHash = hashResetToken(token);
        const admin = await Admin.findOne({ passwordResetTokenHash: tokenHash, passwordResetExpiresAt: { $gt: new Date() } }).select("+password");
        if (!admin) return res.status(400).json({ success: false, message: invalidLink });
        if (await bcrypt.compare(newPassword, admin.password)) {
            return res.status(400).json({ success: false, message: "Choose a password different from your current password." });
        }

        // Re-check the link in the same write so it can only be used once.
        const updated = await Admin.findOneAndUpdate(
            { _id: admin._id, passwordResetTokenHash: tokenHash, passwordResetExpiresAt: { $gt: new Date() } },
            {
                $set: { password: await bcrypt.hash(newPassword, 12) },
                $unset: { passwordResetTokenHash: 1, passwordResetExpiresAt: 1 },
                // Sign out every existing admin session.
                $inc: { tokenVersion: 1 }
            },
            { new: true }
        );
        if (!updated) return res.status(400).json({ success: false, message: invalidLink });

        await recordActivity({ req, actorRole: "admin", actorId: updated._id, actorName: updated.fullName, actorEmail: updated.email,
            action: "Admin password reset", summary: `${updated.fullName} reset their password with an email link`, entityType: "admin account", entityId: updated._id, subject: updated.email });
        sendAdminPasswordChangedEmail({ to: updated.email, adminName: updated.fullName })
            .catch(error => console.error("Admin password changed email error:", error.message));

        return res.status(200).json({ success: true, message: "Your password has been changed. Sign in with your new password." });
    } catch (error) {
        console.error("Admin password reset confirm error:", error);
        return res.status(500).json({ success: false, message: "Unable to reset the password right now. Please try again." });
    }
});

router.post("/login", adminLoginLimiter, async (req, res) => {

    try {

        const {
            email,
            password
        } = req.body;


        if (!email || !password) {

            return res.status(400).json({
                success: false,
                message:
                    "Email and password are required."
            });
        }


        const normalizedEmail =
            email.trim().toLowerCase();


        // =====================================================
        // FIND ADMIN
        // =====================================================

        const admin =
            await Admin.findOne({
                email: normalizedEmail
            }).select("+password");


        if (!admin) {

            await recordActivity({ req, actorRole: "admin", actorName: "Unverified administrator login", actorEmail: normalizedEmail,
                action: "Failed admin sign-in", summary: `Failed administrator sign-in attempt for ${normalizedEmail}`, entityType: "admin account", subject: normalizedEmail });

            return res.status(401).json({
                success: false,
                message:
                    "Invalid administrator email or password."
            });
        }


        // =====================================================
        // CHECK PASSWORD
        // =====================================================

        const passwordMatch =
            await bcrypt.compare(
                password,
                admin.password
            );


        if (!passwordMatch) {

            await recordActivity({ req, actorRole: "admin", actorId: admin._id, actorName: admin.fullName, actorEmail: admin.email,
                action: "Failed admin sign-in", summary: `Failed administrator sign-in for ${admin.email}`, entityType: "admin account", entityId: admin._id, subject: admin.email });

            return res.status(401).json({
                success: false,
                message:
                    "Invalid administrator email or password."
            });
        }


        // =====================================================
        // CREATE JWT
        // =====================================================

        const token =
            jwt.sign(
                {
                    id:
                        admin._id.toString(),

                    email:
                        admin.email,

                    fullName:
                        admin.fullName,

                    role:
                        "ADMIN",

                    tv:
                        admin.tokenVersion || 0
                },

                process.env.JWT_SECRET,

                {
                    expiresIn:
                        "8h"
                }
            );

        await recordActivity({ req, actorRole: "admin", actorId: admin._id, actorName: admin.fullName, actorEmail: admin.email,
            action: "Admin signed in", summary: `${admin.fullName} signed in`, entityType: "admin account", entityId: admin._id, subject: admin.email });


        // =====================================================
        // RESPONSE
        // =====================================================

        return res.status(200).json({

            success: true,

            message:
                "Administrator login successful.",

            ...issueSession(req, res, token, "admin"),

            admin: {

                id:
                    admin._id,

                fullName:
                    admin.fullName,

                email:
                    admin.email,

                role:
                    admin.role
            }
        });

    } catch (error) {

        console.error(
            "Admin login error:",
            error
        );

        return res.status(500).json({
            success: false,
            message:
                "Unable to login administrator."
        });
    }
});


// =========================================================
// PROTECTED ADMIN PROFILE
// =========================================================

router.get(
    "/me",
    adminAuth,
    async (req, res) => {

        try {

            const admin =
                await Admin.findById(
                    req.admin.id
                ).select("-password");


            if (!admin) {

                return res.status(404).json({
                    success: false,
                    message:
                        "Administrator account not found."
                });
            }


            return res.status(200).json({

                success: true,

                admin
            });

        } catch (error) {

            console.error(
                "Admin profile error:",
                error
            );

            return res.status(500).json({
                success: false,
                message:
                    "Unable to retrieve administrator."
            });
        }
    }
);

router.get("/audit-logs", adminAuth, getAdminActivity);
// =========================================================
// STAFF MANAGEMENT
// =========================================================
// Only authenticated administrators can manage staff.
// =========================================================


// =========================================================
// CREATE STAFF ACCOUNT
// =========================================================

router.post(
    "/staff",
    adminAuth,
    createStaff
);


// =========================================================
// GET ALL STAFF
// =========================================================

router.get(
    "/staff",
    adminAuth,
    getAllStaff
);


// =========================================================
// GET STAFF BY ID
// =========================================================

router.get(
    "/staff/:id",
    adminAuth,
    getStaffById
);


// =========================================================
// UPDATE STAFF
// =========================================================

router.put(
    "/staff/:id",
    adminAuth,
    updateStaff
);


// =========================================================
// DEACTIVATE STAFF
// =========================================================

router.put(
    "/staff/:id/deactivate",
    adminAuth,
    deactivateStaff
);


// =========================================================
// ACTIVATE STAFF
// =========================================================

router.put(
    "/staff/:id/activate",
    adminAuth,
    activateStaff
);


// =========================================================
// DELETE STAFF
// =========================================================

router.delete(
    "/staff/:id",
    adminAuth,
    deleteStaff
);

module.exports = router;
