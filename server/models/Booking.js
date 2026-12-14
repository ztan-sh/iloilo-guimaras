const mongoose = require("mongoose");
const crypto = require("crypto");

const paymentProofSchema = new mongoose.Schema(
    {
        fileName: {
            type: String,
            required: true
        },

        originalName: {
            type: String,
            required: true
        },

        fileType: {
            type: String,
            required: true
        },

        fileSize: {
            type: Number,
            required: true
        },

        url: {
            type: String,
            required: true
        },

        uploadedAt: {
            type: Date,
            default: Date.now
        }
    },
    {
        _id: false
    }
);


// =========================================================
// PASSENGER DETAILS
// =========================================================
// Stores the complete list of passengers included in one
// booking. This allows the Admin to see the names, ages,
// and genders of the passenger's companions.
//
// Example:
//
// passengerDetails: [
//     {
//         name: "Katarina",
//         age: 22,
//         gender: "Female"
//     },
//     {
//         name: "Maria Santos",
//         age: 21,
//         gender: "Female"
//     }
// ]
//
// =========================================================

const passengerDetailsSchema = new mongoose.Schema(
    {
        passengerId: { type: String, default: "", trim: true, maxlength: 128 },
        name: {
            type: String,
            required: true,
            trim: true
        },

        age: {
            type: Number,
            required: true,
            min: 0
        },

        gender: {
            type: String,
            required: true,
            trim: true
        },
        category: { type: String, default: "Regular", trim: true },
        discountRequestId: { type: mongoose.Schema.Types.ObjectId, ref: "DiscountRequest", default: null },
        discountStatus: { type: String, default: "not eligible", trim: true },
        discountAmount: { type: Number, default: 0, min: 0 }
    },
    {
        _id: false
    }
);


function isOnlineBooking() {
    return this.ticketSource !== "WALK_IN";
}

