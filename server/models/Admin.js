const mongoose = require("mongoose");

const adminSchema = new mongoose.Schema(
    {
        fullName: {
            type: String,
            required: true,
            trim: true
        },

        email: {
            type: String,
            required: true,
            unique: true,
            lowercase: true,
            trim: true
        },

        // Incremented to sign out every existing session for this account
        // (password change/reset, or a password set by an administrator).
        tokenVersion: { type: Number, default: 0 },

        password: {
            type: String,
            required: true,
            minlength: 6,
            select: false
        },

        role: {
            type: String,
            default: "ADMIN"
        },

        // One-time "forgot password" link. Only a SHA-256 hash is stored.
        passwordResetTokenHash: {
            type: String,
            select: false
        },

        passwordResetExpiresAt: {
            type: Date,
            select: false
        }
    },
    {
        timestamps: true
    }
);

module.exports =
    mongoose.model("Admin", adminSchema);