const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");

const staffSchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: true,
            trim: true,
        },

        email: {
            type: String,
            required: true,
            unique: true,
            lowercase: true,
            trim: true,
        },

        // Incremented to sign out every existing session for this account
        // (password change/reset, or a password set by an administrator).
        tokenVersion: { type: Number, default: 0 },

        password: {
            type: String,
            required: true,
            minlength: 6,
        },

        role: {
            type: String,
            default: "staff",
            enum: ["staff"],
        },

        isActive: {
            type: Boolean,
            default: true,
        },
    },
    {
        timestamps: true,
    }
);


// =========================================================
// HASH PASSWORD BEFORE SAVING
// =========================================================

staffSchema.pre("save", async function () {

    // If password was not changed,
    // do not hash it again.
    if (!this.isModified("password")) {
        return;
    }

    // A changed password signs the staff member out on every device.
    if (!this.isNew) {
        this.tokenVersion = (this.tokenVersion || 0) + 1;
    }

    // Generate salt
    const salt = await bcrypt.genSalt(10);

    // Hash password
    this.password = await bcrypt.hash(
        this.password,
        salt
    );
});


// =========================================================
// COMPARE ENTERED PASSWORD WITH HASHED PASSWORD
// =========================================================

staffSchema.methods.comparePassword = async function (
    enteredPassword
) {

    return bcrypt.compare(
        enteredPassword,
        this.password
    );
};


// =========================================================
// EXPORT MODEL
// =========================================================

module.exports = mongoose.model(
    "Staff",
    staffSchema
);