const bookingSchema = new mongoose.Schema(
    {
        // Links each booking to the authenticated passenger account.
        // Optional so existing bookings without this field remain compatible.
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null
        },

        bookingReference: {
            type: String,
            required: true,
            unique: true,
            trim: true
        },

        queueNumber: {
            type: String,
            default: "",
            trim: true
        },


        // =========================
        // ROUTE
        // =========================

        origin: {
            type: String,
            required: true,
            trim: true
        },

        destination: {
            type: String,
            required: true,
            trim: true
        },


        // =========================
        // SCHEDULE
        // =========================

        // Ferry identity is stored with the booking so capacity
        // can always be assigned to the exact selected vessel.

        ferryId: {
            type: String,
            default: ""
        },

        ferryName: {
            type: String,
            default: ""
        },

        vesselName: {
            type: String,
            default: ""
        },

        departureTime: {
            type: String,
            default: ""
        },

        date: {
            type: String,
            required: true
        },

        time: {
            type: String,
            required: true
        },


        // =========================
        // PRIMARY PASSENGER
        // =========================

        passengerName: {
            type: String,
            required: true,
            trim: true
        },

        // Online checkout collects age and gender. Terminal (walk-in) cash
        // sales only record the passenger name, so these are optional there.
        passengerAge: {
            type: Number,
            required: isOnlineBooking
        },

        passengerGender: {
            type: String,
            required: isOnlineBooking
        },

        passengers: {
            type: Number,
            required: true,
            min: 1
        },


        // =====================================================
        // COMPLETE PASSENGER LIST
        // =====================================================
        // This stores ALL passengers included in this booking.
        //
        // The first passenger normally corresponds to:
        // passengerName
        // passengerAge
        // passengerGender
        //
        // The remaining entries are the passenger's friends/
        // companions.
        //
        // default: [] is intentional so existing bookings
        // without this field will continue to work.
        // =====================================================

        passengerDetails: {
            type: [passengerDetailsSchema],
            default: []
        },


        // =========================
        // VEHICLE
        // =========================

        vehicleType: {
            type: String,
            required: true
        },

        plateNumber: {
            type: String,
            default: ""
        },


        // =========================
        // FARE
        // =========================

        passengerFare: {
            type: Number,
            required: true
        },

        motorcycleFare: {
            type: Number,
            required: true
        },

        stampFee: {
            type: Number,
            default: 0,
            min: 0
        },

        ppaFee: {
            type: Number,
            required: true
        },

        regularFare: { type: Boolean, default: false },

        discountAmount: { type: Number, default: 0, min: 0 },

        requiredAmount: {
            type: Number,
            required: true
        },

        totalPaid: {
            type: Number,
            default: null
        },

        // The amount the passenger typed as sent, confirmed before the
        // receipt upload. Admins compare it with the receipt image.
        declaredAmount: {
            type: Number,
            default: null
        },


        // =========================
        // PAYMENT
        // =========================

        paymentMethod: {
            type: String,
            required: true,
            default: "Maya / QRPh"
        },

        paymentStatus: {
            type: String,
            enum: [
                "PENDING VERIFICATION",
                "VERIFIED",
                "REJECTED"
            ],
            default: "PENDING VERIFICATION"
        },


        // =========================
        // BOARDING
        // =========================

        boardingStatus: {
            type: String,
            enum: [
                "NOT BOARDED",
                "ON BOARD",
                "REJECTED"
            ],
            default: "NOT BOARDED"
        },

        boardedAt: {
            type: Date,
            default: null
        },

        // =========================================================
        // ARRIVAL / TIME OUT
        // =========================================================
        // Set by staff when the passenger reaches the destination
        // and the ticket is scanned for the second time.
        // Existing bookings remain compatible because this is optional.

        timedOutAt: {
            type: Date,
            default: null
        },

        // =========================
        // STAFF REJECTION
        // =========================
        // Stores the reason provided by staff when boarding is rejected.
        // Existing bookings remain compatible because these fields are optional.

        rejectionReason: {
            type: String,
            default: "",
            trim: true,
            maxlength: 500
        },

        rejectedAt: {
            type: Date,
            default: null
        },


        // =========================
        // BOOKING STATUS
        // =========================

        status: {
            type: String,
            enum: [
                "PENDING PAYMENT VERIFICATION",
                "CONFIRMED",
                "CANCELLED"
            ],
            default: "PENDING PAYMENT VERIFICATION"
        },


        // =========================
        // PAYMENT PROOF
        // =========================

        // Walk-in tickets are paid in cash at the terminal and have no receipt upload.
        paymentProof: {
            type: paymentProofSchema,
            required: isOnlineBooking
        },


        // =========================
        // SALE SOURCE / TERMINAL DETAILS
        // =========================
        //
        // These fields were already written by the online checkout and the
        // staff walk-in sale, but were missing from the schema, so Mongoose
        // silently dropped them.

        ticketSource: {
            type: String,
            enum: ["ONLINE", "WALK_IN"],
            default: "ONLINE"
        },

        motorcycleType: { type: String, default: "", trim: true },
        motorcycleModel: { type: String, default: "", trim: true, maxlength: 100 },
        arrivalTime: { type: String, default: "" },
        accompanyingPassengers: { type: [String], default: [] },
        contactNumber: { type: String, default: "", trim: true, maxlength: 30 },
        paidAt: { type: Date, default: null },
        recordedBy: { type: String, default: "" },
        recordedByName: { type: String, default: "", trim: true },
        boardedByName: { type: String, default: "", trim: true },

        // Random ID signed into the boarding pass QR code (utils/boardingPass.js).
        // It is not the booking reference, so a QR never exposes the reference.
        ticketUuid: { type: String, trim: true, lowercase: true }
    },


    // =========================
    // TIMESTAMPS
    // =========================

    {
        timestamps: true
    }
);

// Every new booking gets its boarding pass ticket UUID when it is created.
bookingSchema.pre("validate", function assignTicketUuid() {
    if (this.isNew && !this.ticketUuid) this.ticketUuid = crypto.randomUUID();
});

// Keep passenger history and daily capacity lookups bounded as bookings grow.
bookingSchema.index({ userId: 1, createdAt: -1 });
bookingSchema.index({ date: 1, status: 1, paymentStatus: 1 });
// Pending-payment list for admins and the reservation expiry job.
bookingSchema.index({ paymentStatus: 1, status: 1, createdAt: -1 });
// Receipt reuse check at checkout.
bookingSchema.index({ "paymentProof.fileName": 1 }, { sparse: true });
// Signed boarding pass lookup.
bookingSchema.index({ ticketUuid: 1 }, { unique: true, sparse: true });


module.exports = mongoose.model(
    "Booking",
    bookingSchema
);
